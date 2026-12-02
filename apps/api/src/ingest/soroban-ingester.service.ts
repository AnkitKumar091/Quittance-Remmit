import { Inject, Injectable, Logger } from '@nestjs/common';
import { type rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { toHex } from '@quittance/shared';
import { type ContractPayment, ReconciliationService } from '../payments/reconciliation.service';
import { IngestCursorService } from '../stellar/ingest-cursor.service';
import { StellarService } from '../stellar/stellar.service';

const PAGE_SIZE = 100;
const MAX_PAGES_PER_RUN = 10;
export const INVOICE_PAID_TOPIC = 'invoice_paid';

/** Minimal RPC surface the ingester uses (lets tests replay events). */
export interface EventSource {
  getLatestLedger(): Promise<{ sequence: number }>;
  getEvents(request: rpc.Api.GetEventsRequest): Promise<{
    events: rpc.Api.EventResponse[];
    cursor: string;
  }>;
}

export const EVENT_SOURCE = Symbol('EVENT_SOURCE');

/** Decodes an `InvoicePaid` contract event; null for any other event shape. */
export function toContractPayment(event: rpc.Api.EventResponse): ContractPayment | null {
  const [name, issuerVal, idVal] = event.topic;
  if (!name || !issuerVal || !idVal) return null;
  if (scValToNative(name) !== INVOICE_PAID_TOPIC) return null;
  const issuer = scValToNative(issuerVal) as unknown;
  const id = scValToNative(idVal) as unknown;
  const data = scValToNative(event.value) as { payer?: unknown; amount?: unknown };
  if (typeof issuer !== 'string' || !(id instanceof Uint8Array) || id.length !== 32) return null;
  if (typeof data?.payer !== 'string' || typeof data.amount !== 'bigint') return null;
  return {
    uniqueKey: `event:${event.id}`,
    txHash: event.txHash,
    payer: data.payer,
    issuer,
    contentHashHex: toHex(id),
    amount: data.amount,
    ledger: event.ledger,
    closedAt: new Date(event.ledgerClosedAt),
  };
}

@Injectable()
export class SorobanIngesterService {
  private readonly logger = new Logger(SorobanIngesterService.name);
  private running = false;

  constructor(
    @Inject(StellarService) private readonly stellar: StellarService,
    @Inject(EVENT_SOURCE) private readonly events: EventSource,
    @Inject(IngestCursorService) private readonly cursors: IngestCursorService,
    @Inject(ReconciliationService) private readonly reconciliation: ReconciliationService,
  ) {}

  async runOnce(): Promise<number> {
    const contractId = this.stellar.settlementContractId;
    if (!contractId || this.running) return 0;
    this.running = true;
    try {
      return await this.ingest(contractId);
    } catch (error) {
      const message = (error as Error).message;
      if (/retention|out of range|startLedger|cursor/i.test(message)) {
        // The RPC only keeps a few days of events. Restart from the latest ledger and say so.
        this.logger.error(`event cursor no longer valid (${message}); resetting to latest ledger`);
        await this.cursors.set(IngestCursorService.sorobanKey(contractId), '');
      } else {
        this.logger.warn(`soroban ingest failed: ${message}`);
      }
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async ingest(contractId: string): Promise<number> {
    const key = IngestCursorService.sorobanKey(contractId);
    const filters: rpc.Api.EventFilter[] = [
      {
        type: 'contract',
        contractIds: [contractId],
        topics: [[xdr.ScVal.scvSymbol(INVOICE_PAID_TOPIC).toXDR('base64'), '*', '*']],
      },
    ];
    const saved = await this.cursors.get(key);
    let request: rpc.Api.GetEventsRequest = saved
      ? { filters, cursor: saved, limit: PAGE_SIZE }
      : { filters, startLedger: (await this.events.getLatestLedger()).sequence, limit: PAGE_SIZE };
    let processed = 0;
    for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
      const response = await this.events.getEvents(request);
      for (const event of response.events) {
        const payment = toContractPayment(event);
        if (payment) await this.reconciliation.recordContract(payment);
        processed += 1;
      }
      await this.cursors.set(key, response.cursor);
      if (response.events.length < PAGE_SIZE) break;
      request = { filters, cursor: response.cursor, limit: PAGE_SIZE };
    }
    return processed;
  }
}
