import { LinkButton } from '@/components/ui';
import { apiBaseUrl } from '@/lib/config';
import { fetchApiHealth, type ApiHealth } from '@/lib/health';

// Health is checked on every request, never at build time.
export const dynamic = 'force-dynamic';

const STATUS_COPY: Record<ApiHealth, { label: string; dot: string }> = {
  up: { label: 'All systems operational', dot: 'bg-emerald-500' },
  'db-down': { label: 'API up, database unreachable', dot: 'bg-amber-500' },
  unreachable: { label: 'API unreachable', dot: 'bg-rose-500' },
};

const STEPS = [
  [
    'Create an invoice',
    'Line items, tax and discount in USDC or XLM. Totals are computed with exact integer math.',
  ],
  [
    'Share the pay link',
    'Your client pays from Freighter, any SEP-7 wallet, or an exchange using the memo. No signup.',
  ],
  [
    'Get reconciled',
    'Instalments, overpayments, wrong assets and mistyped memos are classified for you, with a one-click fix.',
  ],
] as const;

export default async function HomePage() {
  const health = await fetchApiHealth(apiBaseUrl());
  const status = STATUS_COPY[health];

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-12 px-4 py-16 sm:px-6">
      <header className="flex flex-col gap-4">
        <p className="text-sm font-medium uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
          Stellar testnet
        </p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          Invoices that reconcile themselves.
        </h1>
        <p className="text-lg text-slate-600 dark:text-slate-400">
          Quittance lets freelancers bill in USDC or XLM, share a pay link, and see every payment
          matched to the right invoice, even when the client gets the memo wrong.
        </p>
        <div className="flex gap-3">
          <LinkButton href="/sign-in">Sign in with Freighter</LinkButton>
        </div>
      </header>

      <ol className="grid gap-4 sm:grid-cols-3">
        {STEPS.map(([title, body], index) => (
          <li key={title} className="rounded-lg border border-slate-200 p-5 dark:border-slate-800">
            <p className="text-sm font-medium text-indigo-600 dark:text-indigo-400">{index + 1}</p>
            <h2 className="mt-1 font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{body}</p>
          </li>
        ))}
      </ol>

      <footer className="flex items-center gap-2 text-sm text-slate-500" data-testid="api-status">
        <span className={`size-2.5 rounded-full ${status.dot}`} aria-hidden="true" />
        {status.label}
      </footer>
    </main>
  );
}
