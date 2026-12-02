import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AmountError,
  MAX_STROOPS,
  STROOPS_PER_UNIT,
  applyBps,
  assertBps,
  formatAmount,
  parseAmount,
} from './money.js';

describe('parseAmount', () => {
  it.each([
    ['0', 0n],
    ['1', 10_000_000n],
    ['12.5', 125_000_000n],
    ['0.0000001', 1n],
    ['007.10', 71_000_000n],
    ['  3.25  ', 32_500_000n],
    ['922337203685.4775807', MAX_STROOPS],
  ])('parses %j', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each(['', ' ', '-1', '+1', '1e5', '1,000', '1.', '.5', '1.12345678', 'abc', '0x10', '1 000'])(
    'rejects %j',
    (input) => {
      expect(() => parseAmount(input)).toThrow(AmountError);
    },
  );

  it('rejects values above the int64 limit', () => {
    expect(() => parseAmount('922337203685.4775808')).toThrow(/maximum/);
  });
});

describe('formatAmount', () => {
  it.each([
    [0n, 0, '0'],
    [1n, 0, '0.0000001'],
    [125_000_000n, 0, '12.5'],
    [125_000_000n, 2, '12.50'],
    [10_000_000n, 2, '1.00'],
    [-25_000_000n, 0, '-2.5'],
    [MAX_STROOPS, 0, '922337203685.4775807'],
    [STROOPS_PER_UNIT, 99, '1.0000000'],
    [STROOPS_PER_UNIT, -3, '1'],
  ])('formats %s with %i min digits', (stroops, digits, expected) => {
    expect(formatAmount(stroops, digits)).toBe(expected);
  });

  it('round-trips with parseAmount for every valid amount', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: MAX_STROOPS }), (stroops) => {
        expect(parseAmount(formatAmount(stroops))).toBe(stroops);
      }),
    );
  });
});

describe('applyBps', () => {
  it.each([
    [100_000_000n, 0, 0n],
    [100_000_000n, 10_000, 100_000_000n],
    [100_000_000n, 750, 7_500_000n],
    // 0.5 stroop rounds up, 0.4999 rounds down
    [1n, 5_000, 1n],
    [1n, 4_999, 0n],
    [3n, 5_000, 2n],
  ])('%s at %i bps', (amount, bps, expected) => {
    expect(applyBps(amount, bps)).toBe(expected);
  });

  it('never exceeds the original amount', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: MAX_STROOPS }),
        fc.integer({ min: 0, max: 10_000 }),
        (amount, bps) => {
          const result = applyBps(amount, bps);
          expect(result >= 0n && result <= amount).toBe(true);
        },
      ),
    );
  });

  it('rejects negative amounts', () => {
    expect(() => applyBps(-1n, 100)).toThrow(AmountError);
  });
});

describe('assertBps', () => {
  it.each([-1, 10_001, 1.5, Number.NaN])('rejects %s', (bps) => {
    expect(() => assertBps(bps)).toThrow(AmountError);
  });

  it.each([0, 1, 10_000])('accepts %s', (bps) => {
    expect(() => assertBps(bps)).not.toThrow();
  });
});
