const DEFAULT_API_URL = 'http://localhost:4000';

/** Server-side base URL of the API (no trailing slash). Never exposed to the browser. */
export function apiBaseUrl(raw: string | undefined = process.env.API_URL): string {
  const value = raw?.trim() || DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`API_URL is not a valid URL: "${value}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`API_URL must use http or https, got "${url.protocol}"`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export const SOROBAN_RPC_URL =
  process.env.NEXT_PUBLIC_SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org';
