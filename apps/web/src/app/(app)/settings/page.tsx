'use client';

import { FIAT_CURRENCIES } from '@quittance/shared';
import { type FormEvent, useState } from 'react';
import { useProfile } from '@/components/profile-context';
import { Alert, Button, Card, Field, Input, PageHeader, Select } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function SettingsPage() {
  const { profile, reload } = useProfile();
  const [form, setForm] = useState({
    displayName: profile.displayName ?? '',
    businessName: profile.businessName ?? '',
    payoutAccount: profile.payoutAccount,
    fiatCurrency: profile.fiatCurrency,
  });
  const [status, setStatus] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      await api.patch('/me', form);
      await reload();
      setStatus({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      setStatus({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Settings" />
      <Card className="max-w-xl">
        <form onSubmit={save} className="space-y-4">
          {status && <Alert tone={status.tone}>{status.text}</Alert>}
          <Field label="Signed in as">
            <Input value={profile.account} readOnly className="font-mono text-xs" />
          </Field>
          <Field label="Your name">
            <Input
              maxLength={80}
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            />
          </Field>
          <Field
            label="Business name"
            hint="Shown as the sender on invoices; falls back to your name."
          >
            <Input
              maxLength={120}
              value={form.businessName}
              onChange={(e) => setForm({ ...form, businessName: e.target.value })}
            />
          </Field>
          <Field
            label="Payout account"
            hint="Payments for new invoices go here. It must hold a USDC trustline to receive USDC."
          >
            <Input
              required
              className="font-mono text-xs"
              value={form.payoutAccount}
              onChange={(e) => setForm({ ...form, payoutAccount: e.target.value.trim() })}
            />
          </Field>
          <Field
            label="Display currency"
            hint="Invoices show an approximate value in this currency (display only)."
          >
            <Select
              value={form.fiatCurrency}
              onChange={(e) => setForm({ ...form, fiatCurrency: e.target.value })}
            >
              {FIAT_CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </Select>
          </Field>
          <Button type="submit" busy={busy}>
            Save
          </Button>
        </form>
      </Card>
    </>
  );
}
