'use client';

import { useParams } from 'next/navigation';
import { InvoiceForm } from '@/components/invoice-form';
import { Alert, Loading, PageHeader } from '@/components/ui';
import type { Invoice } from '@/lib/types';
import { useApi } from '@/lib/use-api';

export default function EditInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useApi<Invoice>(`/invoices/${id}`);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Loading />;
  if (data.status !== 'DRAFT') return <Alert>Only drafts can be edited.</Alert>;
  return (
    <>
      <PageHeader title="Edit draft" />
      <InvoiceForm invoice={data} />
    </>
  );
}
