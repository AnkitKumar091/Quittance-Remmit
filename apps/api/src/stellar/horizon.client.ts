import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../config/env';

/** Subset of a Horizon payment-like operation record (joined with its transaction). */
export interface HorizonPaymentRecord {
  id: string;
  paging_token: string;
  type: string;
  transaction_successful: boolean;
  transaction_hash: string;
  created_at: string;
  from?: string;
  to?: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  transaction?: { memo_type?: string; memo?: string; ledger?: number };
}

export interface HorizonPage {
  records: HorizonPaymentRecord[];
}

export const HORIZON_FETCH = Symbol('HORIZON_FETCH');

/**
 * Thin, typed client for the Horizon endpoints the ingester needs. It uses `fetch` directly so
 * tests can replay recorded responses.
 */
@Injectable()
export class HorizonClient {
  private readonly baseUrl: string;

  constructor(
    @Inject(ENV) env: Env,
    @Inject(HORIZON_FETCH) private readonly fetchImpl: typeof fetch,
  ) {
    this.baseUrl = env.HORIZON_URL.replace(/\/+$/, '');
  }

  /** Payments to and from `account`, oldest first, after `cursor`. Empty for unfunded accounts. */
  async payments(account: string, cursor: string, limit = 200): Promise<HorizonPage> {
    const url =
      `${this.baseUrl}/accounts/${encodeURIComponent(account)}/payments` +
      `?cursor=${encodeURIComponent(cursor)}&order=asc&limit=${limit}&join=transactions`;
    const body = await this.getJson(url);
    return { records: body?._embedded?.records ?? [] };
  }

  /** Paging token of the newest payment, or "0" when the account has none (or does not exist). */
  async latestPagingToken(account: string): Promise<string> {
    const url = `${this.baseUrl}/accounts/${encodeURIComponent(account)}/payments?order=desc&limit=1`;
    const body = await this.getJson(url);
    return body?._embedded?.records?.[0]?.paging_token ?? '0';
  }

  private async getJson(
    url: string,
  ): Promise<{ _embedded?: { records?: HorizonPaymentRecord[] } } | null> {
    const res = await this.fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Horizon ${res.status} for ${url}`);
    }
    return (await res.json()) as { _embedded?: { records?: HorizonPaymentRecord[] } };
  }
}
