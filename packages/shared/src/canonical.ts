/**
 * Canonical invoice serialisation and hashing.
 *
 * The SHA-256 of the canonical form is the invoice id registered on-chain. The API computes it
 * when issuing; the pay page recomputes it in the browser from the displayed data and checks the
 * contract, so a payer can detect an invoice that was altered after it was anchored.
 */

export type CanonicalValue =
  string | number | boolean | null | CanonicalValue[] | { [key: string]: CanonicalValue };

/**
 * Deterministic JSON: object keys sorted by UTF-16 code units, no whitespace, integers only.
 * (A strict subset of RFC 8785 that is sufficient for invoice data.)
 */
export function canonicalJson(value: CanonicalValue): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError(`canonical JSON only allows safe integers, got ${value}`);
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const members = keys.map((key) => {
    const member = value[key];
    if (member === undefined) {
      throw new TypeError(`canonical JSON does not allow undefined (key "${key}")`);
    }
    return `${JSON.stringify(key)}:${canonicalJson(member)}`;
  });
  return `{${members.join(',')}}`;
}

export interface CanonicalInvoiceInput {
  /** Account that anchors the invoice (signs create_invoice). */
  issuer: string;
  /** Account that receives payments. */
  payee: string;
  fromName: string | null;
  number: string;
  reference: string;
  asset: { code: string; issuer: string | null };
  billTo: { name: string; company: string | null; address: string | null } | null;
  items: { description: string; quantityMilli: number; unitPrice: bigint; amount: bigint }[];
  subtotal: bigint;
  discount: bigint;
  taxBps: number;
  taxAmount: bigint;
  total: bigint;
  /** YYYY-MM-DD */
  issueDate: string;
  /** YYYY-MM-DD */
  dueDate: string;
  notes: string | null;
}

export const CANONICAL_INVOICE_VERSION = 1;

export function canonicalInvoice(input: CanonicalInvoiceInput): string {
  return canonicalJson({
    v: CANONICAL_INVOICE_VERSION,
    issuer: input.issuer,
    payee: input.payee,
    fromName: input.fromName,
    number: input.number,
    reference: input.reference,
    asset: { code: input.asset.code, issuer: input.asset.issuer },
    billTo: input.billTo
      ? { name: input.billTo.name, company: input.billTo.company, address: input.billTo.address }
      : null,
    items: input.items.map((item) => ({
      description: item.description,
      quantityMilli: item.quantityMilli,
      unitPrice: item.unitPrice.toString(),
      amount: item.amount.toString(),
    })),
    subtotal: input.subtotal.toString(),
    discount: input.discount.toString(),
    taxBps: input.taxBps,
    taxAmount: input.taxAmount.toString(),
    total: input.total.toString(),
    issueDate: input.issueDate,
    dueDate: input.dueDate,
    notes: input.notes,
  });
}

export async function sha256(data: string): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return new Uint8Array(digest);
}

export async function invoiceContentHash(input: CanonicalInvoiceInput): Promise<string> {
  return toHex(await sha256(canonicalInvoice(input)));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) {
    throw new TypeError('invalid hex string');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}
