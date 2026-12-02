/** Response shapes of the Quittance API (mirrors the DTOs in apps/api). */

export type InvoiceStatus = 'DRAFT' | 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID' | 'VOID';

export interface Profile {
  id: string;
  account: string;
  payoutAccount: string;
  displayName: string | null;
  businessName: string | null;
  fiatCurrency: string;
}

export interface Client {
  id: string;
  name: string;
  email: string | null;
  company: string | null;
  address: string | null;
  archived: boolean;
  createdAt: string;
}

export interface LineItem {
  position: number;
  description: string;
  quantity: string;
  quantityMilli: number;
  unitPrice: string;
  amount: string;
}

export interface BillTo {
  name: string;
  company: string | null;
  address: string | null;
}

export interface Fiat {
  currency: string;
  rate: string;
  at: string;
  total: string;
  remaining: string;
}

export interface Invoice {
  id: string;
  number: string | null;
  reference: string | null;
  status: InvoiceStatus;
  asset: { code: string; issuer: string | null };
  payeeAccount: string;
  clientId: string | null;
  fromName: string | null;
  billTo: BillTo | null;
  billToEmail: string | null;
  items: LineItem[];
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
  fiat: Fiat | null;
  paidAt: string | null;
  voidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceRef {
  id: string;
  number: string | null;
  reference: string | null;
}

export interface Payment {
  id: string;
  source: 'CLASSIC' | 'CONTRACT';
  txHash: string;
  from: string;
  to: string;
  asset: { code: string; issuer: string | null };
  amount: string;
  memo: string | null;
  ledger: number;
  closedAt: string;
  matchStatus: 'MATCHED' | 'MANUAL' | 'UNMATCHED' | 'DISMISSED';
  matchReason: string;
  invoice: InvoiceRef | null;
  suggestedInvoice: InvoiceRef | null;
}

export interface InvoiceEvent {
  id: string;
  type: string;
  actor: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface Dashboard {
  counts: Partial<Record<InvoiceStatus, number>>;
  outstanding: { asset: string; amount: string; invoices: number }[];
  overdue: number;
  unmatchedPayments: number;
}

export type PublicInvoice = Omit<
  Invoice,
  'id' | 'clientId' | 'billToEmail' | 'createdAt' | 'updatedAt'
> & {
  issuer: string;
  payUri: string | null;
  networkPassphrase: string;
  contract: { contractId: string; tokenContractId: string } | null;
  payments: { amount: string; closedAt: string; txHash: string; source: string }[];
};
