"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./ui";

export interface Meta {
  markets: Array<{ id: string; name: string; hasData: boolean }>;
  dataSource: "supabase" | "local-json" | "empty";
  generatedAt: string | null;
  user: { email: string | null; role: string; mode: string };
  integrations: { supabase: boolean; auth: boolean; ai: string | null; worker: boolean; maxUploadMb: number };
}

interface Ctx {
  market: string;
  setMarket: (m: string) => void;
  meta: Meta | null;
  refreshMeta: () => void;
}

const MarketCtx = createContext<Ctx>({ market: "AU", setMarket: () => {}, meta: null, refreshMeta: () => {} });

export function MarketProvider({ children }: { children: ReactNode }) {
  const [market, setMarketState] = useState("AU");
  const [meta, setMeta] = useState<Meta | null>(null);
  useEffect(() => {
    // restore the last market after hydration (runs once; reading browser storage is an external system)
    const m = new URLSearchParams(window.location.search).get("market") || window.localStorage.getItem("rgm.market");
    if (m && m !== "AU") queueMicrotask(() => setMarketState(m));
  }, []);
  const refreshMeta = useCallback(() => {
    api<Meta>(`/api/meta?market=${market}`).then(setMeta).catch(() => setMeta(null));
  }, [market]);
  useEffect(() => {
    if (window.location.pathname !== "/login") refreshMeta();
  }, [refreshMeta]);
  const setMarket = (m: string) => {
    setMarketState(m);
    window.localStorage.setItem("rgm.market", m);
  };
  return <MarketCtx.Provider value={{ market, setMarket, meta, refreshMeta }}>{children}</MarketCtx.Provider>;
}

export const useMarket = () => useContext(MarketCtx);

export function MarketSelect({ className }: { className?: string }) {
  const { market, setMarket, meta } = useMarket();
  const markets = meta?.markets ?? [{ id: "AU", name: "Australia", hasData: true }];
  return (
    <select
      aria-label="Market"
      value={market}
      onChange={(e) => setMarket(e.target.value)}
      className={`rounded-lg border border-navy-600 bg-navy-900 px-3 py-2 text-sm text-ink-100 focus:border-accent focus:outline-none ${className ?? ""}`}
    >
      {markets.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
          {m.hasData ? "" : " (no documents yet)"}
        </option>
      ))}
    </select>
  );
}
