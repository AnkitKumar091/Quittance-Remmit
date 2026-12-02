'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  Alert,
  Card,
  Empty,
  LinkButton,
  Loading,
  Money,
  PageHeader,
  Select,
  StatusBadge,
} from '@/components/ui';
import type { Invoice, InvoiceStatus } from '@/lib/types';
import { useApi } from '@/lib/use-api';

const FILTERS: (InvoiceStatus | '')[] = [
  '',
  'DRAFT',
  'OPEN',
  'PARTIALLY_PAID',
  'PAID',
  'OVERPAID',
  'VOID',
];

export default function InvoicesPage() {
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const { data, error, loading } = useApi<Invoice[]>(
    `/invoices${status ? `?status=${status}` : ''}`,
  );

  return (
    <>
      <PageHeader
        title="Invoices"
        actions={
          <>
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => setStatus(e.target.value as InvoiceStatus | '')}
              className="w-44"
            >
              {FILTERS.map((value) => (
                <option key={value} value={value}>
                  {value ? value.replace('_', ' ').toLowerCase() : 'All statuses'}
                </option>
              ))}
            </Select>
            <LinkButton href="/invoices/new">New invoice</LinkButton>
          </>
        }
      />
      {error && <Alert>{error}</Alert>}
      {loading && !data && <Loading />}
      {data && data.length === 0 && (
        <Empty title={status ? 'No invoices with this status' : 'No invoices yet'}>
          {!status && <LinkButton href="/invoices/new">Create your first invoice</LinkButton>}
        </Empty>
      )}
      {data && data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-5 py-3 font-medium">Number</th>
                <th className="px-5 py-3 font-medium">Client</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Due</th>
                <th className="px-5 py-3 text-right font-medium">Total</th>
                <th className="px-5 py-3 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.map((invoice) => (
                <tr key={invoice.id} className="hover:bg-slate-50 dark:hover:bg-slate-800">
                  <td className="px-5 py-3 font-medium">
                    <Link href={`/invoices/${invoice.id}`} className="hover:underline">
                      {invoice.number ?? 'Draft'}
                    </Link>
                  </td>
                  <td className="px-5 py-3">{invoice.billTo?.name ?? '-'}</td>
                  <td className="px-5 py-3">
                    <StatusBadge status={invoice.status} overdue={invoice.overdue} />
                  </td>
                  <td className="px-5 py-3 tabular-nums">{invoice.dueDate}</td>
                  <td className="px-5 py-3 text-right">
                    <Money amount={invoice.total} asset={invoice.asset.code} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <Money amount={invoice.remaining} asset={invoice.asset.code} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
