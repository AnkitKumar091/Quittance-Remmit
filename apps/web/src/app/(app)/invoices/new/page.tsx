'use client';

import { InvoiceForm } from '@/components/invoice-form';
import { PageHeader } from '@/components/ui';

export default function NewInvoicePage() {
  return (
    <>
      <PageHeader
        title="New invoice"
        subtitle="Totals are recalculated by the server when you save."
      />
      <InvoiceForm />
    </>
  );
}
