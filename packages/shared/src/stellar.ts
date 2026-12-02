import { formatAmount } from './money.js';

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
/** Circle's USDC issuer on Stellar testnet. */
export const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

export const ASSET_CODES = ['XLM', 'USDC'] as const;
export type AssetCode = (typeof ASSET_CODES)[number];

export interface AssetRef {
  code: string;
  /** null for native XLM */
  issuer: string | null;
}

export function assetFor(code: AssetCode, usdcIssuer: string = TESTNET_USDC_ISSUER): AssetRef {
  return code === 'XLM' ? { code: 'XLM', issuer: null } : { code: 'USDC', issuer: usdcIssuer };
}

export function sameAsset(a: AssetRef, b: AssetRef): boolean {
  return a.code === b.code && (a.issuer ?? null) === (b.issuer ?? null);
}

/** Shape check for an ed25519 public key (G...). The API additionally verifies the checksum. */
export const ACCOUNT_ID_PATTERN = /^G[A-Z2-7]{55}$/;

/** Stellar text memos are limited to 28 bytes. */
export const MAX_TEXT_MEMO_BYTES = 28;

export interface PayUriInput {
  destination: string;
  amount: bigint;
  asset: AssetRef;
  memo: string;
  networkPassphrase: string;
  /** Shown by the wallet; truncated to 300 characters as SEP-7 requires. */
  message?: string;
}

/** Builds a SEP-7 `web+stellar:pay` URI. */
export function buildPayUri(input: PayUriInput): string {
  if (new TextEncoder().encode(input.memo).length > MAX_TEXT_MEMO_BYTES) {
    throw new Error('memo exceeds 28 bytes');
  }
  const params: [string, string][] = [
    ['destination', input.destination],
    ['amount', formatAmount(input.amount)],
  ];
  if (input.asset.issuer) {
    params.push(['asset_code', input.asset.code], ['asset_issuer', input.asset.issuer]);
  }
  params.push(
    ['memo', input.memo],
    ['memo_type', 'MEMO_TEXT'],
    ['network_passphrase', input.networkPassphrase],
  );
  if (input.message) {
    params.push(['msg', input.message.slice(0, 300)]);
  }
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  return `web+stellar:pay?${query}`;
}
