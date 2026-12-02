'use client';

import Link from 'next/link';
import { Alert, Card, LinkButton, Loading, Money, PageHeader, StatusBadge } from '@/components/ui';
import { useProfile } from '@/components/profile-context';
import type { Dashboard, Invoice, InvoiceStatus } from '@/lib/types';
import { useApi } from '@/lib/use-api';

const ORDER: InvoiceStatus[] = ['DRAFT', 'OPEN', 'PARTIALLY_PAID', 'PAID', 'OVERPAID', 'VOID'];

export default function DashboardPage() {
  const { profile } = useProfile();
  const summary = useApi<Dashboard>('/dashboard');
  const invoices = useApi<Invoice[]>('/invoices');

  if (summary.loading && !summary.data) return <Loading />;
  const data = summary.data;

  return (
    <>
      <PageHeader
        title={`Hello${profile.displayName ? `, ${profile.displayName}` : ''}`}
        subtitle="Your invoices and payments at a glance."
        actions={<LinkButton href="/invoices/new">New invoice</LinkButton>}
      />
      {summary.error && <Alert>{summary.error}</Alert>}
      {data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <p className="text-sm text-slate-500">Outstanding</p>
            {data.outstanding.length === 0 ? (
              <p className="mt-2 text-xl font-semibold">Nothing due</p>
            ) : (
              data.outstanding.map((row) => (
                <p key={row.asset} className="mt-2 text-xl font-semibold">
                  <Money amount={row.amount} asset={row.asset} />
                </p>
              ))
            )}
          </Card>
          <Card>
            <p className="text-sm text-slate-500">Overdue invoices</p>
            <p className="mt-2 text-xl font-semibold">{data.overdue}</p>
          </Card>
          <Card>
            <p className="text-sm text-slate-500">Unmatched payments</p>
            <p className="mt-2 text-xl font-semibold">
              {data.unmatchedPayments > 0 ? (
                <Link href="/payments" className="text-amber-600 hover:underline">
                  {data.unmatchedPayments} to review
                </Link>
              ) : (
                '0'
              )}
            </p>
          </Card>
          <Card>
            <p className="text-sm text-slate-500">By status</p>
            <ul className="mt-2 space-y-1 text-sm">
              {ORDER.filter((status) => data.counts[status]).map((status) => (
                <li key={status} className="flex justify-between">
                  <StatusBadge status={status} />
                  <span className="tabular-nums">{data.counts[status]}</span>
                </li>
              ))}
              {Object.keys(data.counts).length === 0 && (
                <li className="text-slate-500">No invoices yet</li>
              )}
            </ul>
          </Card>
        </div>
      )}
      <h2 className="mb-3 mt-10 text-lg font-semibold">Recent invoices</h2>
      {invoices.data && invoices.data.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {invoices.data.slice(0, 5).map((invoice) => (
              <li key={invoice.id}>
                <Link
                  href={`/invoices/${invoice.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <span className="font-medium">{invoice.number ?? 'Draft'}</span>
                  <span className="text-sm text-slate-500">
                    {invoice.billTo?.name ?? 'No client'}
                  </span>
                  <StatusBadge status={invoice.status} overdue={invoice.overdue} />
                  <Money amount={invoice.total} asset={invoice.asset.code} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <p className="text-sm text-slate-500">
          No invoices yet. Create your first one to get a shareable pay link.
        </p>
      )}
    </>
  );
}
