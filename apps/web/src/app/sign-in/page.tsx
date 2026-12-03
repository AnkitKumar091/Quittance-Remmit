import type { Metadata } from 'next';
import { SignInPageClient } from './SignInPageClient';

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: 'Sign in to Quittance',
    robots: { index: false, follow: false },
  };
}

export default function SignInPage() {
  return <SignInPageClient />;
}
