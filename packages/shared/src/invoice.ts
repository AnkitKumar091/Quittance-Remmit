import { type AmountError, MAX_STROOPS, applyBps, assertBps } from './money.js';

export const MAX_LINE_ITEMS = 100;
/** Quantities are stored in thousandths: 1.5 hours => 1500. */
export const QUANTITY_SCALE = 1000;
export const MAX_QUANTITY_MILLI = 1_000_000 * QUANTITY_SCALE;

export class InvoiceError extends Error {
  override readonly name = 'InvoiceError';
}

export interface LineItemAmounts {
  quantityMilli: number;
  unitPrice: bigint;
}

export interface InvoiceTotals {
  lineAmounts: bigint[];
  subtotal: bigint;
  discount: bigint;
  taxableBase: bigint;
  taxAmount: bigint;
  total: bigint;
}

const QUANTITY_PATTERN = /^(\d+)(?:\.(\d{1,3}))?$/;

/** Parses "1", "2.5", "0.125" into thousandths. Must be > 0 and <= 1,000,000. */
export function parseQuantity(input: string): number {
  const match = QUANTITY_PATTERN.exec(input.trim());
  if (!match) {
    throw new InvoiceError(`"${input}" is not a valid quantity (up to 3 decimals)`);
  }
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(3, '0'));
  const milli = whole * QUANTITY_SCALE + fraction;
  if (!Number.isSafeInteger(milli) || milli <= 0 || milli > MAX_QUANTITY_MILLI) {
    throw new InvoiceError('quantity must be greater than 0 and at most 1,000,000');
  }
  return milli;
}

export function formatQuantity(quantityMilli: number): string {
  const whole = Math.trunc(quantityMilli / QUANTITY_SCALE);
  const fraction = String(quantityMilli % QUANTITY_SCALE)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** quantity x unit price, rounded half-up to the nearest stroop. */
export function lineAmount(quantityMilli: number, unitPrice: bigint): bigint {
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli <= 0) {
    throw new InvoiceError('quantity must be a positive integer number of thousandths');
  }
  if (unitPrice < 0n) {
    throw new InvoiceError('unit price must not be negative');
  }
  const scale = BigInt(QUANTITY_SCALE);
  return (BigInt(quantityMilli) * unitPrice + scale / 2n) / scale;
}

/**
 * Computes every derived amount of an invoice. Tax applies to (subtotal - discount).
 * This function is the single source of truth: the API recomputes totals with it and never
 * trusts totals sent by a client.
 */
export function computeTotals(input: {
  items: readonly LineItemAmounts[];
  discount?: bigint;
  taxBps?: number;
}): InvoiceTotals {
  const { items, discount = 0n, taxBps = 0 } = input;
  if (items.length === 0) {
    throw new InvoiceError('an invoice needs at least one line item');
  }
  if (items.length > MAX_LINE_ITEMS) {
    throw new InvoiceError(`an invoice can have at most ${MAX_LINE_ITEMS} line items`);
  }
  try {
    assertBps(taxBps);
  } catch (error) {
    throw new InvoiceError((error as AmountError).message);
  }
  const lineAmounts = items.map((item) => lineAmount(item.quantityMilli, item.unitPrice));
  const subtotal = lineAmounts.reduce((sum, amount) => sum + amount, 0n);
  if (discount < 0n) {
    throw new InvoiceError('discount must not be negative');
  }
  if (discount > subtotal) {
    throw new InvoiceError('discount cannot exceed the subtotal');
  }
  const taxableBase = subtotal - discount;
  const taxAmount = applyBps(taxableBase, taxBps);
  const total = taxableBase + taxAmount;
  if (total <= 0n) {
    throw new InvoiceError('invoice total must be greater than zero');
  }
  if (total > MAX_STROOPS) {
    throw new InvoiceError('invoice total exceeds the maximum Stellar amount');
  }
  return { lineAmounts, subtotal, discount, taxableBase, taxAmount, total };
}

export type PaymentState = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'OVERPAID';

/** Status of an issued invoice given what has been paid against it. */
export function paymentState(total: bigint, paid: bigint): PaymentState {
  if (paid <= 0n) return 'OPEN';
  if (paid < total) return 'PARTIALLY_PAID';
  if (paid === total) return 'PAID';
  return 'OVERPAID';
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Validates a calendar date "YYYY-MM-DD" and returns it as a UTC midnight Date. */
export function parseDateOnly(input: string): Date {
  const match = DATE_PATTERN.exec(input);
  if (!match) {
    throw new InvoiceError(`"${input}" is not a date in YYYY-MM-DD format`);
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime()) || toDateOnly(date) !== input) {
    throw new InvoiceError(`"${input}" is not a valid calendar date`);
  }
  return date;
}

export function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
