/**
 * End-to-end check of the main flow against the real Stellar testnet and a running API:
 * fund two accounts, sign in as the freelancer, issue a 5 XLM invoice, pay it in two
 * instalments with the reference memo, and wait for reconciliation.
 *
 *   pnpm --filter @quittance/api dev            # API with INGEST_ENABLED=true
 *   pnpm --filter @quittance/api testnet:e2e    # API_URL defaults to http://localhost:4000
 */
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET_PASSPHRASE } from '@quittance/shared';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

async function http<T>(
  method: string,
  path: string,
  body?: unknown,
  cookie?: string,
): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie, 'x-quittance-csrf': '1' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as T;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)}`);
  return { data, headers: res.headers };
}

async function fund(account: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org?addr=${account}`);
  if (!res.ok) throw new Error(`friendbot failed for ${account}: ${res.status}`);
}

function sign(xdr: string, keypair: Keypair): string {
  const tx = TransactionBuilder.fromXDR(xdr, TESTNET_PASSPHRASE);
  tx.sign(keypair);
  return tx.toXDR();
}

async function waitForStatus(
  reference: string,
  expected: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await http<{ status: string; amountPaid: string }>(
      'GET',
      `/v1/public/invoices/${reference}`,
    );
    if (data.status === expected) {
      console.log(`  ✓ invoice is ${expected} (paid ${data.amountPaid} XLM)`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(`invoice did not reach ${expected} within ${timeoutMs / 1000}s`);
}

async function main(): Promise<void> {
  const freelancer = Keypair.random();
  const payer = Keypair.random();
  console.log(`API ${API}`);
  console.log('1. Funding two testnet accounts with Friendbot…');
  await Promise.all([fund(freelancer.publicKey()), fund(payer.publicKey())]);

  console.log('2. Signing in as the freelancer (SEP-10)…');
  const challenge = await http<{ transaction: string }>('POST', '/v1/auth/challenge', {
    account: freelancer.publicKey(),
  });
  const token = await http('POST', '/v1/auth/token', {
    transaction: sign(challenge.data.transaction, freelancer),
  });
  const cookie = (token.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

  console.log('3. Creating and issuing a 5 XLM invoice…');
  const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const draft = await http<{ id: string }>(
    'POST',
    '/v1/invoices',
    {
      assetCode: 'XLM',
      dueDate: due,
      items: [{ description: 'Testnet e2e', quantity: '1', unitPrice: '5' }],
    },
    cookie,
  );
  const issued = await http<{ reference: string; number: string }>(
    'POST',
    `/v1/invoices/${draft.data.id}/issue`,
    {},
    cookie,
  );
  const { reference } = issued.data;
  console.log(`  ${issued.data.number} reference ${reference}`);

  for (const [step, amount, expected] of [
    ['4', '2', 'PARTIALLY_PAID'],
    ['5', '3', 'PAID'],
  ] as const) {
    console.log(`${step}. Paying ${amount} XLM from the payer account…`);
    const tx = await http<{ transaction: string }>(
      'POST',
      `/v1/public/invoices/${reference}/payment-tx`,
      {
        payer: payer.publicKey(),
        rail: 'classic',
        amount,
      },
    );
    const submitted = await http<{ hash: string }>(
      'POST',
      `/v1/public/invoices/${reference}/submit`,
      {
        rail: 'classic',
        transaction: sign(tx.data.transaction, payer),
      },
    );
    console.log(`  tx ${submitted.data.hash}`);
    await waitForStatus(reference, expected);
  }
  console.log('\nTestnet flow passed.');
}

main().catch((error: unknown) => {
  console.error(`\nTestnet flow FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
