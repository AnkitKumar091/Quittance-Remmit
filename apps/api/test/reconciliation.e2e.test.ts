import { Keypair } from '@stellar/stellar-sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HorizonIngesterService } from '../src/ingest/horizon-ingester.service';
import { ReconciliationService } from '../src/payments/reconciliation.service';
import { IngestCursorService } from '../src/stellar/ingest-cursor.service';
import {
  type SignedInUser,
  type TestContext,
  createTestApp,
  hasDatabase,
  issueInvoice,
  resetDatabase,
  signIn,
} from './helpers';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Changes one body symbol of a reference, producing a checksum failure. */
function typo(reference: string): string {
  const position = 4;
  const current = ALPHABET.indexOf(reference[position] ?? '0');
  return (
    reference.slice(0, position) + ALPHABET[(current + 1) % 32] + reference.slice(position + 1)
  );
}

describe.runIf(hasDatabase)('reconciliation (e2e)', () => {
  let ctx: TestContext;
  let ingester: HorizonIngesterService;
  let user: SignedInUser;

  const memo = (text: string) => ({ transaction: { memo_type: 'text', memo: text } });
  const ingest = () => ingester.ingestAccount(user.account);
  const getInvoice = async (id: string) =>
    (await user.api.get(`/v1/invoices/${id}`).expect(200)).body;
  const unmatched = async () =>
    (await user.api.get('/v1/payments?status=UNMATCHED').expect(200)).body;

  beforeAll(async () => {
    ctx = await createTestApp();
    ingester = ctx.app.get(HorizonIngesterService);
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    user = await signIn(ctx.app);
    // The account had one payment before sign-up; it must never be imported.
    ctx.horizon.add(user.account, { amount: '1' });
    await ctx.prisma.ingestCursor.deleteMany();
    await ctx.app.get(IngestCursorService).ensureHorizonCursor(user.account);
  });
  afterAll(async () => {
    await ctx?.app.close();
  });

  it('matches an exact payment by memo and marks the invoice paid', async () => {
    const invoice = await issueInvoice(user); // 100 XLM
    ctx.horizon.add(user.account, { amount: '100.0000000', ...memo(invoice.reference) });

    expect(await ingest()).toBe(1);

    const paid = await getInvoice(invoice.id);
    expect(paid).toMatchObject({ status: 'PAID', amountPaid: '100', remaining: '0' });
    expect(paid.paidAt).not.toBeNull();
    const payments = await user.api.get(`/v1/invoices/${invoice.id}/payments`).expect(200);
    expect(payments.body).toHaveLength(1);
    expect(payments.body[0]).toMatchObject({
      matchStatus: 'MATCHED',
      matchReason: 'REFERENCE',
      amount: '100',
    });
    expect(await unmatched()).toEqual([]);
  });

  it('accepts instalments, then flags overpayment', async () => {
    const invoice = await issueInvoice(user);
    ctx.horizon.add(user.account, { amount: '30', ...memo(invoice.reference) });
    await ingest();
    expect(await getInvoice(invoice.id)).toMatchObject({
      status: 'PARTIALLY_PAID',
      amountPaid: '30',
      remaining: '70',
    });

    // Memo typed in lower case with separators still matches.
    const messy =
      `${invoice.reference.slice(0, 4)}-${invoice.reference.slice(4, 8)}-${invoice.reference.slice(8)}`.toLowerCase();
    ctx.horizon.add(user.account, { amount: '70', ...memo(messy) });
    await ingest();
    expect((await getInvoice(invoice.id)).status).toBe('PAID');

    ctx.horizon.add(user.account, { amount: '5', ...memo(invoice.reference) });
    await ingest();
    expect(await getInvoice(invoice.id)).toMatchObject({
      status: 'OVERPAID',
      amountPaid: '105',
      remaining: '0',
    });
  });

  it('is idempotent and resumes from the saved cursor', async () => {
    const invoice = await issueInvoice(user);
    ctx.horizon.add(user.account, { amount: '40', ...memo(invoice.reference) });
    expect(await ingest()).toBe(1);
    expect(await ingest()).toBe(0);
    const cursor = await ctx.prisma.ingestCursor.findUniqueOrThrow({
      where: { id: `horizon:${user.account}` },
    });

    // Simulate a crash after recording but before the cursor was saved.
    await ctx.prisma.ingestCursor.update({ where: { id: cursor.id }, data: { cursor: '0' } });
    await ingest();
    expect((await getInvoice(invoice.id)).amountPaid).toBe('40');
    expect(await ctx.prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1);
  });

  it('never imports payments from before sign-up', async () => {
    await ingest();
    expect(await ctx.prisma.payment.count()).toBe(0);
  });

  it('ignores outgoing, failed and non-payment operations', async () => {
    const invoice = await issueInvoice(user);
    const other = Keypair.random().publicKey();
    ctx.horizon.add(user.account, {
      amount: '100',
      from: user.account,
      to: other,
      ...memo(invoice.reference),
    });
    ctx.horizon.add(user.account, {
      amount: '100',
      transaction_successful: false,
      ...memo(invoice.reference),
    });
    ctx.horizon.add(user.account, { amount: '100', type: 'create_account' });
    ctx.horizon.add(user.account, { amount: '100', type: 'invoke_host_function' });
    await ingest();
    expect(await ctx.prisma.payment.count()).toBe(0);
    expect((await getInvoice(invoice.id)).status).toBe('OPEN');
  });

  it('puts payments without a memo in the unmatched inbox', async () => {
    await issueInvoice(user);
    ctx.horizon.add(user.account, { amount: '100' });
    await ingest();
    const inbox = await unmatched();
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ matchReason: 'NO_REFERENCE', suggestedInvoice: null });
  });

  it('suggests the intended invoice for a mistyped reference', async () => {
    const invoice = await issueInvoice(user);
    ctx.horizon.add(user.account, { amount: '100', ...memo(typo(invoice.reference)) });
    await ingest();
    const [payment] = await unmatched();
    expect(payment).toMatchObject({
      matchReason: 'UNKNOWN_REFERENCE',
      suggestedInvoice: { id: invoice.id, reference: invoice.reference },
    });
    expect((await getInvoice(invoice.id)).status).toBe('OPEN');
  });

  it('suggests an invoice when the payer used the human invoice number', async () => {
    const invoice = await issueInvoice(user);
    ctx.horizon.add(user.account, { amount: '100', ...memo('inv 1') });
    await ingest();
    expect((await unmatched())[0].suggestedInvoice?.id).toBe(invoice.id);
  });

  it('flags the wrong asset instead of counting it', async () => {
    const invoice = await issueInvoice(user, { assetCode: 'USDC' });
    ctx.horizon.add(user.account, {
      amount: '100',
      asset_type: 'native',
      ...memo(invoice.reference),
    });
    await ingest();
    const [payment] = await unmatched();
    expect(payment).toMatchObject({
      matchReason: 'WRONG_ASSET',
      suggestedInvoice: { id: invoice.id },
    });
    expect((await getInvoice(invoice.id)).amountPaid).toBe('0');
  });

  it('flags payments to void invoices', async () => {
    const invoice = await issueInvoice(user);
    await user.api.post(`/v1/invoices/${invoice.id}/void`).expect(200);
    ctx.horizon.add(user.account, { amount: '100', ...memo(invoice.reference) });
    await ingest();
    expect((await unmatched())[0].matchReason).toBe('INVOICE_VOID');
  });

  it("does not match a reference paid to someone else's account", async () => {
    const invoice = await issueInvoice(user);
    const stranger = await signIn(ctx.app);
    ctx.horizon.add(stranger.account, { amount: '100', ...memo(invoice.reference) });
    await ingester.ingestAccount(stranger.account);
    expect((await getInvoice(invoice.id)).status).toBe('OPEN');
    const strangerInbox = (await stranger.api.get('/v1/payments?status=UNMATCHED')).body;
    expect(strangerInbox[0].matchReason).toBe('UNKNOWN_REFERENCE');
  });

  describe('inbox actions', () => {
    it('assigns an unmatched payment to an invoice', async () => {
      const invoice = await issueInvoice(user);
      ctx.horizon.add(user.account, { amount: '100' });
      await ingest();
      const [payment] = await unmatched();
      const res = await user.api
        .post(`/v1/payments/${payment.id}/assign`, { invoiceId: invoice.id })
        .expect(200);
      expect(res.body).toMatchObject({
        matchStatus: 'MANUAL',
        matchReason: 'ASSIGNED_BY_USER',
        invoice: { id: invoice.id },
      });
      expect((await getInvoice(invoice.id)).status).toBe('PAID');
      await user.api
        .post(`/v1/payments/${payment.id}/assign`, { invoiceId: invoice.id })
        .expect(409);
      const events = (await user.api.get(`/v1/invoices/${invoice.id}/events`)).body.map(
        (e: { type: string }) => e.type,
      );
      expect(events).toContain('PAYMENT_ASSIGNED');
    });

    it('rejects assigning across assets or users', async () => {
      const usdc = await issueInvoice(user, { assetCode: 'USDC' });
      ctx.horizon.add(user.account, { amount: '100' });
      await ingest();
      const [payment] = await unmatched();
      await user.api.post(`/v1/payments/${payment.id}/assign`, { invoiceId: usdc.id }).expect(400);

      const other = await signIn(ctx.app);
      const theirs = await issueInvoice(other);
      await user.api
        .post(`/v1/payments/${payment.id}/assign`, { invoiceId: theirs.id })
        .expect(404);
      await other.api
        .post(`/v1/payments/${payment.id}/assign`, { invoiceId: theirs.id })
        .expect(404);
      await other.api.post(`/v1/payments/${payment.id}/dismiss`).expect(404);
    });

    it('dismisses an unmatched payment', async () => {
      ctx.horizon.add(user.account, { amount: '3' });
      await ingest();
      const [payment] = await unmatched();
      const res = await user.api.post(`/v1/payments/${payment.id}/dismiss`).expect(200);
      expect(res.body.matchStatus).toBe('DISMISSED');
      expect(await unmatched()).toEqual([]);
      await user.api.post(`/v1/payments/${payment.id}/dismiss`).expect(409);
    });
  });

  describe('contract payments', () => {
    it('matches invoice_paid events by issuer and content hash', async () => {
      const invoice = await issueInvoice(user);
      const stored = await ctx.prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      const reconciliation = ctx.app.get(ReconciliationService);
      const event = {
        uniqueKey: 'event:0001',
        txHash: 'c'.repeat(64),
        payer: Keypair.random().publicKey(),
        issuer: user.account,
        contentHashHex: Buffer.from(stored.contentHash!).toString('hex'),
        amount: 600_000_000n,
        ledger: 5,
        closedAt: new Date(),
      };
      expect(await reconciliation.recordContract(event)).toBe('matched');
      expect(await reconciliation.recordContract(event)).toBe('duplicate');
      expect(await getInvoice(invoice.id)).toMatchObject({
        status: 'PARTIALLY_PAID',
        amountPaid: '60',
      });

      expect(
        await reconciliation.recordContract({
          ...event,
          uniqueKey: 'event:0002',
          issuer: Keypair.random().publicKey(),
        }),
      ).toBe('ignored');
      expect(
        await reconciliation.recordContract({
          ...event,
          uniqueKey: 'event:0003',
          contentHashHex: 'ab'.repeat(32),
        }),
      ).toBe('unmatched');
    });
  });
});
