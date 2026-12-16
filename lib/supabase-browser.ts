"use client";
import { createBrowserClient } from "@supabase/ssr";

// Only the public anon key is used in the browser. Row Level Security protects the data.
export function supabaseBrowser() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createBrowserClient(url, key);
}
