export type ApiHealth = 'up' | 'db-down' | 'unreachable';

/** Calls the API health endpoint and maps the outcome to a display state. Never throws. */
export async function fetchApiHealth(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2_000,
): Promise<ApiHealth> {
  try {
    const res = await fetchImpl(`${baseUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return 'up';
    if (res.status === 503) return 'db-down';
    return 'unreachable';
  } catch {
    return 'unreachable';
  }
}
