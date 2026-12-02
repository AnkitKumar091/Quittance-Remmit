import { describe, expect, it } from 'vitest';
import {
  TESTNET_PASSPHRASE,
  TESTNET_USDC_ISSUER,
  assetFor,
  buildPayUri,
  sameAsset,
} from './stellar.js';

const DEST = 'GCKFBEIYV2U22IO2BJ4KVJOIP7XPWQGQFKKWXR6DOSJBV7STMAQSMTGG';

function params(uri: string): URLSearchParams {
  expect(uri.startsWith('web+stellar:pay?')).toBe(true);
  return new URLSearchParams(uri.slice('web+stellar:pay?'.length));
}

describe('buildPayUri', () => {
  it('builds a USDC payment request', () => {
    const uri = buildPayUri({
      destination: DEST,
      amount: 125_000_000n,
      asset: assetFor('USDC'),
      memo: 'Q7K3M9XPAB4F',
      networkPassphrase: TESTNET_PASSPHRASE,
      message: 'Invoice INV-0001',
    });
    const p = params(uri);
    expect(p.get('destination')).toBe(DEST);
    expect(p.get('amount')).toBe('12.5');
    expect(p.get('asset_code')).toBe('USDC');
    expect(p.get('asset_issuer')).toBe(TESTNET_USDC_ISSUER);
    expect(p.get('memo')).toBe('Q7K3M9XPAB4F');
    expect(p.get('memo_type')).toBe('MEMO_TEXT');
    expect(p.get('network_passphrase')).toBe(TESTNET_PASSPHRASE);
    expect(p.get('msg')).toBe('Invoice INV-0001');
    // spaces are percent-encoded, never "+"
    expect(uri).toContain('Test%20SDF%20Network%20%3B%20September%202015');
  });

  it('omits asset fields for XLM and truncates the message', () => {
    const p = params(
      buildPayUri({
        destination: DEST,
        amount: 1n,
        asset: assetFor('XLM'),
        memo: 'M',
        networkPassphrase: TESTNET_PASSPHRASE,
        message: 'x'.repeat(400),
      }),
    );
    expect(p.has('asset_code')).toBe(false);
    expect(p.get('amount')).toBe('0.0000001');
    expect(p.get('msg')).toHaveLength(300);
  });

  it('rejects memos longer than 28 bytes', () => {
    expect(() =>
      buildPayUri({
        destination: DEST,
        amount: 1n,
        asset: assetFor('XLM'),
        memo: 'é'.repeat(15),
        networkPassphrase: TESTNET_PASSPHRASE,
      }),
    ).toThrow(/28 bytes/);
  });
});

describe('assets', () => {
  it('compares assets by code and issuer', () => {
    expect(sameAsset(assetFor('XLM'), { code: 'XLM', issuer: null })).toBe(true);
    expect(sameAsset(assetFor('USDC'), { code: 'USDC', issuer: 'GOTHER' })).toBe(false);
    expect(sameAsset(assetFor('USDC', 'GX'), { code: 'USDC', issuer: 'GX' })).toBe(true);
  });
});
