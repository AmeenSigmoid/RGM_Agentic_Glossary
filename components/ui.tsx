"use client";
import clsx from "clsx";
import { Loader2, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { STATUS_LABEL } from "@/lib/glossary";

export function Card({ className, children, title, actions }: { className?: string; children: ReactNode; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={clsx("card p-5", className)}>
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h3 className="text-sm font-semibold uppercase tracking-wide text-ink-300">{title}</h3>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Badge({ children, tone = "default", className, title }: { children: ReactNode; tone?: "default" | "blue" | "green" | "amber" | "red" | "vf" | "promax" | "muted"; className?: string; title?: string }) {
  const tones: Record<string, string> = {
    default: "bg-navy-700/70 text-ink-100 border-navy-600",
    blue: "bg-accent/15 text-blue-300 border-accent/40",
    green: "bg-success/15 text-green-300 border-success/40",
    amber: "bg-warn/15 text-amber-300 border-warn/40",
    red: "bg-danger/15 text-red-300 border-danger/40",
    vf: "bg-vf/15 text-sky-300 border-vf/40",
    promax: "bg-promax/15 text-violet-300 border-promax/40",
    muted: "bg-transparent text-ink-400 border-navy-600",
  };
  return (
    <span title={title} className={clsx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium", tones[tone], className)}>
      {children}
    </span>
  );
}

export function SystemBadge({ system }: { system: string }) {
  const tone = system === "VF" ? "vf" : system === "PROMAX" ? "promax" : "muted";
  const label = system === "VF" ? "VF" : system === "PROMAX" ? "PROMAX" : system === "GLOBAL" ? "Global glossary" : system;
  return <Badge tone={tone}>{label}</Badge>;
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === "source_extracted" || status === "verified" ? "green" : status === "conflict" ? "red" : status === "glossary_only" ? "blue" : "amber";
  return <Badge tone={tone}>{STATUS_LABEL[status] ?? status}</Badge>;
}

export function Button({ children, onClick, variant = "primary", disabled, type = "button", className, title }: { children: ReactNode; onClick?: () => void; variant?: "primary" | "ghost" | "outline"; disabled?: boolean; type?: "button" | "submit"; className?: string; title?: string }) {
  const v: Record<string, string> = {
    primary: "bg-accent text-white hover:bg-blue-500 disabled:bg-navy-700 disabled:text-ink-500",
    ghost: "text-ink-300 hover:bg-navy-800 hover:text-ink-100",
    outline: "border border-navy-600 text-ink-100 hover:border-accent hover:text-white",
  };
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick} className={clsx("inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed", v[variant], className)}>
      {children}
    </button>
  );
}

export function Tabs<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode }>; className?: string }) {
  return (
    <div className={clsx("inline-flex rounded-xl border border-navy-600 bg-navy-900 p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={clsx("rounded-lg px-3 py-1.5 text-sm font-medium transition", value === o.value ? "bg-accent text-white shadow" : "text-ink-300 hover:text-ink-100")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-ink-400">
      <Loader2 className="h-4 w-4 animate-spin" /> {label ?? "Loading…"}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-navy-600 p-6 text-center text-sm text-ink-400">
      <p className="font-medium text-ink-300">{title}</p>
      {children && <div className="mt-1">{children}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-16 backdrop-blur-sm" onClick={onClose}>
      <div className={clsx("card w-full p-5", wide ? "max-w-5xl" : "max-w-2xl")} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-ink-400 hover:bg-navy-700 hover:text-white" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Stat({ label, value, hint, tone = "blue" }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "blue" | "green" | "amber" | "red" }) {
  const bar: Record<string, string> = { blue: "bg-accent", green: "bg-success", amber: "bg-warn", red: "bg-danger" };
  return (
    <div className="card relative overflow-hidden p-4">
      <span className={clsx("absolute left-0 top-0 h-full w-1", bar[tone])} />
      <p className="text-xs font-medium uppercase tracking-wide text-ink-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-400">{hint}</p>}
    </div>
  );
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && typeof window !== "undefined") {
    // Plain helper outside React, so a router is not available here.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  }
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body as T;
}
