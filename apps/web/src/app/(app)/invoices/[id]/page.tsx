import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { apiBaseUrl } from '@/lib/config';
import { InvoicePageClient } from './InvoicePageClient';
import type { Invoice, InvoiceEvent, Payment } from '@/lib/types';

async function fetchApi<T>(path: string): Promise<T | null> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const headers: HeadersInit = { 'x-quittance-csrf': '1' };
  if (cookieHeader) headers.cookie = cookieHeader;
  const res = await fetch(`${apiBaseUrl()}/v1${path}`, {
    cache: 'no-store',
    headers,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (await res.json()) as T;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const invoice = await fetchApi<Invoice>(`/invoices/${encodeURIComponent(id)}`).catch(() => null);
  return {
    title: invoice ? `Invoice ${invoice.number}` : 'Invoice',
    robots: { index: false, follow: false },
  };
}

export default async function InvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [invoice, payments, events] = await Promise.all([
    fetchApi<Invoice>(`/invoices/${encodeURIComponent(id)}`),
    fetchApi<Payment[]>(`/invoices/${encodeURIComponent(id)}/payments`),
    fetchApi<InvoiceEvent[]>(`/invoices/${encodeURIComponent(id)}/events`),
  ]);
  if (!invoice) notFound();
  return <InvoicePageClient invoice={invoice} payments={payments ?? []} events={events ?? []} />;
}
