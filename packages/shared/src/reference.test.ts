import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  REFERENCE_LENGTH,
  checkReference,
  formatReference,
  generateReference,
  normalizeReference,
  referenceCorrections,
} from './reference.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const bytesArb = fc.uint8Array({ minLength: 9, maxLength: 9 });
const fixedBytes = (values: number[]) => () => Uint8Array.from(values);

describe('generateReference', () => {
  it('produces a 12-symbol reference that passes its own checksum', () => {
    fc.assert(
      fc.property(bytesArb, (bytes) => {
        const ref = generateReference(() => bytes);
        expect(ref).toHaveLength(REFERENCE_LENGTH);
        expect(ref).toMatch(/^Q[0-9A-HJKMNP-TV-Z]{11}$/);
        expect(checkReference(ref)).toEqual({ ok: true, reference: ref });
      }),
    );
  });

  it('is deterministic for given random bytes', () => {
    const ref = generateReference(fixedBytes([0, 1, 2, 3, 4, 5, 6, 7, 8]));
    expect(ref.slice(0, 10)).toBe('Q012345678');
    expect(generateReference(fixedBytes([0, 1, 2, 3, 4, 5, 6, 7, 8]))).toBe(ref);
  });

  it('uses the default CSPRNG', () => {
    const refs = new Set(Array.from({ length: 50 }, () => generateReference()));
    expect(refs.size).toBe(50);
  });

  it('rejects short random input', () => {
    expect(() => generateReference(() => new Uint8Array(3))).toThrow();
  });
});

describe('checkReference', () => {
  const ref = generateReference(fixedBytes([9, 30, 4, 17, 22, 1, 0, 31, 12]));

  it('normalises case, separators and look-alike symbols', () => {
    const messy = formatReference(ref).toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    expect(checkReference(` ${messy} `)).toEqual({ ok: true, reference: ref });
  });

  it.each(['', 'Q123', 'X7K3M9XPAB4F', 'Q7K3M9XPAB4FF', 'Q7K3M9XPAB4U', 'INV-0001'])(
    'reports %j as a format error',
    (input) => {
      expect(checkReference(input)).toMatchObject({ ok: false, reason: 'format' });
    },
  );

  it('detects every single-symbol substitution', () => {
    fc.assert(
      fc.property(
        bytesArb,
        fc.integer({ min: 1, max: 11 }),
        fc.integer({ min: 1, max: 31 }),
        (bytes, position, shift) => {
          const valid = generateReference(() => bytes);
          const original = ALPHABET.indexOf(valid[position] as string);
          const typo =
            valid.slice(0, position) +
            ALPHABET[(original + shift) % 32] +
            valid.slice(position + 1);
          expect(checkReference(typo)).toMatchObject({ ok: false, reason: 'checksum' });
        },
      ),
    );
  });

  it('detects every adjacent transposition of distinct body symbols', () => {
    fc.assert(
      // positions 1..9 are the body; i and i + 1 must both be inside it
      fc.property(bytesArb, fc.integer({ min: 1, max: 8 }), (bytes, i) => {
        const valid = generateReference(() => bytes);
        fc.pre(valid[i] !== valid[i + 1]);
        const typo = valid.slice(0, i) + valid[i + 1] + valid[i] + valid.slice(i + 2);
        expect(checkReference(typo).ok).toBe(false);
      }),
    );
  });
});

describe('referenceCorrections', () => {
  it('includes the intended reference for a single typo', () => {
    fc.assert(
      fc.property(
        bytesArb,
        fc.integer({ min: 1, max: 11 }),
        fc.integer({ min: 1, max: 31 }),
        (bytes, position, shift) => {
          const valid = generateReference(() => bytes);
          const original = ALPHABET.indexOf(valid[position] as string);
          const typo =
            valid.slice(0, position) +
            ALPHABET[(original + shift) % 32] +
            valid.slice(position + 1);
          expect(referenceCorrections(typo)).toContain(valid);
        },
      ),
    );
  });

  it('includes the intended reference for a transposition', () => {
    const valid = generateReference(fixedBytes([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    const typo = valid.slice(0, 3) + valid[4] + valid[3] + valid.slice(5);
    expect(referenceCorrections(typo)).toContain(valid);
  });

  it('returns nothing for valid or malformed input', () => {
    const valid = generateReference();
    expect(referenceCorrections(valid)).toEqual([]);
    expect(referenceCorrections('hello')).toEqual([]);
  });
});

describe('normalizeReference / formatReference', () => {
  it('normalises', () => {
    expect(normalizeReference('q7k3-m9xp ab4f')).toBe('Q7K3M9XPAB4F');
    expect(normalizeReference('qoil')).toBe('Q011');
  });

  it('groups in fours', () => {
    expect(formatReference('Q7K3M9XPAB4F')).toBe('Q7K3-M9XP-AB4F');
  });
});
