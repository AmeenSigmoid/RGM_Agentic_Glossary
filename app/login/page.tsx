"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sb = supabaseBrowser();
  const next = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("next") ?? "/" : "/";
  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sb) return;
    setBusy(true);
    setMsg(null);
    if (password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) setMsg(error.message);
      else window.location.href = next;
    } else {
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`, shouldCreateUser: false } });
      setMsg(error ? error.message : "Check your email for a sign-in link.");
    }
    setBusy(false);
  };
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={signIn} className="card w-full max-w-sm space-y-4 p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-success font-bold text-white">RG</div>
          <div><p className="font-semibold">RGM Agentic Glossary</p><p className="text-xs text-ink-400">Sign in to continue</p></div>
        </div>
        {!sb && <p className="text-sm text-amber-200">Supabase authentication is not configured for this deployment.</p>}
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Work email" className="w-full rounded-lg border border-navy-600 bg-navy-900 px-3 py-2 text-sm" />
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (leave empty for an email link)" className="w-full rounded-lg border border-navy-600 bg-navy-900 px-3 py-2 text-sm" />
        <button disabled={busy || !sb} className="w-full rounded-lg bg-accent py-2 text-sm font-medium text-white disabled:bg-navy-700">{busy ? "Signing in…" : "Sign in"}</button>
        {msg && <p className="text-sm text-ink-300">{msg}</p>}
        <p className="text-[11px] text-ink-500">Accounts are created by an administrator in Supabase. New users get the viewer role.</p>
      </form>
    </div>
  );
}
