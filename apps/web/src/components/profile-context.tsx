'use client';

import { createContext, useContext } from 'react';
import type { Profile } from '@/lib/types';

export const ProfileContext = createContext<{
  profile: Profile;
  reload: () => Promise<void>;
} | null>(null);

export function useProfile() {
  const value = useContext(ProfileContext);
  if (!value) throw new Error('useProfile must be used inside the app layout');
  return value;
}
