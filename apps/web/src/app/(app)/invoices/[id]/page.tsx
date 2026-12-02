'use client';

import { formatReference } from '@quittance/shared';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useProfile } from '@/components/profile-context';
import {
  Alert,
  Button,
  Card,
  LinkButton,
  Loading,
  Money,
  PageHeader,
  StatusBadge,
} from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { Invoice, InvoiceEvent, Payment } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { connectWallet, signWithWallet } from '@/lib/wallet';

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { profile } = useProfile();
  const invoice = useApi<Invoice>(`/invoices/${id}`);
  const payments = useApi<Payment[]>(`/invoices/${id}/payments`);
  const events = useApi<InvoiceEvent[]>(`/invoices/${id}/events`);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  if (invoice.error) return <Alert>{invoice.error}</Alert>;
  if (!invoice.data) return <Loading />;
  const inv = invoice.data;
  const payUrl =
    inv.reference && typeof window !== 'undefined'
      ? `${window.location.origin}/pay/${inv.reference}`
      : null;

  async function run(label: string, action: () => Promise<void>, success?: string) {
    setBusy(label);
    setMessage(null);
    try {
      await action();
      if (success) setMessage({ tone: 'success', text: success });
      await Promise.all([invoice.reload(), payments.reload(), events.reload()]);
    } catch (err) {
      setMessage({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  const issue = () =>
    run(
      'issue',
      async () => void (await api.post(`/invoices/${id}/issue`)),
      'Issued. Share the pay link with your client.',
    );
  const voidInvoice = () => {
    if (!window.confirm('Void this invoice? The pay link will stop accepting payments.')) return;
    void run('void', async () => void (await api.post(`/invoices/${id}/void`)), 'Invoice voided.');
  };
  const remove = () => {
    if (!window.confirm('Delete this draft permanently?')) return;
    void run('delete', async () => {
      await api.delete(`/invoices/${id}`);
      router.replace('/invoices');
    });
  };
  const copyLink = () =>
    run(
      'copy',
      async () => {
        if (payUrl) await navigator.clipboard.writeText(payUrl);
      },
      'Pay link copied.',
    );
  const anchor = () =>
    run(
      'anchor',
      async () => {
        const account = await connectWallet();
        if (account !== profile.account)
          throw new Error(`Switch Freighter to ${profile.account} to anchor your invoices.`);
        const prepared = await api.post<{ transaction: string; networkPassphrase: string }>(
          `/invoices/${id}/anchor/prepare`,
        );
        const signed = await signWithWallet(
          prepared.transaction,
          account,
          prepared.networkPassphrase,
        );
        await api.post(`/invoices/${id}/anchor/confirm`, { transaction: signed });
      },
      'Anchored on Stellar. Your client can now pay through the contract and verify the invoice.',
    );

  const payable = inv.status === 'OPEN' || inv.status === 'PARTIALLY_PAID';

  return (
    <>
      <PageHeader
        title={inv.number ?? 'Draft invoice'}
        subtitle={<StatusBadge status={inv.status} overdue={inv.overdue} />}
        actions={
          <>
            {inv.status === 'DRAFT' && (
              <>
                <LinkButton href={`/invoices/${id}/edit`} variant="secondary">
                  Edit
                </LinkButton>
                <Button variant="danger" onClick={remove} busy={busy === 'delete'}>
                  Delete
                </Button>
                <Button onClick={issue} busy={busy === 'issue'}>
                  Issue invoice
                </Button>
              </>
            )}
            {inv.status !== 'DRAFT' && (
              <a
                href={`/api/v1/invoices/${id}/pdf`}
                className="inline-flex items-center rounded-md border border-slate-300 px-3.5 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Download PDF
              </a>
            )}
            {payable && (
              <>
                <Button variant="secondary" onClick={copyLink} busy={busy === 'copy'}>
                  Copy pay link
                </Button>
                {!inv.anchored && inv.amountPaid === '0' && (
                  <Button variant="secondary" onClick={anchor} busy={busy === 'anchor'}>
                    Anchor on-chain
                  </Button>
                )}
                {inv.amountPaid === '0' && !inv.anchored && (
                  <Button variant="danger" onClick={voidInvoice} busy={busy === 'void'}>
                    Void
                  </Button>
                )}
              </>
            )}
          </>
        }
      />
      {message && (
        <div className="mb-4">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-slate-500">Bill to</p>
              <p className="font-medium">{inv.billTo?.name ?? 'No client'}</p>
              {inv.billTo?.company && <p>{inv.billTo.company}</p>}
              {inv.billToEmail && <p className="text-slate-500">{inv.billToEmail}</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <p className="text-slate-500">Issued</p>
              <p>{inv.issueDate ?? '-'}</p>
              <p className="text-slate-500">Due</p>
              <p>{inv.dueDate}</p>
              <p className="text-slate-500">Reference</p>
              <p className="font-mono">{inv.reference ? formatReference(inv.reference) : '-'}</p>
            </div>
          </div>
          <table className="mt-6 w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase text-slate-500 dark:border-slate-800">
              <tr>
                <th className="py-2 font-medium">Description</th>
                <th className="py-2 text-right font-medium">Qty</th>
                <th className="py-2 text-right font-medium">Unit</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {inv.items.map((item) => (
                <tr key={item.position} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2">{item.description}</td>
                  <td className="py-2 text-right tabular-nums">{item.quantity}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{item.unitPrice}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{item.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto mt-4 max-w-xs space-y-1 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Subtotal</dt>
              <dd className="font-mono">{inv.subtotal}</dd>
            </div>
            {inv.discount !== '0' && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Discount</dt>
                <dd className="font-mono">-{inv.discount}</dd>
              </div>
            )}
            {inv.taxBps > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Tax ({inv.taxBps / 100}%)</dt>
                <dd className="font-mono">{inv.taxAmount}</dd>
              </div>
            )}
            <div className="flex justify-between font-semibold">
              <dt>Total</dt>
              <dd>
                <Money amount={inv.total} asset={inv.asset.code} />
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Paid</dt>
              <dd className="font-mono">{inv.amountPaid}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>Balance</dt>
              <dd>
                <Money amount={inv.remaining} asset={inv.asset.code} />
              </dd>
            </div>
            {inv.fiat && (
              <p className="pt-1 text-xs text-slate-500">
                ≈ {inv.fiat.total} {inv.fiat.currency} at issue ({inv.fiat.rate})
              </p>
            )}
          </dl>
          {inv.notes && (
            <p className="mt-6 whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-400">
              {inv.notes}
            </p>
          )}
        </Card>

        <div className="space-y-6">
          <Card>
            <h2 className="font-medium">Payments</h2>
            {payments.data && payments.data.length > 0 ? (
              <ul className="mt-3 space-y-3 text-sm">
                {payments.data.map((payment) => (
                  <li key={payment.id}>
                    <Money amount={payment.amount} asset={payment.asset.code} />
                    <p className="text-xs text-slate-500">
                      {new Date(payment.closedAt).toLocaleString()} ·{' '}
                      {payment.source === 'CONTRACT' ? 'contract' : 'memo'}
                      {payment.matchStatus === 'MANUAL' && ' · assigned manually'}
                    </p>
                    <a
                      className="font-mono text-xs text-indigo-600 hover:underline"
                      href={`https://stellar.expert/explorer/testnet/tx/${payment.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {payment.txHash.slice(0, 16)}…
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-500">
                {inv.status === 'DRAFT'
                  ? 'Issue the invoice to accept payments.'
                  : 'No payments yet. They appear here within seconds of landing on Stellar.'}
              </p>
            )}
          </Card>
          {inv.contentHash && (
            <Card>
              <h2 className="font-medium">Integrity</h2>
              <p className="mt-2 break-all font-mono text-xs text-slate-500">{inv.contentHash}</p>
              <p className="mt-2 text-sm">
                {inv.anchored
                  ? 'Anchored on Stellar: payers can verify this invoice on-chain.'
                  : 'Not anchored on-chain.'}
              </p>
            </Card>
          )}
          <Card>
            <h2 className="font-medium">Activity</h2>
            <ol className="mt-3 space-y-2 text-sm">
              {events.data?.map((event) => (
                <li key={event.id} className="flex justify-between gap-2">
                  <span>{event.type.replace(/_/g, ' ').toLowerCase()}</span>
                  <span className="text-xs text-slate-500">
                    {new Date(event.createdAt).toLocaleString()}
                  </span>
                </li>
              ))}
              {events.data?.length === 0 && <li className="text-slate-500">Nothing yet.</li>}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
