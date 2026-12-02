import { describe, expect, it, vi } from 'vitest';
import { fetchApiHealth } from './health';

const respond = (status: number) => vi.fn<typeof fetch>(async () => new Response(null, { status }));

describe('fetchApiHealth', () => {
  it('calls /health on the given base URL', async () => {
    const fetchImpl = respond(200);
    await fetchApiHealth('http://api.test', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://api.test/health',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it.each([
    [200, 'up'],
    [503, 'db-down'],
    [500, 'unreachable'],
    [404, 'unreachable'],
  ] as const)('maps HTTP %i to %s', async (status, expected) => {
    await expect(fetchApiHealth('http://api.test', respond(status))).resolves.toBe(expected);
  });

  it('reports unreachable on network errors', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(fetchApiHealth('http://api.test', fetchImpl)).resolves.toBe('unreachable');
  });
});
