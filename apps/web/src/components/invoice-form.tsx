'use client';

import {
  ASSET_CODES,
  type AssetCode,
  type InvoiceTotals,
  computeTotals,
  formatAmount,
  parseAmount,
  parseQuantity,
} from '@quittance/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useMemo, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Client, Invoice } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { Alert, Button, Card, Field, Input, Select, Textarea } from './ui';

interface Row {
  description: string;
  quantity: string;
  unitPrice: string;
}

function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

function previewTotals(rows: Row[], discount: string, taxPercent: string): InvoiceTotals | null {
  try {
    return computeTotals({
      items: rows.map((row) => ({
        quantityMilli: parseQuantity(row.quantity),
        unitPrice: parseAmount(row.unitPrice),
      })),
      discount: discount ? parseAmount(discount) : 0n,
      taxBps: Math.round(Number(taxPercent || '0') * 100),
    });
  } catch {
    return null;
  }
}

/** Create/edit form for draft invoices. Totals preview uses the same code as the API. */
export function InvoiceForm({ invoice }: { invoice?: Invoice }) {
  const router = useRouter();
  const clients = useApi<Client[]>('/clients');
  const [clientId, setClientId] = useState(invoice?.clientId ?? '');
  const [assetCode, setAssetCode] = useState<AssetCode>(
    (invoice?.asset.code as AssetCode) ?? 'USDC',
  );
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? inDays(14));
  const [rows, setRows] = useState<Row[]>(
    invoice?.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    })) ?? [{ description: '', quantity: '1', unitPrice: '' }],
  );
  const [discount, setDiscount] = useState(
    invoice && invoice.discount !== '0' ? invoice.discount : '',
  );
  const [taxPercent, setTaxPercent] = useState(
    invoice && invoice.taxBps ? String(invoice.taxBps / 100) : '',
  );
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const totals = useMemo(
    () => previewTotals(rows, discount, taxPercent),
    [rows, discount, taxPercent],
  );
  const update = (index: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const taxBps = Math.round(Number(taxPercent || '0') * 100);
    const body = {
      clientId: clientId || null,
      assetCode,
      dueDate,
      items: rows,
      discount: discount || '0',
      taxBps: Number.isFinite(taxBps) ? taxBps : -1,
      notes,
    };
    try {
      const saved = invoice
        ? await api.patch<Invoice>(`/invoices/${invoice.id}`, body)
        : await api.post<Invoice>('/invoices', body);
      router.push(`/invoices/${saved.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {error && <Alert>{error}</Alert>}
      <Card className="grid gap-4 sm:grid-cols-3">
        <Field label="Client" hint="Optional. Add clients on the Clients page.">
          <Select value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">No client</option>
            {clients.data?.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
                {client.company ? ` (${client.company})` : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Currency" hint="The client pays in this asset on Stellar.">
          <Select value={assetCode} onChange={(e) => setAssetCode(e.target.value as AssetCode)}>
            {ASSET_CODES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due date">
          <Input
            type="date"
            required
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </Field>
      </Card>

      <Card>
        <h2 className="mb-3 font-medium">Line items</h2>
        <div className="space-y-3">
          {rows.map((row, index) => (
            <div
              key={index}
              className="grid gap-2 sm:grid-cols-[1fr_7rem_9rem_8rem_auto] sm:items-end"
            >
              <Field label={index === 0 ? 'Description' : ''}>
                <Input
                  required
                  maxLength={300}
                  value={row.description}
                  onChange={(e) => update(index, { description: e.target.value })}
                  placeholder="What did you do?"
                />
              </Field>
              <Field label={index === 0 ? 'Quantity' : ''}>
                <Input
                  required
                  inputMode="decimal"
                  value={row.quantity}
                  onChange={(e) => update(index, { quantity: e.target.value })}
                />
              </Field>
              <Field label={index === 0 ? `Unit price (${assetCode})` : ''}>
                <Input
                  required
                  inputMode="decimal"
                  value={row.unitPrice}
                  onChange={(e) => update(index, { unitPrice: e.target.value })}
                  placeholder="0.00"
                />
              </Field>
              <p className="py-2 text-right font-mono text-sm tabular-nums">
                {totals?.lineAmounts[index] !== undefined
                  ? formatAmount(totals.lineAmounts[index], 2)
                  : '-'}
              </p>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove line ${index + 1}`}
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
        <Button
          type="button"
          variant="secondary"
          className="mt-3"
          onClick={() => setRows([...rows, { description: '', quantity: '1', unitPrice: '' }])}
          disabled={rows.length >= 100}
        >
          Add line
        </Button>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Discount (${assetCode})`}>
              <Input
                inputMode="decimal"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                placeholder="0"
              />
            </Field>
            <Field label="Tax (%)">
              <Input
                inputMode="decimal"
                value={taxPercent}
                onChange={(e) => setTaxPercent(e.target.value)}
                placeholder="0"
              />
            </Field>
          </div>
          <Field label="Notes" hint="Shown on the invoice and pay page.">
            <Textarea
              rows={3}
              maxLength={2000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </Card>
        <Card>
          <dl className="space-y-2 text-sm">
            {(
              [
                ['Subtotal', totals?.subtotal],
                ['Discount', totals?.discount],
                ['Tax', totals?.taxAmount],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between">
                <dt className="text-slate-500">{label}</dt>
                <dd className="font-mono tabular-nums">
                  {value !== undefined ? formatAmount(value, 2) : '-'}
                </dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold dark:border-slate-800">
              <dt>Total</dt>
              <dd className="font-mono tabular-nums">
                {totals
                  ? `${formatAmount(totals.total, 2)} ${assetCode}`
                  : 'Fix the highlighted values'}
              </dd>
            </div>
          </dl>
          <Button type="submit" busy={busy} className="mt-6 w-full" disabled={!totals}>
            {invoice ? 'Save draft' : 'Create draft'}
          </Button>
          <p className="mt-2 text-xs text-slate-500">
            Drafts are private. Issue the invoice to get a pay link.
          </p>
        </Card>
      </div>
    </form>
  );
}
