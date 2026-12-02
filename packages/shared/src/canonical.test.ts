import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  type CanonicalInvoiceInput,
  canonicalInvoice,
  canonicalJson,
  fromHex,
  invoiceContentHash,
  toHex,
} from './canonical.js';

const invoice: CanonicalInvoiceInput = {
  issuer: 'GISSUER',
  payee: 'GPAYEE',
  fromName: 'Ada Studio',
  number: 'INV-0001',
  reference: 'Q7K3M9XPAB4F',
  asset: { code: 'USDC', issuer: 'GUSDC' },
  billTo: { name: 'Grace', company: null, address: 'Lagos "NG"' },
  items: [
    {
      description: 'Design – café',
      quantityMilli: 1500,
      unitPrice: 400000000n,
      amount: 600000000n,
    },
  ],
  subtotal: 600000000n,
  discount: 0n,
  taxBps: 750,
  taxAmount: 45000000n,
  total: 645000000n,
  issueDate: '2026-11-17',
  dueDate: '2026-12-01',
  notes: null,
};

describe('canonicalJson', () => {
  it('sorts keys recursively and strips whitespace', () => {
    expect(canonicalJson({ b: 1, a: [true, null, { d: 'x', c: 'y' }] })).toBe(
      '{"a":[true,null,{"c":"y","d":"x"}],"b":1}',
    );
  });

  it('rejects non-integer numbers and undefined', () => {
    expect(() => canonicalJson(1.5)).toThrow(TypeError);
    expect(() => canonicalJson(Number.MAX_SAFE_INTEGER + 1)).toThrow(TypeError);
    expect(() => canonicalJson({ a: undefined } as never)).toThrow(TypeError);
  });

  it('is independent of key insertion order', () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });
});

describe('canonicalInvoice', () => {
  it('serialises amounts as decimal strings and includes a version', () => {
    const json = canonicalInvoice(invoice);
    expect(json.startsWith('{"asset":{"code":"USDC","issuer":"GUSDC"}')).toBe(true);
    expect(json).toContain('"total":"645000000"');
    expect(json).toContain('"v":1');
    expect(JSON.parse(json).items[0].description).toBe('Design – café');
  });

  it('changes when any field changes', async () => {
    const base = await invoiceContentHash(invoice);
    const variants: Partial<CanonicalInvoiceInput>[] = [
      { total: 645000001n },
      { payee: 'GOTHER' },
      { dueDate: '2026-12-02' },
      { notes: '' },
      { billTo: null },
      { items: [{ ...invoice.items[0]!, description: 'Design' }] },
    ];
    for (const variant of variants) {
      expect(await invoiceContentHash({ ...invoice, ...variant })).not.toBe(base);
    }
  });

  it('hashes with SHA-256 over UTF-8', async () => {
    const expected = createHash('sha256').update(canonicalInvoice(invoice), 'utf8').digest('hex');
    expect(await invoiceContentHash(invoice)).toBe(expected);
  });
});

describe('hex helpers', () => {
  it('round-trips', () => {
    const bytes = Uint8Array.from([0, 1, 254, 255]);
    expect(toHex(bytes)).toBe('0001feff');
    expect(fromHex('0001FEFF')).toEqual(bytes);
  });

  it('rejects invalid hex', () => {
    expect(() => fromHex('abc')).toThrow(TypeError);
    expect(() => fromHex('zz')).toThrow(TypeError);
  });
});
