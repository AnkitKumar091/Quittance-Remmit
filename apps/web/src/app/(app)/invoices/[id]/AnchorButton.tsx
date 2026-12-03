'use client';

import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import type { Profile } from '@/lib/types';

interface AnchorButtonProps {
  invoiceId: string;
  anchored: boolean;
  amountPaid: string;
  profile: Profile | null;
  onSuccess: () => void;
  busy: string | null;
}

export function AnchorButton({
  invoiceId,
  anchored,
  amountPaid,
  profile,
  onSuccess,
  busy,
}: AnchorButtonProps) {
  async function anchor() {
    if (!profile) return;
    const { connectWallet, signWithWallet } = await import('@/lib/wallet');
    const account = await connectWallet();
    if (account !== profile.account) {
      throw new Error(`Switch Freighter to ${profile.account} to anchor your invoices.`);
    }
    const prepared = await api.post<{ transaction: string; networkPassphrase: string }>(
      `/invoices/${invoiceId}/anchor/prepare`,
    );
    const signed = await signWithWallet(
      prepared.transaction,
      account,
      prepared.networkPassphrase,
    );
    await api.post(`/invoices/${invoiceId}/anchor/confirm`, { transaction: signed });
    onSuccess();
  }

  if (anchored || amountPaid !== '0') return null;

  return (
    <Button variant="secondary" onClick={anchor} busy={busy === 'anchor'}>
      Anchor on-chain
    </Button>
  );
}
