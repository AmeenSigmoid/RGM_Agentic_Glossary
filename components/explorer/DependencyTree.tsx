"use client";
import clsx from "clsx";
import { ChevronDown, ChevronRight, RefreshCcw } from "lucide-react";
import { useState } from "react";
import type { DependencyNode } from "@/lib/glossary";
import { Badge } from "../ui";

function TreeNode({ node, depth, onOpen }: { node: DependencyNode; depth: number; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(depth < 2);
  const has = node.children.length > 0;
  return (
    <li>
      <div className={clsx("group flex items-center gap-1.5 rounded-md py-1 pr-2", depth === 0 ? "" : "hover:bg-navy-800")} style={{ paddingLeft: depth * 16 }}>
        <button onClick={() => setOpen(!open)} className={clsx("h-4 w-4 text-ink-400", !has && "invisible")} aria-label={open ? "Collapse" : "Expand"}>
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        {depth === 0 ? (
          <span className="text-sm font-semibold">{node.display_name}</span>
        ) : (
          <button onClick={() => onOpen(node.kpi_id)} className="text-left text-sm text-ink-100 hover:text-accent hover:underline">
            {node.display_name}
          </button>
        )}
        <span className="font-mono text-[10px] text-ink-500">{node.key}</span>
        {depth > 0 &&
          node.systems.map((s) => (
            <span key={s} className={clsx("rounded px-1 text-[9px] font-bold", s === "VF" ? "bg-vf/20 text-sky-800" : s === "PROMAX" ? "bg-promax/20 text-violet-800" : "bg-navy-700 text-ink-400")}>{s}</span>
          ))}
        {node.cycle && (
          <Badge tone="amber" title="This field refers back to a field already in this branch; the loop is cut here.">
            <RefreshCcw className="h-3 w-3" /> circular reference
          </Badge>
        )}
        {node.truncated && <Badge tone="muted">more levels…</Badge>}
      </div>
      {open && has && (
        <ul>
          {node.children.map((c) => (
            <TreeNode key={c.kpi_id + depth} node={c} depth={depth + 1} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function DependencyTree({ tree, onOpen }: { tree: DependencyNode | null; onOpen: (id: string) => void }) {
  if (!tree || tree.children.length === 0) {
    return <p className="text-sm text-ink-400">No other KPIs or fields feed this one in the STTM formulas.</p>;
  }
  return (
    <ul className="scroll-thin max-h-[420px] overflow-y-auto">
      <TreeNode node={tree} depth={0} onOpen={onOpen} />
    </ul>
  );
}
