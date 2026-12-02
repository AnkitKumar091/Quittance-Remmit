import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AssetRef,
  checkReference,
  formatAmount,
  paymentState,
  referenceCorrections,
  sameAsset,
} from '@quittance/shared';
import { isUniqueViolation } from '../common/prisma-errors';
import type { MatchReason, MatchStatus, Payment, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** A classic payment (or path payment) received by a tracked account, as seen on Horizon. */
export interface ClassicPayment {
  uniqueKey: string;
  txHash: string;
  from: string;
  to: string;
  asset: AssetRef;
  amount: bigint;
  memo: string | null;
  ledger: number;
  closedAt: Date;
}

/** An `invoice_paid` event emitted by the settlement contract. */
export interface ContractPayment {
  uniqueKey: string;
  txHash: string;
  payer: string;
  issuer: string;
  contentHashHex: string;
  amount: bigint;
  ledger: number;
  closedAt: Date;
}

export type RecordOutcome = 'matched' | 'unmatched' | 'duplicate' | 'ignored';

interface Decision {
  ownerId: string | null;
  invoiceId: string | null;
  suggestedInvoiceId: string | null;
  status: MatchStatus;
  reason: MatchReason;
}

const PAYABLE = ['OPEN', 'PARTIALLY_PAID'] as const;
const HUMAN_NUMBER = /^INV-?(\d{1,8})$/i;

type Tx = Prisma.TransactionClient;

/**
 * Turns raw payments into ledger rows and keeps invoice balances in sync.
 * Every payment is recorded exactly once (unique key), classified, and either matched to an
 * invoice or left in the owner's Unmatched inbox with a reason and, when possible, a suggestion.
 */
@Injectable()
export class ReconciliationService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async recordClassic(payment: ClassicPayment): Promise<RecordOutcome> {
    if (await this.exists(payment.uniqueKey)) return 'duplicate';
    const decision = await this.classifyClassic(payment);
    return this.persist(decision, {
      uniqueKey: payment.uniqueKey,
      source: 'CLASSIC',
      txHash: payment.txHash,
      fromAccount: payment.from,
      toAccount: payment.to,
      assetCode: payment.asset.code,
      assetIssuer: payment.asset.issuer,
      amount: payment.amount,
      memo: payment.memo,
      ledger: payment.ledger,
      closedAt: payment.closedAt,
    });
  }

  async recordContract(payment: ContractPayment): Promise<RecordOutcome> {
    if (await this.exists(payment.uniqueKey)) return 'duplicate';
    const owner = await this.prisma.user.findUnique({ where: { account: payment.issuer } });
    // The contract is permissionless; events for issuers who are not Quittance users are not ours.
    if (!owner) return 'ignored';
    const invoice = await this.prisma.invoice.findFirst({
      where: { ownerId: owner.id, contentHash: Buffer.from(payment.contentHashHex, 'hex') },
    });
    const decision: Decision = invoice
      ? {
          ownerId: owner.id,
          invoiceId: invoice.id,
          suggestedInvoiceId: null,
          status: 'MATCHED',
          reason: 'CONTRACT_EVENT',
        }
      : {
          ownerId: owner.id,
          invoiceId: null,
          suggestedInvoiceId: null,
          status: 'UNMATCHED',
          reason: 'UNKNOWN_REFERENCE',
        };
    return this.persist(decision, {
      uniqueKey: payment.uniqueKey,
      source: 'CONTRACT',
      txHash: payment.txHash,
      fromAccount: payment.payer,
      toAccount: invoice?.payeeAccount ?? owner.payoutAccount,
      assetCode: invoice?.assetCode ?? 'UNKNOWN',
      assetIssuer: invoice?.assetIssuer ?? null,
      amount: payment.amount,
      memo: `contract:${payment.contentHashHex.slice(0, 16)}`,
      ledger: payment.ledger,
      closedAt: payment.closedAt,
    });
  }

  /** Manually attaches an unmatched payment to one of the owner's invoices. */
  async assign(
    ownerId: string,
    paymentId: string,
    invoiceId: string,
    actor: string,
  ): Promise<Payment> {
    const payment = await this.prisma.payment.findFirst({ where: { id: paymentId, ownerId } });
    if (!payment) throw new NotFoundException('payment not found');
    if (payment.matchStatus !== 'UNMATCHED') {
      throw new ConflictException('only unmatched payments can be assigned');
    }
    const invoice = await this.prisma.invoice.findFirst({ where: { id: invoiceId, ownerId } });
    if (!invoice) throw new NotFoundException('invoice not found');
    if (invoice.status === 'DRAFT' || invoice.status === 'VOID') {
      throw new ConflictException('payments can only be assigned to issued, non-void invoices');
    }
    const paymentAsset = { code: payment.assetCode, issuer: payment.assetIssuer };
    const invoiceAsset = { code: invoice.assetCode, issuer: invoice.assetIssuer };
    if (!sameAsset(paymentAsset, invoiceAsset)) {
      throw new BadRequestException(
        `payment is in ${payment.assetCode} but the invoice is in ${invoice.assetCode}`,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.payment.update({
        where: { id: paymentId, matchStatus: 'UNMATCHED' },
        data: { invoiceId, matchStatus: 'MANUAL', matchReason: 'ASSIGNED_BY_USER' },
      });
      await tx.invoiceEvent.create({
        data: {
          invoiceId,
          type: 'PAYMENT_ASSIGNED',
          actor,
          data: { paymentId, amount: formatAmount(payment.amount), txHash: payment.txHash },
        },
      });
      await this.recompute(tx, invoiceId);
      return updated;
    });
  }

  async dismiss(ownerId: string, paymentId: string): Promise<Payment> {
    const payment = await this.prisma.payment.findFirst({ where: { id: paymentId, ownerId } });
    if (!payment) throw new NotFoundException('payment not found');
    if (payment.matchStatus !== 'UNMATCHED') {
      throw new ConflictException('only unmatched payments can be dismissed');
    }
    return this.prisma.payment.update({
      where: { id: paymentId },
      data: { matchStatus: 'DISMISSED' },
    });
  }

  /** Recomputes an invoice's paid amount and status from its payment ledger. */
  async recompute(tx: Tx, invoiceId: string): Promise<void> {
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    const sum = await tx.payment.aggregate({
      _sum: { amount: true },
      where: { invoiceId, matchStatus: { in: ['MATCHED', 'MANUAL'] } },
    });
    const paid = sum._sum.amount ?? 0n;
    if (invoice.status === 'DRAFT' || invoice.status === 'VOID') {
      await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: paid } });
      return;
    }
    const status = paymentState(invoice.total, paid);
    const settled = status === 'PAID' || status === 'OVERPAID';
    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        amountPaid: paid,
        status,
        paidAt: settled ? (invoice.paidAt ?? new Date()) : null,
      },
    });
  }

  private async classifyClassic(payment: ClassicPayment): Promise<Decision> {
    const accountOwner = await this.soleOwnerOf(payment.to);
    const unmatched = (
      reason: MatchReason,
      suggested: { id: string; ownerId: string } | null = null,
    ): Decision => ({
      ownerId: suggested?.ownerId ?? accountOwner,
      invoiceId: null,
      suggestedInvoiceId: suggested?.id ?? null,
      status: 'UNMATCHED',
      reason,
    });

    const memo = payment.memo?.trim() ?? '';
    if (!memo) return unmatched('NO_REFERENCE');

    const check = checkReference(memo);
    if (check.ok) {
      const invoice = await this.prisma.invoice.findFirst({
        where: { reference: check.reference, payeeAccount: payment.to },
      });
      if (!invoice) return unmatched('UNKNOWN_REFERENCE');
      if (invoice.status === 'VOID') return unmatched('INVOICE_VOID', invoice);
      if (!sameAsset(payment.asset, { code: invoice.assetCode, issuer: invoice.assetIssuer })) {
        return unmatched('WRONG_ASSET', invoice);
      }
      return {
        ownerId: invoice.ownerId,
        invoiceId: invoice.id,
        suggestedInvoiceId: null,
        status: 'MATCHED',
        reason: 'REFERENCE',
      };
    }

    // Not a valid reference: try to work out what the payer meant, but never auto-match.
    if (check.reason === 'checksum') {
      const candidates = referenceCorrections(memo);
      const open = await this.prisma.invoice.findMany({
        where: {
          reference: { in: candidates },
          payeeAccount: payment.to,
          status: { in: [...PAYABLE] },
        },
        take: 2,
      });
      return unmatched('UNKNOWN_REFERENCE', open.length === 1 ? (open[0] ?? null) : null);
    }
    const number = HUMAN_NUMBER.exec(memo.replace(/\s/g, ''));
    if (number) {
      const open = await this.prisma.invoice.findMany({
        where: {
          number: `INV-${(number[1] ?? '').padStart(4, '0')}`,
          payeeAccount: payment.to,
          status: { in: [...PAYABLE] },
        },
        take: 2,
      });
      return unmatched('UNKNOWN_REFERENCE', open.length === 1 ? (open[0] ?? null) : null);
    }
    return unmatched('UNKNOWN_REFERENCE');
  }

  /** The user receiving payouts on `account`, when exactly one user does. */
  private async soleOwnerOf(account: string): Promise<string | null> {
    const users = await this.prisma.user.findMany({
      where: { payoutAccount: account },
      select: { id: true },
      take: 2,
    });
    return users.length === 1 ? (users[0]?.id ?? null) : null;
  }

  private async exists(uniqueKey: string): Promise<boolean> {
    return (await this.prisma.payment.count({ where: { uniqueKey } })) > 0;
  }

  private async persist(
    decision: Decision,
    data: Omit<
      Prisma.PaymentUncheckedCreateInput,
      'ownerId' | 'invoiceId' | 'suggestedInvoiceId' | 'matchStatus' | 'matchReason'
    >,
  ): Promise<RecordOutcome> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const payment = await tx.payment.create({
          data: {
            ...data,
            ownerId: decision.ownerId,
            invoiceId: decision.invoiceId,
            suggestedInvoiceId: decision.suggestedInvoiceId,
            matchStatus: decision.status,
            matchReason: decision.reason,
          },
        });
        if (decision.invoiceId) {
          await tx.invoiceEvent.create({
            data: {
              invoiceId: decision.invoiceId,
              type: 'PAYMENT_RECEIVED',
              actor: data.fromAccount,
              data: {
                paymentId: payment.id,
                amount: formatAmount(payment.amount),
                txHash: payment.txHash,
                source: payment.source,
              },
            },
          });
          await this.recompute(tx, decision.invoiceId);
        }
      });
    } catch (error) {
      if (isUniqueViolation(error)) return 'duplicate';
      throw error;
    }
    return decision.status === 'MATCHED' ? 'matched' : 'unmatched';
  }
}
