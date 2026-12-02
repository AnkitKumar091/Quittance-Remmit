import { checkReference, invoiceContentHash, parseAmount } from '@quittance/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canonicalInputOf } from '../src/invoices/invoice.mapper';
import {
  type TestContext,
  createTestApp,
  dateFromToday,
  hasDatabase,
  issueInvoice,
  resetDatabase,
  signIn,
} from './helpers';

const draft = (overrides: object = {}) => ({
  assetCode: 'USDC',
  dueDate: dateFromToday(14),
  items: [
    { description: 'Logo design', quantity: '1.5', unitPrice: '40' },
    { description: 'Revisions', quantity: '2', unitPrice: '15.25' },
  ],
  discount: '0.5',
  taxBps: 750,
  notes: 'Thank you!',
  ...overrides,
});

describe.runIf(hasDatabase)('clients and invoices (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  describe('clients', () => {
    it('creates, lists, updates and archives clients', async () => {
      const user = await signIn(ctx.app);
      const created = await user.api
        .post('/v1/clients', {
          name: ' Grace Ltd ',
          email: 'ap@grace.test',
          company: '',
          address: 'Lagos',
        })
        .expect(201);
      expect(created.body).toMatchObject({
        name: 'Grace Ltd',
        email: 'ap@grace.test',
        company: null,
        archived: false,
      });

      await user.api.patch(`/v1/clients/${created.body.id}`, { name: 'Grace Limited' }).expect(200);
      const list = await user.api.get('/v1/clients').expect(200);
      expect(list.body.map((c: { name: string }) => c.name)).toEqual(['Grace Limited']);

      await user.api.delete(`/v1/clients/${created.body.id}`).expect(204);
      expect((await user.api.get('/v1/clients').expect(200)).body).toEqual([]);
      const all = await user.api.get('/v1/clients?includeArchived=true').expect(200);
      expect(all.body[0].archived).toBe(true);
    });

    it('validates input', async () => {
      const user = await signIn(ctx.app);
      const res = await user.api.post('/v1/clients', { name: '', email: 'nope' }).expect(400);
      expect(res.body.issues.map((i: { path: string }) => i.path).sort()).toEqual([
        'email',
        'name',
      ]);
    });

    it("isolates one user's clients from another", async () => {
      const alice = await signIn(ctx.app);
      const bob = await signIn(ctx.app);
      const client = await alice.api.post('/v1/clients', { name: 'Secret client' }).expect(201);
      await bob.api.get(`/v1/clients/${client.body.id}`).expect(404);
      await bob.api.patch(`/v1/clients/${client.body.id}`, { name: 'x' }).expect(404);
      await bob.api.delete(`/v1/clients/${client.body.id}`).expect(404);
      expect((await bob.api.get('/v1/clients')).body).toEqual([]);
      // and cannot invoice someone else's client
      await bob.api.post('/v1/invoices', draft({ clientId: client.body.id })).expect(400);
    });
  });

  describe('drafts', () => {
    it('computes totals on the server', async () => {
      const user = await signIn(ctx.app);
      const res = await user.api
        .post('/v1/invoices', { ...draft(), total: '1', subtotal: '1' })
        .expect(201);
      // 1.5 x 40 = 60, 2 x 15.25 = 30.5, subtotal 90.5, discount 0.5, tax 7.5% of 90 = 6.75
      expect(res.body).toMatchObject({
        status: 'DRAFT',
        number: null,
        reference: null,
        asset: { code: 'USDC', issuer: ctx.env.USDC_ISSUER },
        subtotal: '90.5',
        discount: '0.5',
        taxAmount: '6.75',
        total: '96.75',
        amountPaid: '0',
        remaining: '96.75',
      });
      expect(res.body.items.map((i: { amount: string }) => i.amount)).toEqual(['60', '30.5']);
    });

    it.each([
      ['no items', { items: [] }],
      ['bad asset', { assetCode: 'BTC' }],
      ['discount above subtotal', { discount: '1000' }],
      ['invalid date', { dueDate: '2026-02-31' }],
      ['tax above 100%', { taxBps: 20_000 }],
    ])('rejects %s', async (_label, patch) => {
      const user = await signIn(ctx.app);
      await user.api.post('/v1/invoices', draft(patch)).expect(400);
    });

    it('edits and deletes drafts', async () => {
      const user = await signIn(ctx.app);
      const created = await user.api.post('/v1/invoices', draft()).expect(201);
      const updated = await user.api
        .patch(
          `/v1/invoices/${created.body.id}`,
          draft({
            assetCode: 'XLM',
            items: [{ description: 'Call', quantity: '1', unitPrice: '5' }],
            discount: '0',
            taxBps: 0,
          }),
        )
        .expect(200);
      expect(updated.body).toMatchObject({ total: '5', asset: { code: 'XLM', issuer: null } });
      expect(updated.body.items).toHaveLength(1);
      await user.api.delete(`/v1/invoices/${created.body.id}`).expect(204);
      await user.api.get(`/v1/invoices/${created.body.id}`).expect(404);
    });
  });

  describe('issuing', () => {
    it('assigns number, checked reference, snapshots and a verifiable content hash', async () => {
      const user = await signIn(ctx.app);
      await user.api
        .patch('/v1/me', { businessName: 'Ada Studio', fiatCurrency: 'EUR' })
        .expect(200);
      const client = await user.api
        .post('/v1/clients', { name: 'Grace', email: 'ap@grace.test', address: 'Lagos' })
        .expect(201);
      const created = await user.api
        .post('/v1/invoices', draft({ clientId: client.body.id }))
        .expect(201);
      const issued = await user.api.post(`/v1/invoices/${created.body.id}/issue`).expect(200);

      expect(issued.body).toMatchObject({
        status: 'OPEN',
        number: 'INV-0001',
        fromName: 'Ada Studio',
        billTo: { name: 'Grace', company: null, address: 'Lagos' },
        issueDate: new Date().toISOString().slice(0, 10),
      });
      expect(checkReference(issued.body.reference)).toEqual({
        ok: true,
        reference: issued.body.reference,
      });
      // FX snapshot from the stubbed provider: 1 USDC = 1 EUR here
      expect(issued.body.fiat).toMatchObject({ currency: 'EUR', rate: '1', total: '96.75' });

      // The stored hash equals an independent recomputation from the stored invoice.
      const stored = await ctx.prisma.invoice.findUniqueOrThrow({
        where: { id: created.body.id },
        include: { lineItems: true },
      });
      expect(issued.body.contentHash).toBe(
        await invoiceContentHash(canonicalInputOf(stored, user.account)),
      );

      // Editing the client later does not change the issued invoice.
      await user.api.patch(`/v1/clients/${client.body.id}`, { name: 'Renamed' }).expect(200);
      const again = await user.api.get(`/v1/invoices/${created.body.id}`).expect(200);
      expect(again.body.billTo.name).toBe('Grace');

      const reminders = await ctx.prisma.reminder.findMany({
        where: { invoiceId: created.body.id },
      });
      expect(reminders.map((r) => r.kind).sort()).toEqual(['BEFORE_DUE', 'ON_DUE', 'OVERDUE']);
    });

    it('numbers invoices sequentially per user', async () => {
      const alice = await signIn(ctx.app);
      const bob = await signIn(ctx.app);
      expect((await issueInvoice(alice)).number).toBe('INV-0001');
      expect((await issueInvoice(alice)).number).toBe('INV-0002');
      expect((await issueInvoice(bob)).number).toBe('INV-0001');
    });

    it('locks issued invoices', async () => {
      const user = await signIn(ctx.app);
      const issued = await issueInvoice(user);
      await user.api.post(`/v1/invoices/${issued.id}/issue`).expect(409);
      await user.api.patch(`/v1/invoices/${issued.id}`, draft()).expect(409);
      await user.api.delete(`/v1/invoices/${issued.id}`).expect(409);
    });

    it('refuses to issue with a past due date', async () => {
      const user = await signIn(ctx.app);
      const created = await user.api
        .post('/v1/invoices', draft({ dueDate: dateFromToday(-1) }))
        .expect(201);
      const res = await user.api.post(`/v1/invoices/${created.body.id}/issue`).expect(400);
      expect(res.body.message).toMatch(/past/);
    });

    it('issues without fiat display when the rate provider is down', async () => {
      const down = await createTestApp({
        fxFetch: async () => new Response('down', { status: 503 }),
      });
      try {
        await resetDatabase(down.prisma);
        const user = await signIn(down.app);
        const issued = await issueInvoice(user);
        expect(issued.status).toBe('OPEN');
        expect(issued.fiat).toBeNull();
      } finally {
        await down.app.close();
      }
    });

    it('creates no reminders when the client has no email', async () => {
      const user = await signIn(ctx.app);
      const issued = await issueInvoice(user);
      expect(await ctx.prisma.reminder.count({ where: { invoiceId: issued.id } })).toBe(0);
    });
  });

  describe('voiding', () => {
    it('voids an unpaid invoice and records an event', async () => {
      const user = await signIn(ctx.app);
      const issued = await issueInvoice(user);
      const res = await user.api.post(`/v1/invoices/${issued.id}/void`).expect(200);
      expect(res.body.status).toBe('VOID');
      await user.api.post(`/v1/invoices/${issued.id}/void`).expect(409);
      const events = await user.api.get(`/v1/invoices/${issued.id}/events`).expect(200);
      expect(events.body.map((e: { type: string }) => e.type)).toEqual(['ISSUED', 'VOIDED']);
    });

    it('refuses to void drafts and paid invoices', async () => {
      const user = await signIn(ctx.app);
      const created = await user.api.post('/v1/invoices', draft()).expect(201);
      await user.api.post(`/v1/invoices/${created.body.id}/void`).expect(409);
      const issued = await issueInvoice(user);
      await ctx.prisma.invoice.update({
        where: { id: issued.id },
        data: { amountPaid: parseAmount('1') },
      });
      await user.api.post(`/v1/invoices/${issued.id}/void`).expect(409);
    });
  });

  describe('listing, PDF and dashboard', () => {
    it('filters by status and isolates users', async () => {
      const user = await signIn(ctx.app);
      const other = await signIn(ctx.app);
      await user.api.post('/v1/invoices', draft()).expect(201);
      const issued = await issueInvoice(user);
      const open = await user.api.get('/v1/invoices?status=OPEN').expect(200);
      expect(open.body.map((i: { id: string }) => i.id)).toEqual([issued.id]);
      expect((await user.api.get('/v1/invoices').expect(200)).body).toHaveLength(2);
      await user.api.get('/v1/invoices?status=BOGUS').expect(400);
      await other.api.get(`/v1/invoices/${issued.id}`).expect(404);
      await other.api.post(`/v1/invoices/${issued.id}/issue`).expect(404);
    });

    it('downloads a PDF', async () => {
      const user = await signIn(ctx.app);
      const issued = await issueInvoice(user);
      const res = await user.api.get(`/v1/invoices/${issued.id}/pdf`).buffer(true).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toContain('INV-0001.pdf');
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('summarises outstanding amounts', async () => {
      const user = await signIn(ctx.app);
      await issueInvoice(user);
      await issueInvoice(user);
      await user.api.post('/v1/invoices', draft()).expect(201);
      const res = await user.api.get('/v1/dashboard').expect(200);
      expect(res.body).toEqual({
        counts: { DRAFT: 1, OPEN: 2 },
        outstanding: [{ asset: 'XLM', amount: '200', invoices: 2 }],
        overdue: 0,
        unmatchedPayments: 0,
      });
    });
  });
});
