import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SignInForm } from './SignInForm';

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: 'Sign in to Quittance',
    robots: { index: false, follow: false },
  };
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInForm />
    </Suspense>
  );
}
