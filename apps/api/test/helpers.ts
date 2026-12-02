import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET_PASSPHRASE } from '@quittance/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { CSRF_HEADER } from '../src/auth/session.guard';
import { ENV, type Env } from '../src/config/env';
import { FX_FETCH } from '../src/fx/fx.service';
import { EVENT_SOURCE, type EventSource } from '../src/ingest/soroban-ingester.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { MAILER, type MailMessage, type Mailer } from '../src/reminders/mailer.service';
import { HORIZON_FETCH, type HorizonPaymentRecord } from '../src/stellar/horizon.client';

export const hasDatabase = Boolean(process.env.DATABASE_URL);

/** In-memory Horizon: payments per account, served like /accounts/:id/payments. */
export class FakeHorizon {
  private readonly records = new Map<string, HorizonPaymentRecord[]>();
  private seq = 1000;

  add(
    account: string,
    record: Partial<HorizonPaymentRecord> & { amount: string },
  ): HorizonPaymentRecord {
    this.seq += 1;
    const full: HorizonPaymentRecord = {
      id: String(this.seq),
      paging_token: String(this.seq),
      type: 'payment',
      transaction_successful: true,
      transaction_hash: `tx${this.seq}`.padEnd(64, '0'),
      created_at: new Date().toISOString(),
      from: Keypair.random().publicKey(),
      to: account,
      asset_type: 'native',
      ...record,
      transaction: { memo_type: 'none', ledger: this.seq, ...record.transaction },
    };
    const list = this.records.get(account) ?? [];
    list.push(full);
    this.records.set(account, list);
    return full;
  }

  readonly fetch: typeof fetch = async (input) => {
    const url = new URL(String(input));
    const match = /\/accounts\/([^/]+)\/payments$/.exec(url.pathname);
    if (!match) return new Response('not found', { status: 404 });
    const account = decodeURIComponent(match[1] ?? '');
    const list = this.records.get(account);
    if (!list) return new Response('{}', { status: 404 });
    const order = url.searchParams.get('order') ?? 'asc';
    const limit = Number(url.searchParams.get('limit') ?? '10');
    const cursor = BigInt(url.searchParams.get('cursor') ?? '0');
    const page =
      order === 'desc'
        ? [...list].reverse().slice(0, limit)
        : list.filter((r) => BigInt(r.paging_token) > cursor).slice(0, limit);
    return Response.json({ _embedded: { records: page } });
  };
}

export class FakeMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  failNext = 0;
  async send(message: MailMessage): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error('smtp unavailable');
    }
    this.sent.push(message);
  }
}

export class FakeEvents implements EventSource {
  events: Awaited<ReturnType<EventSource['getEvents']>>['events'] = [];
  async getLatestLedger() {
    return { sequence: 100 };
  }
  async getEvents() {
    const events = this.events;
    this.events = [];
    return { events, cursor: `cursor-${Date.now()}` };
  }
}

/** Rate provider stub: 1 XLM = 0.5 USD, 1 USDC = 1 USD, or failure when `rates` is null. */
export function fakeFxFetch(
  rates: Record<string, number> | null = { stellar: 0.5, 'usd-coin': 1 },
): typeof fetch {
  return async (input) => {
    if (!rates) return new Response('down', { status: 503 });
    const url = new URL(String(input));
    const id = url.searchParams.get('ids') ?? '';
    const quote = url.searchParams.get('vs_currencies') ?? 'usd';
    const rate = rates[id];
    return Response.json(rate === undefined ? {} : { [id]: { [quote]: rate } });
  };
}

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  env: Env;
  horizon: FakeHorizon;
  mailer: FakeMailer;
  events: FakeEvents;
}

export async function createTestApp(
  options: { fxFetch?: typeof fetch; envOverrides?: Partial<Record<keyof Env, string>> } = {},
): Promise<TestContext> {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(options.envOverrides ?? {})) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  const horizon = new FakeHorizon();
  const mailer = new FakeMailer();
  const events = new FakeEvents();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(HORIZON_FETCH)
    .useValue(horizon.fetch)
    .overrideProvider(FX_FETCH)
    .useValue(options.fxFetch ?? fakeFxFetch())
    .overrideProvider(MAILER)
    .useValue(mailer)
    .overrideProvider(EVENT_SOURCE)
    .useValue(events)
    .compile();
  const app = moduleRef.createNestApplication();
  const env = app.get<Env>(ENV);
  configureApp(app, env);
  await app.init();
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return { app, prisma: app.get(PrismaService), env, horizon, mailer, events };
}

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "InvoiceEvent", "Reminder", "Payment", "LineItem", "Invoice", "Client", "AuthNonce", "IngestCursor", "FxRate", "User" CASCADE',
  );
}

export interface SignedInUser {
  keypair: Keypair;
  account: string;
  userId: string;
  cookie: string;
  /** supertest agent pre-loaded with the session cookie and CSRF header. */
  api: {
    get: (path: string) => request.Test;
    post: (path: string, body?: object) => request.Test;
    patch: (path: string, body?: object) => request.Test;
    delete: (path: string) => request.Test;
  };
}

export function signChallenge(xdr: string, keypair: Keypair): string {
  const tx = TransactionBuilder.fromXDR(xdr, TESTNET_PASSPHRASE);
  tx.sign(keypair);
  return tx.toXDR();
}

export async function signIn(
  app: INestApplication,
  keypair = Keypair.random(),
): Promise<SignedInUser> {
  const server = app.getHttpServer();
  const challenge = await request(server)
    .post('/v1/auth/challenge')
    .send({ account: keypair.publicKey() })
    .expect(200);
  const res = await request(server)
    .post('/v1/auth/token')
    .send({ transaction: signChallenge(challenge.body.transaction, keypair) })
    .expect(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  const cookie = (setCookie[0] ?? '').split(';')[0] ?? '';
  const withAuth = (test: request.Test) => test.set('cookie', cookie).set(CSRF_HEADER, '1');
  return {
    keypair,
    account: keypair.publicKey(),
    userId: res.body.userId,
    cookie,
    api: {
      get: (path) => withAuth(request(server).get(path)),
      post: (path, body) => withAuth(request(server).post(path)).send(body ?? {}),
      patch: (path, body) => withAuth(request(server).patch(path)).send(body ?? {}),
      delete: (path) => withAuth(request(server).delete(path)),
    },
  };
}

export function dateFromToday(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Creates and issues an invoice; returns the issued invoice DTO. */
export async function issueInvoice(
  user: SignedInUser,
  draft: Partial<{
    assetCode: string;
    items: object[];
    clientId: string | null;
    taxBps: number;
    dueDate: string;
  }> = {},
): Promise<{
  id: string;
  reference: string;
  number: string;
  total: string;
  [key: string]: unknown;
}> {
  const created = await user.api
    .post('/v1/invoices', {
      assetCode: 'XLM',
      dueDate: dateFromToday(14),
      items: [{ description: 'Design work', quantity: '10', unitPrice: '10' }],
      ...draft,
    })
    .expect(201);
  const issued = await user.api.post(`/v1/invoices/${created.body.id}/issue`).expect(200);
  return issued.body;
}
