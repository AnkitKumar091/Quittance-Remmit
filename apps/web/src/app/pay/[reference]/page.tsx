import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PayViewClient } from './PayViewClient';
import { apiBaseUrl } from '@/lib/config';
import type { PublicInvoice } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function load(reference: string): Promise<PublicInvoice | null> {
  const res = await fetch(`${apiBaseUrl()}/v1/public/invoices/${encodeURIComponent(reference)}`, {
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Could not load invoice (${res.status})`);
  return (await res.json()) as PublicInvoice;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ reference: string }>;
}): Promise<Metadata> {
  const { reference } = await params;
  const invoice = await load(reference).catch(() => null);
  return {
    title: invoice
      ? `Invoice ${invoice.number}${invoice.fromName ? ` from ${invoice.fromName}` : ''}`
      : 'Invoice',
    robots: { index: false, follow: false },
  };
}

export default async function PayPage({ params }: { params: Promise<{ reference: string }> }) {
  const { reference } = await params;
  const invoice = await load(reference);
  if (!invoice) notFound();
  return <PayViewClient initial={invoice} />;
}
