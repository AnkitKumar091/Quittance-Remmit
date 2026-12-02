import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type InvoiceDraft,
  type InvoiceStatusValue,
  computeTotals,
  generateReference,
  invoiceContentHash,
  parseDateOnly,
  toDateOnly,
} from '@quittance/shared';
import { isUniqueViolation } from '../common/prisma-errors';
import { FxService } from '../fx/fx.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { planReminders } from '../reminders/schedule';
import { IngestCursorService } from '../stellar/ingest-cursor.service';
import { StellarService } from '../stellar/stellar.service';
import { type InvoiceWithItems, canonicalInputOf } from './invoice.mapper';

const INCLUDE = { lineItems: true, client: true } as const;
const MAX_ISSUE_ATTEMPTS = 5;
const MAX_INVOICES_PER_PAGE = 500;

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StellarService) private readonly stellar: StellarService,
    @Inject(FxService) private readonly fx: FxService,
    @Inject(IngestCursorService) private readonly cursors: IngestCursorService,
  ) {}

  list(ownerId: string, status?: InvoiceStatusValue): Promise<InvoiceWithItems[]> {
    return this.prisma.invoice.findMany({
      where: { ownerId, ...(status ? { status } : {}) },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: MAX_INVOICES_PER_PAGE,
    });
  }

  async get(ownerId: string, id: string): Promise<InvoiceWithItems> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, ownerId },
      include: INCLUDE,
    });
    if (!invoice) throw new NotFoundException('invoice not found');
    return invoice;
  }

  async createDraft(ownerId: string, draft: InvoiceDraft): Promise<InvoiceWithItems> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    await this.assertClient(ownerId, draft.clientId);
    const data = this.draftData(draft);
    return this.prisma.invoice.create({
      data: {
        ...data.invoice,
        payeeAccount: user.payoutAccount,
        owner: { connect: { id: ownerId } },
        client: draft.clientId ? { connect: { id: draft.clientId } } : undefined,
        lineItems: { create: data.lineItems },
      },
      include: INCLUDE,
    });
  }

  async updateDraft(ownerId: string, id: string, draft: InvoiceDraft): Promise<InvoiceWithItems> {
    const existing = await this.get(ownerId, id);
    if (existing.status !== 'DRAFT') {
      throw new ConflictException('only draft invoices can be edited');
    }
    await this.assertClient(ownerId, draft.clientId);
    const data = this.draftData(draft);
    return this.prisma.$transaction(async (tx) => {
      await tx.lineItem.deleteMany({ where: { invoiceId: id } });
      return tx.invoice.update({
        where: { id, status: 'DRAFT' },
        data: {
          ...data.invoice,
          client: draft.clientId ? { connect: { id: draft.clientId } } : { disconnect: true },
          lineItems: { create: data.lineItems },
        },
        include: INCLUDE,
      });
    });
  }

  async deleteDraft(ownerId: string, id: string): Promise<void> {
    const existing = await this.get(ownerId, id);
    if (existing.status !== 'DRAFT') {
      throw new ConflictException('only draft invoices can be deleted; void issued invoices');
    }
    await this.prisma.invoice.delete({ where: { id } });
  }

  /**
   * Issues a draft: assigns the next number and a fresh payment reference, snapshots the sender,
   * client and FX rate, computes the content hash and schedules reminders, all atomically.
   */
  async issue(ownerId: string, id: string, now = new Date()): Promise<InvoiceWithItems> {
    const draft = await this.get(ownerId, id);
    if (draft.status !== 'DRAFT') {
      throw new ConflictException('invoice has already been issued');
    }
    const issueDate = toDateOnly(now);
    if (toDateOnly(draft.dueDate) < issueDate) {
      throw new BadRequestException('due date is in the past; edit the draft first');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    const fxQuote = await this.fx.quote(draft.assetCode, user.fiatCurrency);

    for (let attempt = 1; attempt <= MAX_ISSUE_ATTEMPTS; attempt += 1) {
      try {
        const issued = await this.prisma.$transaction(async (tx) => {
          const owner = await tx.user.update({
            where: { id: ownerId },
            data: { invoiceSeq: { increment: 1 } },
          });
          const fields = {
            number: `INV-${String(owner.invoiceSeq).padStart(4, '0')}`,
            reference: generateReference(),
            payeeAccount: owner.payoutAccount,
            fromName: owner.businessName ?? owner.displayName,
            billToName: draft.client?.name ?? null,
            billToCompany: draft.client?.company ?? null,
            billToAddress: draft.client?.address ?? null,
            billToEmail: draft.client?.email ?? null,
            issueDate: parseDateOnly(issueDate),
          };
          const hash = await invoiceContentHash(
            canonicalInputOf({ ...draft, ...fields }, owner.account),
          );
          const reminders = fields.billToEmail ? planReminders(draft.dueDate, now) : [];
          const updated = await tx.invoice.update({
            where: { id, status: 'DRAFT' },
            data: {
              ...fields,
              status: 'OPEN',
              contentHash: Buffer.from(hash, 'hex'),
              fxSnapshot: fxQuote ? { ...fxQuote } : undefined,
              reminders: { create: reminders },
              events: {
                create: { type: 'ISSUED', actor: owner.account, data: { number: fields.number } },
              },
            },
            include: INCLUDE,
          });
          return updated;
        });
        await this.cursors.ensureHorizonCursor(issued.payeeAccount);
        return issued;
      } catch (error) {
        // A reference collision (45 random bits) is astronomically rare; retry with a new one.
        if (isUniqueViolation(error) && attempt < MAX_ISSUE_ATTEMPTS) continue;
        if (isRecordNotFound(error)) throw new ConflictException('invoice has already been issued');
        throw error;
      }
    }
    throw new ConflictException('could not allocate a payment reference');
  }

  /** Voids an issued invoice that has not received any payment. */
  async void(ownerId: string, id: string, actor: string): Promise<InvoiceWithItems> {
    const invoice = await this.get(ownerId, id);
    if (invoice.status === 'DRAFT') {
      throw new ConflictException('drafts are deleted, not voided');
    }
    if (invoice.status === 'VOID') {
      throw new ConflictException('invoice is already void');
    }
    if (invoice.amountPaid > 0n) {
      throw new ConflictException('invoices with payments cannot be voided');
    }
    if (invoice.anchoredAt) {
      throw new ConflictException(
        'anchored invoices must also be voided on-chain, which is not supported yet',
      );
    }
    return this.prisma.invoice.update({
      where: { id },
      data: {
        status: 'VOID',
        voidedAt: new Date(),
        events: { create: { type: 'VOIDED', actor, data: {} } },
      },
      include: INCLUDE,
    });
  }

  private async assertClient(ownerId: string, clientId: string | null): Promise<void> {
    if (!clientId) return;
    const client = await this.prisma.client.findFirst({
      where: { id: clientId, ownerId, archivedAt: null },
    });
    if (!client) throw new BadRequestException('client not found');
  }

  private draftData(draft: InvoiceDraft) {
    const totals = computeTotals({
      items: draft.items.map((item) => ({
        quantityMilli: item.quantity,
        unitPrice: item.unitPrice,
      })),
      discount: draft.discount,
      taxBps: draft.taxBps,
    });
    const asset = this.stellar.assetRef(draft.assetCode);
    const invoice = {
      assetCode: asset.code,
      assetIssuer: asset.issuer,
      subtotal: totals.subtotal,
      discount: totals.discount,
      taxBps: draft.taxBps,
      taxAmount: totals.taxAmount,
      total: totals.total,
      dueDate: parseDateOnly(draft.dueDate),
      notes: draft.notes,
    } satisfies Partial<Prisma.InvoiceCreateInput>;
    const lineItems = draft.items.map((item, index) => ({
      position: index,
      description: item.description,
      quantityMilli: item.quantity,
      unitPrice: item.unitPrice,
      amount: totals.lineAmounts[index] ?? 0n,
    }));
    return { invoice, lineItems };
  }
}

function isRecordNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2025'
  );
}
