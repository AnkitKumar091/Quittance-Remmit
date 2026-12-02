import { StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';

export const ENV = Symbol('ENV');

const stellarSecret = z
  .string()
  .refine(
    (value) => StrKey.isValidEd25519SecretSeed(value),
    'must be a Stellar secret seed (S...)',
  );

const contractId = z
  .string()
  .refine((value) => StrKey.isValidContract(value), 'must be a contract id (C...)');

const accountId = z
  .string()
  .refine((value) => StrKey.isValidEd25519PublicKey(value), 'must be a Stellar account id (G...)');

const httpUrl = z.url({ protocol: /^https?$/ });

const optionalString = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: 'DATABASE_URL must be a postgres:// or postgresql:// URL',
  }),
  WEB_ORIGIN: httpUrl.default('http://localhost:3000'),
  /** Public URL of the web app, used in emails, PDFs and pay links. */
  PUBLIC_WEB_URL: optionalString(httpUrl),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  /** Signs SEP-10 sign-in challenges only. It must never hold funds. */
  AUTH_SIGNING_SECRET: stellarSecret,
  /** Domain shown in the wallet when signing in, e.g. "app.example.com". */
  HOME_DOMAIN: z.string().min(1).default('localhost:3000'),

  STELLAR_NETWORK: z.literal('testnet').default('testnet'),
  HORIZON_URL: httpUrl.default('https://horizon-testnet.stellar.org'),
  SOROBAN_RPC_URL: httpUrl.default('https://soroban-testnet.stellar.org'),
  USDC_ISSUER: accountId.default('GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'),
  /** Deployed invoice_settlement contract. When unset, the on-chain rail is disabled. */
  SETTLEMENT_CONTRACT_ID: optionalString(contractId),

  /**
   * Number of reverse proxies in front of the API (e.g. 2 for Vercel rewrite + Render).
   * Needed so rate limits use the real client IP from X-Forwarded-For. 0 = connect directly.
   */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

  /** Per-IP request limits. Only ever disabled by the test suite. */
  RATE_LIMIT_ENABLED: z.stringbool().default(true),

  INGEST_ENABLED: z.stringbool().default(true),
  INGEST_INTERVAL_MS: z.coerce.number().int().min(1000).default(5000),

  /** e.g. smtp://user:pass@smtp.example.com:587. When unset, emails are logged, not sent. */
  SMTP_URL: optionalString(z.url({ protocol: /^smtps?$/ })),
  MAIL_FROM: z.string().min(3).default('Quittance <no-reply@localhost>'),
  REMINDERS_ENABLED: z.stringbool().default(true),

  FX_ENABLED: z.stringbool().default(true),
  COINGECKO_API_URL: httpUrl.default('https://api.coingecko.com/api/v3'),
  COINGECKO_API_KEY: optionalString(z.string().min(1)),
});

export type Env = z.infer<typeof envSchema>;

/** Parses and validates configuration; throws one readable error listing every problem. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export function publicWebUrl(env: Env): string {
  return (env.PUBLIC_WEB_URL ?? env.WEB_ORIGIN).replace(/\/+$/, '');
}
