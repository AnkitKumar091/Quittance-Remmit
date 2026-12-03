'use client';

import { formatReference } from '@quittance/shared';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Field, Input, Money, StatusBadge } from '@/components/ui';
import type { PublicInvoice } from '@/lib/types';
import { type Verification, verifyInvoice } from '@/lib/verify';

type Rail = 'classic' | 'contract';

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/v1/public/invoices/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok)
    throw new Error(
      typeof data.message === 'string' ? data.message : `Request failed (${res.status})`,
    );
  return data as T;
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-2 py-1.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <button
        type="button"
        className="max-w-[70%] truncate font-mono text-xs hover:text-indigo-600"
        title={`Copy ${label.toLowerCase()}`}
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : value}
      </button>
    </div>
  );
}

export function PayView({ initial }: { initial: PublicInvoice }) {
  const [invoice, setInvoice] = useState(initial);
  const [qr, setQr] = useState<string | null>(null);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [rail, setRail] = useState<Rail>(initial.contract ? 'contract' : 'classic');
  const [amount, setAmount] = useState(initial.remaining);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    tone: 'error' | 'success' | 'info';
    text: string;
  } | null>(null);
  const payable =
    (invoice.status === 'OPEN' || invoice.status === 'PARTIALLY_PAID') && invoice.payUri !== null;

  const refresh = useCallback(async (): Promise<PublicInvoice | null> => {
    const res = await fetch(`/api/v1/public/invoices/${initial.reference}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const next = (await res.json()) as PublicInvoice;
    setInvoice(next);
    return next;
  }, [initial.reference]);

  useEffect(() => {
    if (!invoice.payUri) return;
    QRCode.toDataURL(invoice.payUri, { margin: 1, width: 220 }).then(setQr, () => setQr(null));
  }, [invoice.payUri]);

  useEffect(() => {
    void verifyInvoice(initial).then(setVerification);
  }, [initial]);

  // Payments made from another wallet or an exchange show up without a page reload.
  useEffect(() => {
    if (!payable) return;
    const timer = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(timer);
  }, [payable, refresh]);

  async function pay() {
    setBusy(true);
    setMessage(null);
    try {
      const { connectWallet, signWithWallet } = await import('@/lib/wallet');
      const payer = await connectWallet();
      const prepared = await post<{
        transaction: string;
        networkPassphrase: string;
        amount: string;
      }>(`${invoice.reference}/payment-tx`, { payer, rail, amount });
      setMessage({
        tone: 'info',
        text: `Confirm the payment of ${prepared.amount} ${invoice.asset.code} in Freighter…`,
      });
      const signed = await signWithWallet(prepared.transaction, payer, prepared.networkPassphrase);
      setMessage({ tone: 'info', text: 'Submitting to Stellar…' });
      const { hash } = await post<{ hash: string }>(`${invoice.reference}/submit`, {
        rail,
        transaction: signed,
      });
      const next = await refresh();
      if (next) setAmount(next.remaining);
      setMessage({ tone: 'success', text: `Payment sent. Transaction ${hash.slice(0, 12)}…` });
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Payment failed',
      });
    } finally {
      setBusy(false);
    }
  }

  const verificationTone = {
    verified: 'text-emerald-700 dark:text-emerald-400',
    'hash-only': 'text-slate-600 dark:text-slate-400',
    mismatch: 'text-rose-700 dark:text-rose-400',
    error: 'text-amber-700 dark:text-amber-400',
  } as const;

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">
            Invoice from {invoice.fromName ?? 'a Quittance user'}
          </p>
          <h1 className="text-2xl font-semibold">{invoice.number}</h1>
          <div className="mt-1">
            <StatusBadge status={invoice.status} overdue={invoice.overdue} />
          </div>
        </div>
        <a
          href={`/api/v1/public/invoices/${invoice.reference}/pdf`}
          className="rounded-md border border-slate-300 px-3.5 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Download PDF
        </a>
      </div>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Card>
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-slate-500">Bill to</p>
              <p className="font-medium">{invoice.billTo?.name ?? '-'}</p>
              {invoice.billTo?.company && <p>{invoice.billTo.company}</p>}
              {invoice.billTo?.address && (
                <p className="whitespace-pre-wrap text-slate-500">{invoice.billTo.address}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1">
              <span className="text-slate-500">Issued</span>
              <span>{invoice.issueDate}</span>
              <span className="text-slate-500">Due</span>
              <span>{invoice.dueDate}</span>
            </div>
          </div>
          <ul className="mt-6 divide-y divide-slate-100 text-sm dark:divide-slate-800">
            {invoice.items.map((item) => (
              <li key={item.position} className="flex justify-between gap-4 py-2">
                <span>
                  {item.description} <span className="text-slate-500">× {item.quantity}</span>
                </span>
                <span className="font-mono tabular-nums">{item.amount}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1 text-sm">
            {invoice.discount !== '0' && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Discount</dt>
                <dd className="font-mono">-{invoice.discount}</dd>
              </div>
            )}
            {invoice.taxBps > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Tax ({invoice.taxBps / 100}%)</dt>
                <dd className="font-mono">{invoice.taxAmount}</dd>
              </div>
            )}
            <div className="flex justify-between font-semibold">
              <dt>Total</dt>
              <dd>
                <Money amount={invoice.total} asset={invoice.asset.code} />
              </dd>
            </div>
            {invoice.amountPaid !== '0' && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Paid</dt>
                <dd className="font-mono">{invoice.amountPaid}</dd>
              </div>
            )}
            <div className="flex justify-between text-base font-semibold">
              <dt>Balance due</dt>
              <dd>
                <Money amount={invoice.remaining} asset={invoice.asset.code} />
              </dd>
            </div>
            {invoice.fiat && (
              <p className="text-right text-xs text-slate-500">
                ≈ {invoice.fiat.remaining} {invoice.fiat.currency} (rate at issue, display only)
              </p>
            )}
          </dl>
          {invoice.notes && (
            <p className="mt-6 whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-400">
              {invoice.notes}
            </p>
          )}
          {verification && (
            <p className={`mt-6 text-xs ${verificationTone[verification.state]}`}>
              {verification.detail}
            </p>
          )}
        </Card>

        <div className="space-y-6">
          {payable ? (
            <Card className="space-y-4">
              <h2 className="font-semibold">Pay with Stellar</h2>
              {message && <Alert tone={message.tone}>{message.text}</Alert>}
              {invoice.contract && (
                <fieldset className="flex gap-4 text-sm">
                  <legend className="sr-only">Payment method</legend>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      checked={rail === 'contract'}
                      onChange={() => setRail('contract')}
                    />{' '}
                    Smart contract
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      checked={rail === 'classic'}
                      onChange={() => setRail('classic')}
                    />{' '}
                    Payment with memo
                  </label>
                </fieldset>
              )}
              <Field label={`Amount (${invoice.asset.code})`} hint="Pay in full or in instalments.">
                <Input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              <Button onClick={pay} busy={busy} className="w-full">
                Pay with Freighter
              </Button>
              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="mb-2 text-sm font-medium">Or pay from any wallet or exchange</p>
                {qr && invoice.payUri && (
                  <a href={invoice.payUri ?? undefined} title="Open in a SEP-7 compatible wallet">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qr}
                      alt="QR code with the payment request"
                      width={180}
                      height={180}
                      className="mx-auto rounded bg-white p-2"
                    />
                  </a>
                )}
                <CopyRow label="Destination" value={invoice.payeeAccount} />
                <CopyRow label="Amount" value={`${invoice.remaining}`} />
                <CopyRow
                  label="Asset"
                  value={
                    invoice.asset.issuer
                      ? `${invoice.asset.code} (${invoice.asset.issuer.slice(0, 6)}…)`
                      : 'XLM'
                  }
                />
                <CopyRow label="Memo (text)" value={invoice.reference ?? ''} />
                <p className="mt-2 text-xs text-slate-500">
                  Always include the memo{' '}
                  <span className="font-mono">
                    {invoice.reference ? formatReference(invoice.reference) : ''}
                  </span>
                  . Stellar test network only.
                </p>
              </div>
            </Card>
          ) : (
            <Card>
              <h2 className="font-semibold">
                {invoice.status === 'VOID' ? 'This invoice was voided' : 'This invoice is paid'}
              </h2>
              <p className="mt-2 text-sm text-slate-500">
                {invoice.status === 'VOID'
                  ? 'Do not send a payment. Contact the sender if you have questions.'
                  : 'Thank you! No further payment is needed.'}
              </p>
            </Card>
          )}
          {invoice.payments.length > 0 && (
            <Card>
              <h2 className="font-semibold">Payments received</h2>
              <ul className="mt-2 space-y-2 text-sm">
                {invoice.payments.map((payment) => (
                  <li key={payment.txHash} className="flex justify-between">
                    <span>{new Date(payment.closedAt).toLocaleDateString()}</span>
                    <a
                      className="font-mono text-indigo-600 hover:underline"
                      href={`https://stellar.expert/explorer/testnet/tx/${payment.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {payment.amount} {invoice.asset.code}
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      <p className="mt-10 text-center text-xs text-slate-500">
        Powered by Quittance · Stellar testnet
      </p>
    </main>
  );
}
