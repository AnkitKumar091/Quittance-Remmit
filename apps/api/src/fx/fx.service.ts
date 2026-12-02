import { Inject, Injectable, Logger } from '@nestjs/common';
import { STROOPS_PER_UNIT, formatAmount } from '@quittance/shared';
import { ENV, type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

export const FX_FETCH = Symbol('FX_FETCH');

/** CoinGecko ids for the assets Quittance supports. */
const COINGECKO_IDS: Record<string, string> = { XLM: 'stellar', USDC: 'usd-coin' };
const FRESH_MS = 10 * 60 * 1000;
const STALE_LIMIT_MS = 24 * 60 * 60 * 1000;
/** Rates are handled as fixed-point integers with 12 decimals. */
const RATE_SCALE = 10n ** 12n;

export interface FxQuote {
  quote: string;
  /** Decimal string, e.g. "0.138566". */
  rate: string;
  source: string;
  at: string;
}

/** Multiplies a stroop amount by a decimal rate; returns the fiat value rounded to 2 decimals. */
export function convertToFiat(stroops: bigint, rate: string): string {
  const match = /^(\d+)(?:\.(\d{1,12}))?/.exec(rate);
  if (!match) throw new Error(`invalid rate "${rate}"`);
  const scaledRate =
    BigInt(match[1] ?? '0') * RATE_SCALE + BigInt((match[2] ?? '').padEnd(12, '0'));
  // stroops * rate gives value in (1e-7 * 1e-12) units; reduce to cents with half-up rounding.
  const divisor = (STROOPS_PER_UNIT * RATE_SCALE) / 100n;
  const cents = (stroops * scaledRate + divisor / 2n) / divisor;
  return formatAmount(cents * 100_000n, 2);
}

/**
 * Fiat display rates from CoinGecko, cached in Postgres. Display only: payments are always made
 * in the invoice asset. Failures never block invoicing; callers get null instead.
 */
@Injectable()
export class FxService {
  private readonly logger = new Logger(FxService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FX_FETCH) private readonly fetchImpl: typeof fetch,
  ) {}

  async quote(assetCode: string, fiat: string): Promise<FxQuote | null> {
    if (!this.env.FX_ENABLED) return null;
    const id = COINGECKO_IDS[assetCode];
    if (!id) return null;
    const quote = fiat.toUpperCase();
    const cached = await this.prisma.fxRate.findUnique({
      where: { base_quote: { base: assetCode, quote } },
    });
    const age = cached ? Date.now() - cached.fetchedAt.getTime() : Infinity;
    if (cached && age < FRESH_MS) return this.toQuote(cached);

    try {
      const rate = await this.fetchRate(id, quote);
      const saved = await this.prisma.fxRate.upsert({
        where: { base_quote: { base: assetCode, quote } },
        create: { base: assetCode, quote, rate, source: 'coingecko', fetchedAt: new Date() },
        update: { rate, source: 'coingecko', fetchedAt: new Date() },
      });
      return this.toQuote(saved);
    } catch (error) {
      this.logger.warn(`rate ${assetCode}/${quote} unavailable: ${(error as Error).message}`);
      return cached && age < STALE_LIMIT_MS ? this.toQuote(cached) : null;
    }
  }

  private async fetchRate(id: string, quote: string): Promise<string> {
    const url = `${this.env.COINGECKO_API_URL}/simple/price?ids=${id}&vs_currencies=${quote.toLowerCase()}`;
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.env.COINGECKO_API_KEY) headers['x-cg-demo-api-key'] = this.env.COINGECKO_API_KEY;
    const res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as Record<string, Record<string, number>>;
    const value = body[id]?.[quote.toLowerCase()];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error('rate missing from response');
    }
    return value.toFixed(12).replace(/\.?0+$/, '');
  }

  private toQuote(row: {
    quote: string;
    rate: { toString(): string };
    source: string;
    fetchedAt: Date;
  }): FxQuote {
    return {
      quote: row.quote,
      rate: row.rate.toString(),
      source: row.source,
      at: row.fetchedAt.toISOString(),
    };
  }
}
