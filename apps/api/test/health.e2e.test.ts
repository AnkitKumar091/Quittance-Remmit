import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestContext, createTestApp, hasDatabase } from './helpers';

// Runs against a real Postgres (docker compose / prisma dev locally, a service container in CI).
describe.runIf(hasDatabase)('GET /health (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx?.app.close();
  });

  it('reports the database as up', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('sends security headers', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('serves the API under /v1', async () => {
    await request(ctx.app.getHttpServer()).get('/v1/does-not-exist').expect(404);
  });
});
