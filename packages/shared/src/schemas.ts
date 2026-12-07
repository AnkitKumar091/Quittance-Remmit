/**
 * Request schemas shared by the API (authoritative validation) and the web app (form feedback).
 */
import { z } from 'zod';
import { MAX_LINE_ITEMS, parseDateOnly, parseQuantity } from './invoice.js';
import { parseAmount } from './money.js';
import { ACCOUNT_ID_PATTERN, ASSET_CODES } from './stellar.js';

/** Fiat currencies available for display conversion (supported by the rates provider). */
export const FIAT_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'NGN',
  'KES',
  'GHS',
  'ZAR',
  'PHP',
  'INR',
  'BRL',
  'ARS',
  'MXN',
  'CAD',
  'AUD',
  'JPY',
] as const;
export type FiatCurrency = (typeof FIAT_CURRENCIES)[number];

export const INVOICE_STATUSES = [
  'DRAFT',
  'OPEN',
  'PARTIALLY_PAID',
  'PAID',
  'OVERPAID',
  'VOID',
] as const;
export type InvoiceStatusValue = (typeof INVOICE_STATUSES)[number];

const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

/** Optional free text: trimmed, blank becomes null. */
const nullableText = (max: number) =>
  z
    .preprocess(blankToNull, z.string().trim().max(max).nullable().optional())
    .transform((value) => value ?? null);

function fromParser<T>(parse: (input: string) => T) {
  return z.string().transform((value, ctx) => {
    try {
      return parse(value);
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: (error as Error).message });
      return z.NEVER;
    }
  });
}

export const accountIdSchema = z
  .string()
  .trim()
  .regex(ACCOUNT_ID_PATTERN, 'must be a Stellar account id (G...)');

/** Decimal string -> bigint stroops. */
export const amountSchema = fromParser(parseAmount);
/** Decimal string with up to 3 places -> thousandths. */
export const quantitySchema = fromParser(parseQuantity);
/** "YYYY-MM-DD", validated as a real calendar date; stays a string. */
export const dateOnlySchema = fromParser((value) => {
  parseDateOnly(value);
  return value;
});

export const clientInputSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(120),
  email: z
    .preprocess(
      (value) => blankToNull(typeof value === 'string' ? value.trim() : value),
      z
        .email('Enter a valid email address, e.g. name@example.com')
        .max(254, 'Email must be 254 characters or fewer')
        .nullable()
        .optional(),
    )
    .transform((value) => value ?? null),
  company: nullableText(120),
  address: nullableText(500),
});
export type ClientInput = z.output<typeof clientInputSchema>;

export const lineItemInputSchema = z.object({
  description: z.string().trim().min(1, 'description is required').max(300),
  quantity: quantitySchema,
  unitPrice: amountSchema,
});

export const invoiceDraftSchema = z.object({
  clientId: z.string().trim().min(1).max(64).nullable().default(null),
  assetCode: z.enum(ASSET_CODES),
  dueDate: dateOnlySchema,
  items: z.array(lineItemInputSchema).min(1, 'add at least one line item').max(MAX_LINE_ITEMS),
  discount: amountSchema.optional().transform((value) => value ?? 0n),
  taxBps: z.number().int().min(0).max(10_000).default(0),
  notes: nullableText(2000),
});
export type InvoiceDraftInput = z.input<typeof invoiceDraftSchema>;
export type InvoiceDraft = z.output<typeof invoiceDraftSchema>;

export const invoiceListQuerySchema = z.object({
  status: z.enum(INVOICE_STATUSES).optional(),
});

export const profileUpdateSchema = z.object({
  displayName: nullableText(80).optional(),
  businessName: nullableText(120).optional(),
  payoutAccount: accountIdSchema.optional(),
  fiatCurrency: z.enum(FIAT_CURRENCIES).optional(),
});
export type ProfileUpdate = z.output<typeof profileUpdateSchema>;

export const authChallengeRequestSchema = z.object({ account: accountIdSchema });
export const authTokenRequestSchema = z.object({
  transaction: z.string().trim().min(1).max(10_000),
});

export const PAYMENT_RAILS = ['classic', 'contract'] as const;
export type PaymentRail = (typeof PAYMENT_RAILS)[number];

export const paymentTxRequestSchema = z.object({
  payer: accountIdSchema,
  rail: z.enum(PAYMENT_RAILS),
  /** Defaults to the remaining balance. */
  amount: amountSchema.optional(),
});

export const submitTxRequestSchema = z.object({
  rail: z.enum(PAYMENT_RAILS),
  transaction: z.string().trim().min(1).max(20_000),
});

export const anchorConfirmSchema = z.object({
  transaction: z.string().trim().min(1).max(20_000),
});

export const assignPaymentSchema = z.object({ invoiceId: z.string().trim().min(1).max(64) });
