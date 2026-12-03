'use client';

import dynamic from 'next/dynamic';
import type { PublicInvoice } from '@/lib/types';

const PayView = dynamic(
  () => import('./pay-view').then((mod) => mod.PayView),
  { ssr: false },
);

export function PayViewClient({ initial }: { initial: PublicInvoice }) {
  return <PayView initial={initial} />;
}
