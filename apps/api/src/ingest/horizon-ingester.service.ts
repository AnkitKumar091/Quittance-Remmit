import { Inject, Injectable, Logger } from '@nestjs/common';
import { parseAmount } from '@quittance/shared';
import { ReconciliationService, type ClassicPayment } from '../payments/reconciliation.service';
import { PrismaService } from '../prisma/prisma.service';
import { HorizonClient, type HorizonPaymentRecord } from '../stellar/horizon.client';
import { IngestCursorService } from '../stellar/ingest-cursor.service';

const PAGE_SIZE = 200;
/** Upper bound of pages per account per run, so one busy account cannot starve the others. */
const MAX_PAGES_PER_RUN = 10;
const PAYMENT_TYPES = new Set([
  'payment',
  'path_payment_strict_receive',
  'path_payment_strict_send',
]);

/**
 * Maps a Horizon record to an incoming payment for `account`, or null when the record is not a
 * successful incoming payment. Contract (SAC) transfers appear on Horizon as
 * `invoke_host_function` and are deliberately skipped: they are ingested from contract events.
 */
export function toClassicPayment(
  record: HorizonPaymentRecord,
  account: string,
): ClassicPayment | null {
  if (!record.transaction_successful || !PAYMENT_TYPES.has(record.type)) return null;
  if (record.to !== account || !record.from || !record.amount) return null;
  const asset =
    record.asset_type === 'native'
      ? { code: 'XLM', issuer: null }
      : record.asset_code && record.asset_issuer
        ? { code: record.asset_code, issuer: record.asset_issuer }
        : null;
  if (!asset) return null;
  const memoType = record.transaction?.memo_type;
  const memo = memoType === 'text' || memoType === 'id' ? (record.transaction?.memo ?? null) : null;
  return {
    uniqueKey: `op:${record.id}`,
    txHash: record.transaction_hash,
    from: record.from,
    to: account,
    asset,
    amount: parseAmount(record.amount),
    memo,
    ledger: record.transaction?.ledger ?? 0,
    closedAt: new Date(record.created_at),
  };
}

@Injectable()
export class HorizonIngesterService {
  private readonly logger = new Logger(HorizonIngesterService.name);
  private running = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(HorizonClient) private readonly horizon: HorizonClient,
    @Inject(IngestCursorService) private readonly cursors: IngestCursorService,
    @Inject(ReconciliationService) private readonly reconciliation: ReconciliationService,
  ) {}

  /** Ingests every tracked account once. Overlapping runs are skipped. */
  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const account of await this.trackedAccounts()) {
        try {
          await this.ingestAccount(account);
        } catch (error) {
          this.logger.warn(`ingest ${account} failed: ${(error as Error).message}`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Pulls new payments for one account from its saved cursor. Returns records processed. */
  async ingestAccount(account: string): Promise<number> {
    const key = IngestCursorService.horizonKey(account);
    let cursor = await this.cursors.ensureHorizonCursor(account);
    if (cursor === null) return 0;
    let processed = 0;
    for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
      const { records } = await this.horizon.payments(account, cursor, PAGE_SIZE);
      for (const record of records) {
        const payment = toClassicPayment(record, account);
        if (payment) await this.reconciliation.recordClassic(payment);
        processed += 1;
      }
      const last = records.at(-1);
      if (last) {
        cursor = last.paging_token;
        await this.cursors.set(key, cursor);
      }
      if (records.length < PAGE_SIZE) break;
    }
    return processed;
  }

  /** Payout accounts of all users plus payees of invoices that can still be paid. */
  async trackedAccounts(): Promise<string[]> {
    const [users, invoices] = await Promise.all([
      this.prisma.user.findMany({ select: { payoutAccount: true }, distinct: ['payoutAccount'] }),
      this.prisma.invoice.findMany({
        where: { status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
        select: { payeeAccount: true },
        distinct: ['payeeAccount'],
      }),
    ]);
    return [
      ...new Set([...users.map((u) => u.payoutAccount), ...invoices.map((i) => i.payeeAccount)]),
    ].sort();
  }
}
