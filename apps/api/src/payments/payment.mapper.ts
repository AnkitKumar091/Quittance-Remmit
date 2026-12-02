import { formatAmount } from '@quittance/shared';
import type { Invoice, Payment } from '../generated/prisma/client';

export type PaymentWithInvoices = Payment & {
  invoice?: Pick<Invoice, 'id' | 'number' | 'reference'> | null;
  suggestedInvoice?: Pick<Invoice, 'id' | 'number' | 'reference'> | null;
};

export interface InvoiceRefDto {
  id: string;
  number: string | null;
  reference: string | null;
}

export interface PaymentDto {
  id: string;
  source: Payment['source'];
  txHash: string;
  from: string;
  to: string;
  asset: { code: string; issuer: string | null };
  amount: string;
  memo: string | null;
  ledger: number;
  closedAt: string;
  matchStatus: Payment['matchStatus'];
  matchReason: Payment['matchReason'];
  invoice: InvoiceRefDto | null;
  suggestedInvoice: InvoiceRefDto | null;
}

const ref = (
  invoice?: Pick<Invoice, 'id' | 'number' | 'reference'> | null,
): InvoiceRefDto | null =>
  invoice ? { id: invoice.id, number: invoice.number, reference: invoice.reference } : null;

export function toPaymentDto(payment: PaymentWithInvoices): PaymentDto {
  return {
    id: payment.id,
    source: payment.source,
    txHash: payment.txHash,
    from: payment.fromAccount,
    to: payment.toAccount,
    asset: { code: payment.assetCode, issuer: payment.assetIssuer },
    amount: formatAmount(payment.amount),
    memo: payment.memo,
    ledger: payment.ledger,
    closedAt: payment.closedAt.toISOString(),
    matchStatus: payment.matchStatus,
    matchReason: payment.matchReason,
    invoice: ref(payment.invoice),
    suggestedInvoice: ref(payment.suggestedInvoice),
  };
}
