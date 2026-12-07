import { describe, expect, it } from 'vitest';
import {
  clientInputSchema,
  invoiceDraftSchema,
  paymentTxRequestSchema,
  profileUpdateSchema,
} from './schemas.js';

const ACCOUNT = 'GCKFBEIYV2U22IO2BJ4KVJOIP7XPWQGQFKKWXR6DOSJBV7STMAQSMTGG';

describe('clientInputSchema', () => {
  it('trims and turns blanks into null', () => {
    expect(
      clientInputSchema.parse({ name: '  Grace  ', email: '', company: ' ', address: undefined }),
    ).toEqual({ name: 'Grace', email: null, company: null, address: null });
  });

  it('rejects a missing name and a bad email', () => {
    expect(clientInputSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(clientInputSchema.safeParse({ name: 'A', email: 'nope' }).success).toBe(false);
  });

  it('accepts a valid email', () => {
    expect(clientInputSchema.parse({ name: 'A', email: 'a@b.com' }).email).toBe('a@b.com');
  });

  it('trims surrounding whitespace from the email', () => {
    expect(clientInputSchema.parse({ name: 'A', email: '  a@b.com ' }).email).toBe('a@b.com');
  });

  it('treats a whitespace-only email as no email', () => {
    expect(clientInputSchema.parse({ name: 'A', email: '   ' }).email).toBeNull();
  });

  it('reports a clear message on the email field', () => {
    const result = clientInputSchema.safeParse({ name: 'A', email: 'nope' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['email']);
      expect(result.error.issues[0]?.message).toBe(
        'Enter a valid email address, e.g. name@example.com',
      );
    }
  });

  it.each(['a@', '@b.com', 'a@b', 'a b@c.com'])('rejects malformed email %s', (email) => {
    expect(clientInputSchema.safeParse({ name: 'A', email }).success).toBe(false);
  });

  it('rejects an email longer than 254 characters', () => {
    const email = `${'a'.repeat(250)}@b.com`;
    expect(clientInputSchema.safeParse({ name: 'A', email }).success).toBe(false);
  });
});

describe('invoiceDraftSchema', () => {
  const valid = {
    assetCode: 'USDC',
    dueDate: '2026-12-01',
    items: [{ description: 'Logo', quantity: '1.5', unitPrice: '40' }],
  };

  it('parses amounts and quantities into integers', () => {
    expect(invoiceDraftSchema.parse({ ...valid, discount: '5', taxBps: 750 })).toEqual({
      clientId: null,
      assetCode: 'USDC',
      dueDate: '2026-12-01',
      items: [{ description: 'Logo', quantity: 1500, unitPrice: 400_000_000n }],
      discount: 50_000_000n,
      taxBps: 750,
      notes: null,
    });
  });

  it.each([
    ['unknown asset', { assetCode: 'BTC' }],
    ['invalid date', { dueDate: '2026-02-30' }],
    ['no items', { items: [] }],
    ['bad quantity', { items: [{ description: 'x', quantity: '0', unitPrice: '1' }] }],
    ['bad price', { items: [{ description: 'x', quantity: '1', unitPrice: '-1' }] }],
    ['empty description', { items: [{ description: ' ', quantity: '1', unitPrice: '1' }] }],
    ['tax over 100%', { taxBps: 10_001 }],
    ['fractional tax', { taxBps: 1.5 }],
  ])('rejects %s', (_label, patch) => {
    expect(invoiceDraftSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe('profileUpdateSchema', () => {
  it('accepts partial updates', () => {
    expect(profileUpdateSchema.parse({ fiatCurrency: 'NGN' })).toEqual({ fiatCurrency: 'NGN' });
  });

  it('rejects unsupported currencies and malformed accounts', () => {
    expect(profileUpdateSchema.safeParse({ fiatCurrency: 'XYZ' }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ payoutAccount: 'GABC' }).success).toBe(false);
  });
});

describe('paymentTxRequestSchema', () => {
  it('accepts an optional amount', () => {
    expect(paymentTxRequestSchema.parse({ payer: ACCOUNT, rail: 'classic' })).toEqual({
      payer: ACCOUNT,
      rail: 'classic',
    });
    expect(paymentTxRequestSchema.parse({ payer: ACCOUNT, rail: 'contract', amount: '2' })).toEqual(
      { payer: ACCOUNT, rail: 'contract', amount: 20_000_000n },
    );
  });
});
