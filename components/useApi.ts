"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "./ui";

/**
 * Fetch JSON for a URL and keep it keyed by that URL, so a change of URL shows the
 * loading state immediately without resetting state inside the effect.
 */
export function useApi<T>(url: string | null) {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });
  const key = url ? `${url}#${nonce}` : null;
  useEffect(() => {
    if (!url || !key) return;
    let cancelled = false;
    api<T>(url)
      .then((data) => !cancelled && setState({ key, data, error: null }))
      .catch((e: unknown) => !cancelled && setState({ key, data: null, error: e instanceof Error ? e.message : "Request failed" }));
    return () => {
      cancelled = true;
    };
  }, [url, key]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const loading = key !== null && state.key !== key;
  // keep showing the previous data while a reload of the same URL is in flight
  const sameUrl = state.key?.split("#")[0] === url;
  return {
    data: loading && !sameUrl ? null : state.data,
    error: loading ? null : state.error,
    loading,
    reload,
  };
}
