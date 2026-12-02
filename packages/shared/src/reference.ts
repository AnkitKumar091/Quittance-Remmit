/**
 * Payment references are what payers put in the transaction memo.
 *
 * Format: "Q" + 9 Crockford base32 symbols (45 random bits) + 2 check symbols, e.g. Q7K3M9XPAB4F.
 * The check value is (body mod 1021) encoded as two base32 symbols. Because 1021 is prime and
 * larger than any single-symbol difference, every single-symbol substitution and every adjacent
 * transposition in the body is detected, so a mistyped memo is never silently matched to another
 * invoice. Input is normalised Crockford-style: case-insensitive, O->0, I/L->1, spaces and
 * hyphens ignored.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PREFIX = 'Q';
const BODY_LENGTH = 9;
const CHECK_LENGTH = 2;
const MODULUS = 1021n;

export const REFERENCE_LENGTH = PREFIX.length + BODY_LENGTH + CHECK_LENGTH;

export type ReferenceCheck =
  | { ok: true; reference: string }
  | { ok: false; reason: 'format' | 'checksum'; normalized: string };

function bodyValue(body: string): bigint {
  let value = 0n;
  for (const char of body) {
    value = value * 32n + BigInt(ALPHABET.indexOf(char));
  }
  return value;
}

function checkSymbols(body: string): string {
  const check = Number(bodyValue(body) % MODULUS);
  return `${ALPHABET[Math.floor(check / 32)]}${ALPHABET[check % 32]}`;
}

function defaultRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Creates a new random reference. `randomBytes` is injectable for tests. */
export function generateReference(
  randomBytes: (length: number) => Uint8Array = defaultRandomBytes,
): string {
  const bytes = randomBytes(BODY_LENGTH);
  if (bytes.length < BODY_LENGTH) {
    throw new Error('randomBytes returned too few bytes');
  }
  let body = '';
  for (let i = 0; i < BODY_LENGTH; i += 1) {
    // 256 is a multiple of 32, so taking the low 5 bits is unbiased.
    body += ALPHABET[(bytes[i] ?? 0) & 31];
  }
  return `${PREFIX}${body}${checkSymbols(body)}`;
}

/** Uppercases, strips separators and maps the Crockford look-alikes. Does not validate. */
export function normalizeReference(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

function hasValidShape(normalized: string): boolean {
  if (normalized.length !== REFERENCE_LENGTH || !normalized.startsWith(PREFIX)) {
    return false;
  }
  for (const char of normalized.slice(PREFIX.length)) {
    if (!ALPHABET.includes(char)) return false;
  }
  return true;
}

function checksumMatches(normalized: string): boolean {
  const body = normalized.slice(PREFIX.length, PREFIX.length + BODY_LENGTH);
  return normalized.slice(PREFIX.length + BODY_LENGTH) === checkSymbols(body);
}

export function checkReference(input: string): ReferenceCheck {
  const normalized = normalizeReference(input);
  if (!hasValidShape(normalized)) {
    return { ok: false, reason: 'format', normalized };
  }
  if (!checksumMatches(normalized)) {
    return { ok: false, reason: 'checksum', normalized };
  }
  return { ok: true, reference: normalized };
}

/**
 * For a well-formed reference with a bad checksum, returns every valid reference reachable by
 * one symbol substitution or one adjacent transposition. The caller intersects this with the
 * payee's open invoices to suggest the intended one.
 */
export function referenceCorrections(input: string): string[] {
  const normalized = normalizeReference(input);
  if (!hasValidShape(normalized) || checksumMatches(normalized)) {
    return [];
  }
  const candidates = new Set<string>();
  const chars = normalized.split('');
  for (let i = PREFIX.length; i < chars.length; i += 1) {
    const original = chars[i] as string;
    for (const replacement of ALPHABET) {
      if (replacement === original) continue;
      chars[i] = replacement;
      const candidate = chars.join('');
      if (checksumMatches(candidate)) candidates.add(candidate);
    }
    chars[i] = original;
  }
  for (let i = PREFIX.length; i < chars.length - 1; i += 1) {
    const swapped = [...chars];
    [swapped[i], swapped[i + 1]] = [swapped[i + 1] as string, swapped[i] as string];
    const candidate = swapped.join('');
    if (candidate !== normalized && checksumMatches(candidate)) candidates.add(candidate);
  }
  return [...candidates].sort();
}

/** Groups a reference for display: Q7K3-M9XP-AB4F. The memo itself never contains hyphens. */
export function formatReference(reference: string): string {
  return reference.match(/.{1,4}/g)?.join('-') ?? reference;
}
