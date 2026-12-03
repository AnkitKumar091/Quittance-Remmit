'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, Card } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export function SignInForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const { connectWallet, signWithWallet } = await import('@/lib/wallet');
      const account = await connectWallet();
      const challenge = await api.post<{ transaction: string; networkPassphrase: string }>(
        '/auth/challenge',
        { account },
      );
      const signed = await signWithWallet(
        challenge.transaction,
        account,
        challenge.networkPassphrase,
      );
      await api.post('/auth/token', { transaction: signed });
      const next = params.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card>
      <h1 className="text-xl font-semibold">Sign in to Quittance</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
        Sign a one-time challenge with your Stellar wallet. Nothing is submitted to the network
        and no fees are charged.
      </p>
      <div className="mt-5 space-y-3">
        {error && <Alert>{error}</Alert>}
        <Button onClick={signIn} busy={busy} className="w-full">
          Sign in with Freighter
        </Button>
        <p className="text-xs text-slate-500">
          Uses the Stellar test network. New to Freighter? Install it from freighter.app and fund
          a test account with Friendbot.
        </p>
      </div>
    </Card>
  );
}
