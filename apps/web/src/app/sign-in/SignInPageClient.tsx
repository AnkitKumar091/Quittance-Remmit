'use client';

import dynamic from 'next/dynamic';

const SignInForm = dynamic(
  () => import('./SignInForm').then((mod) => mod.SignInForm),
  { ssr: false },
);

export function SignInPageClient() {
  return <SignInForm />;
}
