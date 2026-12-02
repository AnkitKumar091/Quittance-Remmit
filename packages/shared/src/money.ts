/**
 * Money is always represented as an integer number of base units ("stroops"),
 * 1 unit = 10^7 stroops, which is the precision of every Stellar asset.
 * Floats are never used for amounts anywhere in Quittance.
 */

export const ASSET_DECIMALS = 7;
export const STROOPS_PER_UNIT = 10n ** BigInt(ASSET_DECIMALS);

/** Largest amount a classic Stellar payment can carry: int64 max, in stroops. */
export const MAX_STROOPS = 9_223_372_036_854_775_807n;

/** 100% expressed in basis points. */
export const BPS_DENOMINATOR = 10_000n;

export class AmountError extends Error {
  override readonly name = 'AmountError';
}

const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

/**
 * Parses a human decimal string ("12.5", "0.0000001") into stroops.
 * Rejects signs, exponents, separators, more than 7 decimals and values above MAX_STROOPS.
 */
export function parseAmount(input: string): bigint {
  const match = DECIMAL_PATTERN.exec(input.trim());
  if (!match) {
    throw new AmountError(`"${input}" is not a valid amount`);
  }
  const whole = match[1] ?? '0';
  const fraction = match[2] ?? '';
  if (fraction.length > ASSET_DECIMALS) {
    throw new AmountError(`"${input}" has more than ${ASSET_DECIMALS} decimal places`);
  }
  const stroops = BigInt(whole) * STROOPS_PER_UNIT + BigInt(fraction.padEnd(ASSET_DECIMALS, '0'));
  if (stroops > MAX_STROOPS) {
    throw new AmountError(`"${input}" exceeds the maximum Stellar amount`);
  }
  return stroops;
}

/**
 * Formats stroops as a decimal string without trailing zeros, e.g. 125000000n -> "12.5".
 * `minFractionDigits` pads the fraction (clamped to 0..7), e.g. 2 -> "12.50".
 * The output is accepted by the Stellar SDK as an amount string.
 */
export function formatAmount(stroops: bigint, minFractionDigits = 0): string {
  const minDigits = Math.min(Math.max(Math.trunc(minFractionDigits), 0), ASSET_DECIMALS);
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / STROOPS_PER_UNIT;
  let fraction = (abs % STROOPS_PER_UNIT)
    .toString()
    .padStart(ASSET_DECIMALS, '0')
    .replace(/0+$/, '');
  if (fraction.length < minDigits) {
    fraction = fraction.padEnd(minDigits, '0');
  }
  return `${negative ? '-' : ''}${whole.toString()}${fraction ? `.${fraction}` : ''}`;
}

/** Validates a basis-point rate (0..10000 inclusive, integer). */
export function assertBps(bps: number): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > Number(BPS_DENOMINATOR)) {
    throw new AmountError(`basis points must be an integer between 0 and 10000, got ${bps}`);
  }
}

/**
 * Returns `amount * bps / 10000`, rounded half-up to the nearest stroop.
 * Used for tax lines so every client computes the same total.
 */
export function applyBps(amount: bigint, bps: number): bigint {
  assertBps(bps);
  if (amount < 0n) {
    throw new AmountError('amount must not be negative');
  }
  return (amount * BigInt(bps) + BPS_DENOMINATOR / 2n) / BPS_DENOMINATOR;
}
