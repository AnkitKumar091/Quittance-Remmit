import { Account, Asset, Keypair, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET_PASSPHRASE } from '@quittance/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type TestContext,
  createTestApp,
  hasDatabase,
  issueInvoice,
  resetDatabase,
  signIn,
} from './helpers';

/** Builds a signed payment locally (no network) to exercise the submit validation. */
function payment(options: {
  destination: string;
  memo: string;
  asset?: Asset;
  amount?: string;
}): string {
  const payer = Keypair.random();
  const tx = new TransactionBuilder(new Account(payer.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: options.destination,
        asset: options.asset ?? Asset.native(),
        amount: options.amount ?? '1',
      }),
    )
    .addMemo(Memo.text(options.memo))
    .setTimeout(300)
    .build();
  tx.sign(payer);
  return tx.toXDR();
}

describe.runIf(hasDatabase)('public pay endpoints (e2e)', () => {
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

  it('serves an issued invoice by reference without private fields', async () => {
    const user = await signIn(ctx.app);
    const client = await user.api
      .post('/v1/clients', { name: 'Grace', email: 'secret@grace.test' })
      .expect(201);
    const invoice = await issueInvoice(user, { clientId: client.body.id });

    const res = await http()
      .get(`/v1/public/invoices/${invoice.reference.toLowerCase()}`)
      .expect(200);
    expect(res.body).toMatchObject({
      reference: invoice.reference,
      number: 'INV-0001',
      status: 'OPEN',
      issuer: user.account,
      payeeAccount: user.account,
      billTo: { name: 'Grace' },
      remaining: '100',
      contract: null,
      payments: [],
    });
    for (const field of ['id', 'clientId', 'billToEmail', 'createdAt', 'updatedAt']) {
      expect(res.body).not.toHaveProperty(field);
    }
    expect(JSON.stringify(res.body)).not.toContain('secret@grace.test');
    const uri = new URLSearchParams(res.body.payUri.replace('web+stellar:pay?', ''));
    expect(uri.get('destination')).toBe(user.account);
    expect(uri.get('amount')).toBe('100');
    expect(uri.get('memo')).toBe(invoice.reference);
  });

  it('hides drafts and unknown references', async () => {
    const user = await signIn(ctx.app);
    await user.api.post('/v1/invoices', {
      assetCode: 'XLM',
      dueDate: '2099-01-01',
      items: [{ description: 'x', quantity: '1', unitPrice: '1' }],
    });
    await http().get('/v1/public/invoices/QAAAAAAAAA00').expect(404);
    await http().get('/v1/public/invoices/not-a-reference').expect(404);
  });

  it('omits the pay URI once paid or void', async () => {
    const user = await signIn(ctx.app);
    const invoice = await issueInvoice(user);
    await user.api.post(`/v1/invoices/${invoice.id}/void`).expect(200);
    const res = await http().get(`/v1/public/invoices/${invoice.reference}`).expect(200);
    expect(res.body).toMatchObject({ status: 'VOID', payUri: null });
  });

  it('serves the PDF publicly', async () => {
    const user = await signIn(ctx.app);
    const invoice = await issueInvoice(user);
    const res = await http()
      .get(`/v1/public/invoices/${invoice.reference}/pdf`)
      .buffer(true)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
  });

  describe('payment-tx validation', () => {
    it.each([
      ['an invalid payer', { payer: 'GBAD', rail: 'classic' }, 400],
      ['an unknown rail', { payer: Keypair.random().publicKey(), rail: 'card' }, 400],
      [
        'an amount above the balance',
        { payer: Keypair.random().publicKey(), rail: 'classic', amount: '100.0000001' },
        400,
      ],
      ['a zero amount', { payer: Keypair.random().publicKey(), rail: 'classic', amount: '0' }, 400],
    ])('rejects %s', async (_label, body, status) => {
      const user = await signIn(ctx.app);
      const invoice = await issueInvoice(user);
      await http()
        .post(`/v1/public/invoices/${invoice.reference}/payment-tx`)
        .send(body)
        .expect(status);
    });

    it('rejects paying yourself, void invoices and the contract rail when not anchored', async () => {
      const user = await signIn(ctx.app);
      const invoice = await issueInvoice(user);
      await http()
        .post(`/v1/public/invoices/${invoice.reference}/payment-tx`)
        .send({ payer: user.account, rail: 'classic' })
        .expect(400);
      await http()
        .post(`/v1/public/invoices/${invoice.reference}/payment-tx`)
        .send({ payer: Keypair.random().publicKey(), rail: 'contract' })
        .expect(409);
      await user.api.post(`/v1/invoices/${invoice.id}/void`).expect(200);
      await http()
        .post(`/v1/public/invoices/${invoice.reference}/payment-tx`)
        .send({ payer: Keypair.random().publicKey(), rail: 'classic' })
        .expect(409);
    });
  });

  describe('submit validation (nothing reaches the network)', () => {
    it.each([
      ['a different destination', 'destination'],
      ['a different memo', 'memo'],
      ['the wrong asset', 'asset'],
    ] as const)('refuses to relay a transaction with %s', async (_label, variant) => {
      const user = await signIn(ctx.app);
      const invoice = await issueInvoice(user);
      const transaction = payment({
        destination: variant === 'destination' ? Keypair.random().publicKey() : user.account,
        memo: variant === 'memo' ? 'QAAAAAAAAA00' : invoice.reference,
        asset: variant === 'asset' ? new Asset('USDC', Keypair.random().publicKey()) : undefined,
      });
      const res = await http()
        .post(`/v1/public/invoices/${invoice.reference}/submit`)
        .send({ rail: 'classic', transaction })
        .expect(400);
      expect(res.body.message).toMatch(/not a payment for this invoice/);
    });

    it('rejects garbage and contract submissions for unanchored invoices', async () => {
      const user = await signIn(ctx.app);
      const invoice = await issueInvoice(user);
      await http()
        .post(`/v1/public/invoices/${invoice.reference}/submit`)
        .send({ rail: 'classic', transaction: 'not-xdr' })
        .expect(400);
      await http()
        .post(`/v1/public/invoices/${invoice.reference}/submit`)
        .send({
          rail: 'contract',
          transaction: payment({ destination: user.account, memo: invoice.reference }),
        })
        .expect(400);
    });
  });
});
