'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { ProfileContext } from '@/components/profile-context';
import { Button, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import type { Profile } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { shortAccount } from '@/lib/wallet-utils';

const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/invoices', label: 'Invoices' },
  { href: '/clients', label: 'Clients' },
  { href: '/payments', label: 'Payments' },
  { href: '/settings', label: 'Settings' },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: profile, reload } = useApi<Profile>('/me');

  async function signOut() {
    await api.post('/auth/logout').catch(() => undefined);
    router.replace('/sign-in');
  }

  if (!profile) return <Loading />;

  return (
    <ProfileContext.Provider value={{ profile, reload }}>
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/dashboard" className="font-semibold">
            Quittance
          </Link>
          <nav className="flex flex-wrap gap-1 text-sm" aria-label="Main">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname.startsWith(item.href) ? 'page' : undefined}
                className="rounded-md px-2.5 py-1.5 text-slate-600 hover:bg-slate-100 aria-[current=page]:bg-slate-100 aria-[current=page]:font-medium aria-[current=page]:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-[current=page]:bg-slate-800 dark:aria-[current=page]:text-white"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              testnet
            </span>
            <span className="font-mono text-xs text-slate-500" title={profile.account}>
              {shortAccount(profile.account)}
            </span>
            <Button variant="ghost" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </ProfileContext.Provider>
  );
}
