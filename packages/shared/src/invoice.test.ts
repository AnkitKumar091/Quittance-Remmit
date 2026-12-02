import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  InvoiceError,
  MAX_LINE_ITEMS,
  computeTotals,
  formatQuantity,
  lineAmount,
  parseDateOnly,
  parseQuantity,
  paymentState,
  toDateOnly,
} from './invoice.js';
import { MAX_STROOPS, parseAmount } from './money.js';

describe('parseQuantity / formatQuantity', () => {
  it.each([
    ['1', 1000],
    ['2.5', 2500],
    ['0.125', 125],
    ['1000000', 1_000_000_000],
  ])('parses %j', (input, expected) => {
    expect(parseQuantity(input)).toBe(expected);
    expect(formatQuantity(expected)).toBe(input);
  });

  it.each(['0', '0.000', '-1', '1.2345', '1e3', '', 'two', '1000000.001'])(
    'rejects %j',
    (input) => {
      expect(() => parseQuantity(input)).toThrow(InvoiceError);
    },
  );
});

describe('lineAmount', () => {
  it('multiplies with half-up rounding', () => {
    expect(lineAmount(1500, parseAmount('40'))).toBe(parseAmount('60'));
    // 0.001 x 0.0000005 rounds to 0, 0.5 x 0.0000001 = 0.00000005 rounds up to 1 stroop
    expect(lineAmount(1, 1n)).toBe(0n);
    expect(lineAmount(500, 1n)).toBe(1n);
  });

  it('rejects invalid inputs', () => {
    expect(() => lineAmount(0, 1n)).toThrow(InvoiceError);
    expect(() => lineAmount(1.5, 1n)).toThrow(InvoiceError);
    expect(() => lineAmount(1000, -1n)).toThrow(InvoiceError);
  });
});

describe('computeTotals', () => {
  const items = [
    { quantityMilli: 10_000, unitPrice: parseAmount('45') }, // 10 h x 45 = 450
    { quantityMilli: 1_000, unitPrice: parseAmount('50.5') }, // 50.5
  ];

  it('computes subtotal, discount, tax and total', () => {
    expect(computeTotals({ items, discount: parseAmount('0.5'), taxBps: 750 })).toEqual({
      lineAmounts: [parseAmount('450'), parseAmount('50.5')],
      subtotal: parseAmount('500.5'),
      discount: parseAmount('0.5'),
      taxableBase: parseAmount('500'),
      taxAmount: parseAmount('37.5'),
      total: parseAmount('537.5'),
    });
  });

  it('defaults to no discount and no tax', () => {
    expect(computeTotals({ items }).total).toBe(parseAmount('500.5'));
  });

  it('rejects empty and oversized invoices', () => {
    expect(() => computeTotals({ items: [] })).toThrow(/at least one/);
    const many = Array.from({ length: MAX_LINE_ITEMS + 1 }, () => items[0]!);
    expect(() => computeTotals({ items: many })).toThrow(/at most/);
  });

  it('rejects bad discounts and tax rates', () => {
    expect(() => computeTotals({ items, discount: -1n })).toThrow(/negative/);
    expect(() => computeTotals({ items, discount: parseAmount('501') })).toThrow(/exceed/);
    expect(() => computeTotals({ items, taxBps: 10_001 })).toThrow(InvoiceError);
  });

  it('rejects a zero total', () => {
    expect(() => computeTotals({ items, discount: parseAmount('500.5') })).toThrow(/zero/);
  });

  it('rejects totals above the Stellar limit', () => {
    const huge = [{ quantityMilli: 1_000_000_000, unitPrice: MAX_STROOPS / 100_000n }];
    expect(() => computeTotals({ items: huge })).toThrow(/maximum/);
  });

  it('keeps total = subtotal - discount + tax for arbitrary inputs', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            quantityMilli: fc.integer({ min: 1, max: 100_000 }),
            unitPrice: fc.bigInt({ min: 1n, max: 10n ** 12n }),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        fc.integer({ min: 0, max: 10_000 }),
        (lines, taxBps) => {
          let totals;
          try {
            totals = computeTotals({ items: lines, taxBps });
          } catch {
            return; // zero totals from rounding are legitimately rejected
          }
          expect(totals.total).toBe(totals.subtotal - totals.discount + totals.taxAmount);
          expect(totals.subtotal).toBe(totals.lineAmounts.reduce((a, b) => a + b, 0n));
        },
      ),
    );
  });
});

describe('paymentState', () => {
  it.each([
    [100n, 0n, 'OPEN'],
    [100n, 1n, 'PARTIALLY_PAID'],
    [100n, 100n, 'PAID'],
    [100n, 101n, 'OVERPAID'],
  ] as const)('total %s paid %s => %s', (total, paid, expected) => {
    expect(paymentState(total, paid)).toBe(expected);
  });
});

describe('parseDateOnly', () => {
  it('parses calendar dates as UTC midnight', () => {
    expect(parseDateOnly('2026-12-31').toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(toDateOnly(parseDateOnly('2028-02-29'))).toBe('2028-02-29');
  });

  it.each(['2026-02-30', '2026-13-01', '26-01-01', '2026-1-1', 'tomorrow', ''])(
    'rejects %j',
    (input) => {
      expect(() => parseDateOnly(input)).toThrow(InvoiceError);
    },
  );
});
