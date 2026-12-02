'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from './api';

/** Loads `path` from the API and exposes data, error and a reload function. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);

  const fetchInto = useCallback(
    (isCancelled: () => boolean) => {
      if (path === null) return Promise.resolve();
      return api.get<T>(path).then(
        (result) => {
          if (isCancelled()) return;
          setData(result);
          setError(null);
          setLoading(false);
        },
        (err: unknown) => {
          if (isCancelled()) return;
          setError(errorMessage(err));
          setLoading(false);
        },
      );
    },
    [path],
  );

  useEffect(() => {
    let cancelled = false;
    void fetchInto(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [fetchInto]);

  const reload = useCallback(async () => {
    setLoading(true);
    await fetchInto(() => false);
  }, [fetchInto]);

  return { data, error, loading, reload, setData };
}
