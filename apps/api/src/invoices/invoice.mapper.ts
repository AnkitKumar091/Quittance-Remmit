import {
  type CanonicalInvoiceInput,
  formatAmount,
  formatQuantity,
  toDateOnly,
  toHex,
} from '@quittance/shared';
import { convertToFiat, type FxQuote } from '../fx/fx.service';
import type { Client, Invoice, LineItem } from '../generated/prisma/client';

export type InvoiceWithItems = Invoice & { lineItems: LineItem[]; client?: Client | null };

export interface LineItemDto {
  position: number;
  description: string;
  quantity: string;
  quantityMilli: number;
  unitPrice: string;
  amount: string;
}

export interface BillToDto {
  name: string;
  company: string | null;
  address: string | null;
}

export interface FiatDto {
  currency: string;
  rate: string;
  at: string;
  total: string;
  remaining: string;
}

export interface InvoiceDto {
  id: string;
  number: string | null;
  reference: string | null;
  status: Invoice['status'];
  asset: { code: string; issuer: string | null };
  payeeAccount: string;
  clientId: string | null;
  fromName: string | null;
  billTo: BillToDto | null;
  billToEmail: string | null;
  items: LineItemDto[];
  subtotal: string;
  discount: string;
  taxBps: number;
  taxAmount: string;
  total: string;
  amountPaid: string;
  remaining: string;
  issueDate: string | null;
  dueDate: string;
  notes: string | null;
  overdue: boolean;
  contentHash: string | null;
  anchored: boolean;
  anchorTxHash: string | null;
  fiat: FiatDto | null;
  paidAt: string | null;
  voidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function remainingOf(invoice: Pick<Invoice, 'total' | 'amountPaid'>): bigint {
  const remaining = invoice.total - invoice.amountPaid;
  return remaining > 0n ? remaining : 0n;
}

export function isOverdue(invoice: Pick<Invoice, 'status' | 'dueDate'>, now = new Date()): boolean {
  return (
    (invoice.status === 'OPEN' || invoice.status === 'PARTIALLY_PAID') &&
    toDateOnly(invoice.dueDate) < toDateOnly(now)
  );
}

function billToOf(invoice: InvoiceWithItems): BillToDto | null {
  if (invoice.status !== 'DRAFT') {
    return invoice.billToName
      ? { name: invoice.billToName, company: invoice.billToCompany, address: invoice.billToAddress }
      : null;
  }
  return invoice.client
    ? {
        name: invoice.client.name,
        company: invoice.client.company,
        address: invoice.client.address,
      }
    : null;
}

function fiatOf(invoice: Invoice): FiatDto | null {
  const snapshot = invoice.fxSnapshot as FxQuote | null;
  if (!snapshot || typeof snapshot.rate !== 'string') return null;
  return {
    currency: snapshot.quote,
    rate: snapshot.rate,
    at: snapshot.at,
    total: convertToFiat(invoice.total, snapshot.rate),
    remaining: convertToFiat(remainingOf(invoice), snapshot.rate),
  };
}

export function toInvoiceDto(invoice: InvoiceWithItems): InvoiceDto {
  const items = [...invoice.lineItems].sort((a, b) => a.position - b.position);
  return {
    id: invoice.id,
    number: invoice.number,
    reference: invoice.reference,
    status: invoice.status,
    asset: { code: invoice.assetCode, issuer: invoice.assetIssuer },
    payeeAccount: invoice.payeeAccount,
    clientId: invoice.clientId,
    fromName: invoice.fromName,
    billTo: billToOf(invoice),
    billToEmail: invoice.status === 'DRAFT' ? (invoice.client?.email ?? null) : invoice.billToEmail,
    items: items.map((item) => ({
      position: item.position,
      description: item.description,
      quantity: formatQuantity(item.quantityMilli),
      quantityMilli: item.quantityMilli,
      unitPrice: formatAmount(item.unitPrice),
      amount: formatAmount(item.amount),
    })),
    subtotal: formatAmount(invoice.subtotal),
    discount: formatAmount(invoice.discount),
    taxBps: invoice.taxBps,
    taxAmount: formatAmount(invoice.taxAmount),
    total: formatAmount(invoice.total),
    amountPaid: formatAmount(invoice.amountPaid),
    remaining: formatAmount(remainingOf(invoice)),
    issueDate: invoice.issueDate ? toDateOnly(invoice.issueDate) : null,
    dueDate: toDateOnly(invoice.dueDate),
    notes: invoice.notes,
    overdue: isOverdue(invoice),
    contentHash: invoice.contentHash ? toHex(invoice.contentHash) : null,
    anchored: invoice.anchoredAt !== null,
    anchorTxHash: invoice.anchorTxHash,
    fiat: fiatOf(invoice),
    paidAt: invoice.paidAt?.toISOString() ?? null,
    voidedAt: invoice.voidedAt?.toISOString() ?? null,
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
  };
}

/** Rebuilds the canonical hashing input from a stored, issued invoice. */
export function canonicalInputOf(invoice: InvoiceWithItems, issuer: string): CanonicalInvoiceInput {
  if (!invoice.number || !invoice.reference || !invoice.issueDate) {
    throw new Error('only issued invoices have a canonical form');
  }
  return {
    issuer,
    payee: invoice.payeeAccount,
    fromName: invoice.fromName,
    number: invoice.number,
    reference: invoice.reference,
    asset: { code: invoice.assetCode, issuer: invoice.assetIssuer },
    billTo: invoice.billToName
      ? { name: invoice.billToName, company: invoice.billToCompany, address: invoice.billToAddress }
      : null,
    items: [...invoice.lineItems]
      .sort((a, b) => a.position - b.position)
      .map((item) => ({
        description: item.description,
        quantityMilli: item.quantityMilli,
        unitPrice: item.unitPrice,
        amount: item.amount,
      })),
    subtotal: invoice.subtotal,
    discount: invoice.discount,
    taxBps: invoice.taxBps,
    taxAmount: invoice.taxAmount,
    total: invoice.total,
    issueDate: toDateOnly(invoice.issueDate),
    dueDate: toDateOnly(invoice.dueDate),
    notes: invoice.notes,
  };
}
