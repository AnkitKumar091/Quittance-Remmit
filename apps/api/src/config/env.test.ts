import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { loadEnv, publicWebUrl } from './env';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db?schema=public',
  JWT_SECRET: 'x'.repeat(32),
  AUTH_SIGNING_SECRET: Keypair.random().secret(),
};

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv(valid);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      WEB_ORIGIN: 'http://localhost:3000',
      STELLAR_NETWORK: 'testnet',
      HORIZON_URL: 'https://horizon-testnet.stellar.org',
      INGEST_ENABLED: true,
      REMINDERS_ENABLED: true,
      FX_ENABLED: true,
    });
    expect(env.SETTLEMENT_CONTRACT_ID).toBeUndefined();
    expect(env.SMTP_URL).toBeUndefined();
  });

  it('coerces numbers and booleans', () => {
    const env = loadEnv({ ...valid, PORT: '8080', INGEST_ENABLED: 'false', FX_ENABLED: '0' });
    expect(env.PORT).toBe(8080);
    expect(env.INGEST_ENABLED).toBe(false);
    expect(env.FX_ENABLED).toBe(false);
  });

  it('treats empty optional values as unset', () => {
    const env = loadEnv({ ...valid, SETTLEMENT_CONTRACT_ID: '', SMTP_URL: '' });
    expect(env.SETTLEMENT_CONTRACT_ID).toBeUndefined();
    expect(env.SMTP_URL).toBeUndefined();
  });

  it.each([
    ['DATABASE_URL', 'mysql://localhost/db'],
    ['DATABASE_URL', 'not a url'],
    ['PORT', '70000'],
    ['PORT', 'abc'],
    ['NODE_ENV', 'staging'],
    ['WEB_ORIGIN', 'ftp://example.com'],
    ['JWT_SECRET', 'short'],
    ['AUTH_SIGNING_SECRET', Keypair.random().publicKey()],
    ['STELLAR_NETWORK', 'mainnet'],
    ['SETTLEMENT_CONTRACT_ID', 'CNOTACONTRACT'],
    ['USDC_ISSUER', 'GABC'],
    ['SMTP_URL', 'http://mail.example.com'],
    ['INGEST_INTERVAL_MS', '10'],
  ])('rejects %s=%j', (key, value) => {
    expect(() => loadEnv({ ...valid, [key]: value })).toThrow(new RegExp(key));
  });

  it('requires the secrets', () => {
    expect(() => loadEnv({ DATABASE_URL: valid.DATABASE_URL })).toThrow(/JWT_SECRET/);
  });
});

describe('publicWebUrl', () => {
  it('prefers PUBLIC_WEB_URL and strips trailing slashes', () => {
    expect(publicWebUrl(loadEnv(valid))).toBe('http://localhost:3000');
    expect(publicWebUrl(loadEnv({ ...valid, PUBLIC_WEB_URL: 'https://pay.example.com/' }))).toBe(
      'https://pay.example.com',
    );
  });
});
