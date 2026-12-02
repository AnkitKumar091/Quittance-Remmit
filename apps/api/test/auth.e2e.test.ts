import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type TestContext,
  createTestApp,
  hasDatabase,
  resetDatabase,
  signChallenge,
  signIn,
} from './helpers';

describe.runIf(hasDatabase)('auth (e2e)', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it('signs in with a wallet-signed SEP-10 challenge and creates the user', async () => {
    const user = await signIn(ctx.app);
    expect(user.cookie).toMatch(/^quittance_session=/);
    const me = await user.api.get('/v1/me').expect(200);
    expect(me.body).toMatchObject({
      account: user.account,
      payoutAccount: user.account,
      fiatCurrency: 'USD',
    });
  });

  it('sets an httpOnly, SameSite=Lax cookie', async () => {
    const keypair = Keypair.random();
    const challenge = await http()
      .post('/v1/auth/challenge')
      .send({ account: keypair.publicKey() });
    const res = await http()
      .post('/v1/auth/token')
      .send({ transaction: signChallenge(challenge.body.transaction, keypair) })
      .expect(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0] ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('rejects a replayed challenge', async () => {
    const keypair = Keypair.random();
    const challenge = await http()
      .post('/v1/auth/challenge')
      .send({ account: keypair.publicKey() });
    const signed = signChallenge(challenge.body.transaction, keypair);
    await http().post('/v1/auth/token').send({ transaction: signed }).expect(200);
    const replay = await http().post('/v1/auth/token').send({ transaction: signed }).expect(401);
    expect(replay.body.message).toMatch(/already used/);
  });

  it('rejects a challenge signed by a different key', async () => {
    const challenge = await http()
      .post('/v1/auth/challenge')
      .send({ account: Keypair.random().publicKey() });
    await http()
      .post('/v1/auth/token')
      .send({ transaction: signChallenge(challenge.body.transaction, Keypair.random()) })
      .expect(401);
  });

  it('rejects an unsigned challenge and garbage input', async () => {
    const challenge = await http()
      .post('/v1/auth/challenge')
      .send({ account: Keypair.random().publicKey() });
    await http()
      .post('/v1/auth/token')
      .send({ transaction: challenge.body.transaction })
      .expect(401);
    await http().post('/v1/auth/token').send({ transaction: 'AAAA' }).expect(401);
    await http().post('/v1/auth/token').send({}).expect(400);
  });

  it('validates the account id', async () => {
    const res = await http().post('/v1/auth/challenge').send({ account: 'GNOTAKEY' }).expect(400);
    expect(res.body.issues[0].path).toBe('account');
    // Correct shape but bad checksum
    const bad = `G${'A'.repeat(55)}`;
    await http().post('/v1/auth/challenge').send({ account: bad }).expect(400);
  });

  it('requires a session for protected routes', async () => {
    await http().get('/v1/me').expect(401);
    await http().get('/v1/me').set('cookie', 'quittance_session=forged').expect(401);
  });

  it('requires the CSRF header on state-changing requests', async () => {
    const user = await signIn(ctx.app);
    await http()
      .patch('/v1/me')
      .set('cookie', user.cookie)
      .send({ displayName: 'Ada' })
      .expect(403);
    const ok = await user.api.patch('/v1/me', { displayName: 'Ada' }).expect(200);
    expect(ok.body.displayName).toBe('Ada');
  });

  it('updates the profile with validation', async () => {
    const user = await signIn(ctx.app);
    const payout = Keypair.random().publicKey();
    const res = await user.api
      .patch('/v1/me', { businessName: 'Ada Studio', payoutAccount: payout, fiatCurrency: 'NGN' })
      .expect(200);
    expect(res.body).toMatchObject({
      businessName: 'Ada Studio',
      payoutAccount: payout,
      fiatCurrency: 'NGN',
    });
    await user.api.patch('/v1/me', { fiatCurrency: 'XYZ' }).expect(400);
    await user.api.patch('/v1/me', { payoutAccount: `G${'A'.repeat(55)}` }).expect(400);
  });

  it('rate-limits sign-in attempts per client', async () => {
    const limited = await createTestApp({ envOverrides: { RATE_LIMIT_ENABLED: 'true' } });
    try {
      const account = Keypair.random().publicKey();
      const statuses: number[] = [];
      for (let i = 0; i < 21; i += 1) {
        const res = await request(limited.app.getHttpServer())
          .post('/v1/auth/challenge')
          .send({ account });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
      expect(statuses[20]).toBe(429);
    } finally {
      await limited.app.close();
    }
  });

  it('logs out by clearing the cookie', async () => {
    const user = await signIn(ctx.app);
    const res = await user.api.post('/v1/auth/logout').expect(204);
    expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(/quittance_session=;/);
  });
});
