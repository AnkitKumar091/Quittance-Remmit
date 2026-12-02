'use client';

import { useState } from 'react';
import { Alert, Button, Card, Empty, Loading, Money, PageHeader, Select } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { Invoice, Payment } from '@/lib/types';
import { useApi } from '@/lib/use-api';

const REASONS: Record<string, string> = {
  NO_REFERENCE: 'No memo',
  UNKNOWN_REFERENCE: 'Memo does not match an invoice',
  WRONG_ASSET: 'Paid in a different asset',
  INVOICE_VOID: 'Invoice was voided',
  INVOICE_DRAFT: 'Invoice is still a draft',
};

function UnmatchedRow({
  payment,
  invoices,
  onDone,
}: {
  payment: Payment;
  invoices: Invoice[];
  onDone: () => Promise<void>;
}) {
  const candidates = invoices.filter((inv) => inv.asset.code === payment.asset.code);
  const [invoiceId, setInvoiceId] = useState(
    payment.suggestedInvoice && candidates.some((inv) => inv.id === payment.suggestedInvoice?.id)
      ? payment.suggestedInvoice.id
      : '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: 'assign' | 'dismiss') {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/payments/${payment.id}/${action}`, action === 'assign' ? { invoiceId } : {});
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <li className="space-y-2 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Money amount={payment.amount} asset={payment.asset.code} />
        <span className="text-xs text-slate-500">
          {new Date(payment.closedAt).toLocaleString()}
        </span>
      </div>
      <p className="text-sm">
        <span className="font-medium text-amber-700 dark:text-amber-400">
          {REASONS[payment.matchReason] ?? payment.matchReason}
        </span>
        {payment.memo && (
          <span className="text-slate-500">
            {' '}
            · memo <code>{payment.memo}</code>
          </span>
        )}
      </p>
      {payment.suggestedInvoice && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Looks like it was meant for <strong>{payment.suggestedInvoice.number}</strong>.
        </p>
      )}
      <p className="font-mono text-xs text-slate-500">from {payment.from}</p>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Select
          aria-label="Invoice to assign"
          value={invoiceId}
          onChange={(e) => setInvoiceId(e.target.value)}
          className="w-64"
        >
          <option value="">Choose an invoice…</option>
          {candidates.map((inv) => (
            <option key={inv.id} value={inv.id}>
              {inv.number} · {inv.remaining} {inv.asset.code} due
            </option>
          ))}
        </Select>
        <Button onClick={() => act('assign')} disabled={!invoiceId} busy={busy}>
          Assign
        </Button>
        <Button variant="ghost" onClick={() => act('dismiss')} disabled={busy}>
          Dismiss
        </Button>
      </div>
    </li>
  );
}

export default function PaymentsPage() {
  const unmatched = useApi<Payment[]>('/payments?status=UNMATCHED');
  const all = useApi<Payment[]>('/payments');
  const open = useApi<Invoice[]>('/invoices');
  const assignable = (open.data ?? []).filter(
    (inv) => inv.status !== 'DRAFT' && inv.status !== 'VOID',
  );
  const reload = async () => {
    await Promise.all([unmatched.reload(), all.reload(), open.reload()]);
  };

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Every payment received by your payout account, matched or not."
      />
      <h2 className="mb-3 text-lg font-semibold">Needs review</h2>
      {unmatched.error && <Alert>{unmatched.error}</Alert>}
      {unmatched.loading && !unmatched.data && <Loading />}
      {unmatched.data && unmatched.data.length === 0 && (
        <Empty title="All caught up">
          Payments that cannot be matched automatically show up here.
        </Empty>
      )}
      {unmatched.data && unmatched.data.length > 0 && (
        <Card className="p-0">
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {unmatched.data.map((payment) => (
              <UnmatchedRow
                key={payment.id}
                payment={payment}
                invoices={assignable}
                onDone={reload}
              />
            ))}
          </ul>
        </Card>
      )}

      <h2 className="mb-3 mt-10 text-lg font-semibold">History</h2>
      {all.data && all.data.length > 0 ? (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-5 py-3 font-medium">Date</th>
                <th className="px-5 py-3 font-medium">Amount</th>
                <th className="px-5 py-3 font-medium">Invoice</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Transaction</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {all.data.map((payment) => (
                <tr key={payment.id}>
                  <td className="px-5 py-3">{new Date(payment.closedAt).toLocaleDateString()}</td>
                  <td className="px-5 py-3">
                    <Money amount={payment.amount} asset={payment.asset.code} />
                  </td>
                  <td className="px-5 py-3">{payment.invoice?.number ?? '-'}</td>
                  <td className="px-5 py-3 lowercase">{payment.matchStatus}</td>
                  <td className="px-5 py-3">
                    <a
                      className="font-mono text-xs text-indigo-600 hover:underline"
                      href={`https://stellar.expert/explorer/testnet/tx/${payment.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {payment.txHash.slice(0, 12)}…
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <p className="text-sm text-slate-500">No payments received yet.</p>
      )}
    </>
  );
}
