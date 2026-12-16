"use client";
import clsx from "clsx";
import { BookOpen, Bot, LayoutDashboard, LogOut, Search, Upload } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { MarketProvider, useMarket } from "./MarketContext";
import { EvidenceProvider } from "./EvidenceModal";
import { supabaseBrowser } from "@/lib/supabase-browser";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/explorer", label: "KPI Explorer", icon: Search },
  { href: "/ask", label: "Ask AI", icon: Bot },
  { href: "/add-data", label: "Add Data", icon: Upload },
  { href: "/documents", label: "Document Library", icon: BookOpen },
];

function SourceBanner() {
  const { meta } = useMarket();
  if (!meta) return null;
  const label =
    meta.dataSource === "supabase" ? "Live data: Supabase" : meta.dataSource === "local-json" ? "Local extract (data/generated)" : "No data loaded yet";
  return (
    <div className="flex items-center gap-2 text-xs text-ink-400">
      <span className={clsx("h-2 w-2 rounded-full", meta.dataSource === "supabase" ? "bg-success" : meta.dataSource === "local-json" ? "bg-accent" : "bg-warn")} />
      {label}
      {meta.integrations.ai ? <span className="hidden sm:inline">· AI: {meta.integrations.ai === "azure" ? "Azure OpenAI" : "OpenAI"}</span> : <span className="hidden sm:inline">· AI not connected</span>}
    </div>
  );
}

function UserBox() {
  const { meta } = useMarket();
  if (!meta || meta.user.mode !== "supabase") return null;
  const signOut = async () => {
    await supabaseBrowser()?.auth.signOut();
    // Full reload on purpose: clears all client state after sign-out.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  };
  return (
    <div className="mt-auto border-t border-navy-700 p-3 text-xs text-ink-400">
      <p className="truncate text-ink-300">{meta.user.email}</p>
      <p className="capitalize">{meta.user.role}</p>
      <button onClick={signOut} className="mt-2 inline-flex items-center gap-1 text-ink-300 hover:text-white">
        <LogOut className="h-3.5 w-3.5" /> Sign out
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (path === "/login") return <>{children}</>;
  return (
    <MarketProvider>
      <EvidenceProvider>
        <div className="flex min-h-screen">
          <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-navy-700 bg-navy-900/80 md:flex">
            <div className="flex items-center gap-3 px-5 py-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-success text-sm font-bold text-white">RG</div>
              <div>
                <p className="text-sm font-semibold leading-tight">RGM Agentic</p>
                <p className="text-xs text-ink-400">Glossary &amp; Lineage</p>
              </div>
            </div>
            <nav className="flex flex-col gap-1 px-3">
              {NAV.map((n) => {
                const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
                return (
                  <Link key={n.href} href={n.href} className={clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition", active ? "bg-accent/15 font-medium text-white ring-1 ring-accent/40" : "text-ink-300 hover:bg-navy-800 hover:text-white")}>
                    <n.icon className={clsx("h-4 w-4", active ? "text-accent" : "")} />
                    {n.label}
                  </Link>
                );
              })}
            </nav>
            <UserBox />
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-navy-700 bg-navy-950/85 px-4 py-3 backdrop-blur md:px-6">
              <nav className="flex gap-1 overflow-x-auto md:hidden">
                {NAV.map((n) => (
                  <Link key={n.href} href={n.href} className={clsx("rounded-lg p-2", (n.href === "/" ? path === "/" : path.startsWith(n.href)) ? "bg-accent/20 text-white" : "text-ink-400")} aria-label={n.label}>
                    <n.icon className="h-4 w-4" />
                  </Link>
                ))}
              </nav>
              <p className="hidden text-sm text-ink-400 md:block">KPI Definition &amp; Data Lineage Explorer</p>
              <SourceBanner />
            </header>
            <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
          </div>
        </div>
      </EvidenceProvider>
    </MarketProvider>
  );
}
