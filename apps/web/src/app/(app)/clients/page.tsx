'use client';

import { type FormEvent, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Empty,
  Field,
  Input,
  Loading,
  PageHeader,
  Textarea,
} from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { Client } from '@/lib/types';
import { useApi } from '@/lib/use-api';

const EMPTY = { name: '', email: '', company: '', address: '' };

export default function ClientsPage() {
  const { data, error, loading, reload } = useApi<Client[]>('/clients');
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      if (editing) await api.patch(`/clients/${editing}`, form);
      else await api.post('/clients', form);
      setForm(EMPTY);
      setEditing(null);
      await reload();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function archive(client: Client) {
    if (!window.confirm(`Archive ${client.name}? Existing invoices are kept.`)) return;
    try {
      await api.delete(`/clients/${client.id}`);
      await reload();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  function edit(client: Client) {
    setEditing(client.id);
    setForm({
      name: client.name,
      email: client.email ?? '',
      company: client.company ?? '',
      address: client.address ?? '',
    });
  }

  return (
    <>
      <PageHeader title="Clients" subtitle="Reminders are emailed to the client's address." />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div>
          {error && <Alert>{error}</Alert>}
          {loading && !data && <Loading />}
          {data && data.length === 0 && (
            <Empty title="No clients yet">Add one with the form.</Empty>
          )}
          {data && data.length > 0 && (
            <Card className="p-0">
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.map((client) => (
                  <li
                    key={client.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
                  >
                    <div>
                      <p className="font-medium">{client.name}</p>
                      <p className="text-sm text-slate-500">
                        {[client.company, client.email].filter(Boolean).join(' · ') || 'No details'}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button variant="ghost" onClick={() => edit(client)}>
                        Edit
                      </Button>
                      <Button variant="ghost" onClick={() => archive(client)}>
                        Archive
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <Card>
          <form onSubmit={save} className="space-y-3">
            <h2 className="font-medium">{editing ? 'Edit client' : 'Add client'}</h2>
            {formError && <Alert>{formError}</Alert>}
            <Field label="Name">
              <Input
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                maxLength={254}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
            <Field label="Company">
              <Input
                maxLength={120}
                value={form.company}
                onChange={(e) => setForm({ ...form, company: e.target.value })}
              />
            </Field>
            <Field label="Address">
              <Textarea
                rows={2}
                maxLength={500}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" busy={busy}>
                {editing ? 'Save' : 'Add client'}
              </Button>
              {editing && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditing(null);
                    setForm(EMPTY);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
