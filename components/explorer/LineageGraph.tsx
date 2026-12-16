"use client";
import dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import clsx from "clsx";
import { ArrowRight, Info } from "lucide-react";
import { useMemo, useState } from "react";
import type { EvidenceRef, LineageEdge, LineageNode, LineageView } from "@/lib/types";
import { useMarket } from "../MarketContext";
import { SourceRef } from "../EvidenceModal";
import { Badge, Empty, Spinner, SystemBadge, Tabs } from "../ui";
import { useApi } from "../useApi";

const LAYER_STYLE: Record<string, { label: string; ring: string; dot: string }> = {
  source: { label: "Source", ring: "border-slate-500/60", dot: "bg-slate-400" },
  transformation: { label: "Transformation", ring: "border-amber-400/60", dot: "bg-amber-400" },
  silver: { label: "Silver layer", ring: "border-zinc-300/60", dot: "bg-zinc-300" },
  gold: { label: "Gold layer", ring: "border-yellow-400/70", dot: "bg-yellow-400" },
  kpi: { label: "Business KPI", ring: "border-success", dot: "bg-success" },
};

type NodeData = { node: LineageNode; selected: boolean; systems: string[] };
type Def = { source_system: string; mapping?: string | null; comment?: string | null; deprecated?: boolean } & EvidenceRef;
type NodeDetails = EvidenceRef & { table_basis?: string; comment?: string | null; definitions?: Def[] };

function LineageNodeCard({ data }: NodeProps<Node<NodeData>>) {
  const n = data.node;
  const st = LAYER_STYLE[n.node_type] ?? LAYER_STYLE.source;
  return (
    <div className={clsx("w-[220px] rounded-xl border bg-navy-850 px-3 py-2 text-left shadow-lg", st.ring, data.selected && "ring-2 ring-accent")}>
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-navy-600" />
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">
          <span className={clsx("h-1.5 w-1.5 rounded-full", st.dot)} />
          {st.label}
        </span>
        <span className="flex gap-1">
          {data.systems.map((s) => (
            <span key={s} className={clsx("rounded px-1 text-[9px] font-bold", s === "VF" ? "bg-vf/20 text-sky-300" : "bg-promax/20 text-violet-300")}>{s}</span>
          ))}
        </span>
      </div>
      <p className="mt-1 truncate text-[13px] font-semibold text-ink-100" title={n.label}>{n.label}</p>
      {n.node_type === "source_column" && n.source_table && <p className="truncate text-[10px] text-ink-400" title={n.source_table}>{n.source_table.split(".").slice(-1)[0]}</p>}
      {n.node_type === "transformation" && n.transformation && <p className="formula truncate text-[10px] text-amber-200/80" title={n.transformation}>{n.transformation}</p>}
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-navy-600" />
    </div>
  );
}

const nodeTypes = { lineage: LineageNodeCard };

function layout(nodes: LineageNode[], edges: LineageEdge[]) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 18, ranksep: 70, marginx: 10, marginy: 10 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { width: 230, height: 70 });
  for (const e of edges) g.setEdge(e.from_node_id, e.to_node_id);
  dagre.layout(g);
  return new Map(nodes.map((n) => [n.id, g.node(n.id) as { x: number; y: number }]));
}

export function LineageGraph({ kpiId, onOpenKpi }: { kpiId: string; onOpenKpi: (id: string) => void }) {
  const { market } = useMarket();
  const [view, setView] = useState<LineageView>("ALL");
  const { data, error: err } = useApi<{ nodes: LineageNode[]; edges: LineageEdge[]; truncated: boolean }>(`/api/kpis/${kpiId}/lineage?view=${view}&market=${market}`);
  const [selectedState, setSelected] = useState<{ key: string; id: string } | null>(null);
  const graphKey = `${kpiId}|${view}|${market}`;
  const selected = selectedState?.key === graphKey ? selectedState.id : null;

  const { rfNodes, rfEdges } = useMemo(() => {
    if (!data) return { rfNodes: [], rfEdges: [] };
    const pos = layout(data.nodes, data.edges);
    const systemsByNode = new Map<string, Set<string>>();
    for (const e of data.edges) {
      for (const id of [e.from_node_id, e.to_node_id]) {
        if (!systemsByNode.has(id)) systemsByNode.set(id, new Set());
        if (e.source_system === "VF" || e.source_system === "PROMAX") systemsByNode.get(id)!.add(e.source_system);
      }
    }
    const rfNodes: Node<NodeData>[] = data.nodes.map((n) => ({
      id: n.id,
      type: "lineage",
      position: { x: (pos.get(n.id)?.x ?? 0) - 115, y: (pos.get(n.id)?.y ?? 0) - 35 },
      data: { node: n, selected: n.id === selected, systems: [...(systemsByNode.get(n.id) ?? [])].sort() },
    }));
    const rfEdges: Edge[] = data.edges.map((e) => {
      const color = e.source_system === "VF" ? "#38bdf8" : e.source_system === "PROMAX" ? "#a78bfa" : "#61709a";
      return {
        id: e.id,
        source: e.from_node_id,
        target: e.to_node_id,
        animated: e.to_node_id === selected || e.from_node_id === selected,
        style: { stroke: color, strokeWidth: 1.6, opacity: 0.85 },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
      };
    });
    return { rfNodes, rfEdges };
  }, [data, selected]);

  const sel = data?.nodes.find((n) => n.id === selected) ?? null;
  const incoming = data?.edges.filter((e) => e.to_node_id === selected) ?? [];
  const nodeById = new Map((data?.nodes ?? []).map((n) => [n.id, n]));
  const defs = ((sel?.details?.definitions ?? []) as unknown as Def[]).filter((d) => view === "ALL" || d.source_system === view);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={view}
          onChange={setView}
          options={[
            { value: "VF", label: <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-vf" />VF lineage</span> },
            { value: "PROMAX", label: <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-promax" />PROMAX lineage</span> },
            { value: "ALL", label: "Combined" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-400">
          {Object.entries(LAYER_STYLE).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1"><span className={clsx("h-2 w-2 rounded-full", v.dot)} />{v.label}</span>
          ))}
        </div>
      </div>
      {view === "ALL" && (
        <p className="text-xs text-ink-400">
          Combined view draws both paths side by side. Blue arrows are VF transformations and purple arrows are PROMAX transformations; they are never merged into one formula.
        </p>
      )}
      {err && <p className="text-sm text-red-300">{err}</p>}
      {!data && !err && <Spinner label="Building lineage…" />}
      {data && data.nodes.length <= 1 && <Empty title={`No ${view === "ALL" ? "" : view + " "}lineage documented for this field.`}>The STTM does not map this field from a {view === "ALL" ? "source" : view} source.</Empty>}
      {data && data.nodes.length > 1 && (
        <div className="grid gap-3 xl:grid-cols-[1fr_320px]">
          <div className="h-[520px] overflow-hidden rounded-xl border border-navy-700 bg-navy-950">
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={nodeTypes}
              fitView
              minZoom={0.15}
              onNodeClick={(_, n) => setSelected({ key: graphKey, id: n.id })}
              onPaneClick={() => setSelected(null)}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#1a2b5c" gap={22} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeColor={(n) => (n.data as NodeData).node.node_type === "kpi" ? "#22c55e" : "#253a75"} />
            </ReactFlow>
          </div>
          <div className="card scroll-thin max-h-[520px] overflow-y-auto p-4 text-sm">
            {!sel ? (
              <div className="flex items-start gap-2 text-ink-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <p>Click any node to inspect its source system, tables, columns, transformation and the STTM row that defines it.{data.truncated ? " This graph was truncated for readability." : ""}</p>
              </div>
            ) : (
              <NodeInspector node={sel} defs={defs} incoming={incoming} nodeById={nodeById} onOpenKpi={onOpenKpi} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-2 border-b border-navy-800 py-1.5 text-xs">
      <span className="text-ink-400">{label}</span>
      <span className={clsx("break-words text-ink-100", mono && "formula")}>{value ?? <span className="text-ink-500">Not stated in STTM</span>}</span>
    </div>
  );
}

function NodeInspector({ node, defs, incoming, nodeById, onOpenKpi }: { node: LineageNode; defs: Array<Def>; incoming: LineageEdge[]; nodeById: Map<string, LineageNode>; onOpenKpi: (id: string) => void }) {
  const d = node.details as NodeDetails;
  const layer = LAYER_STYLE[node.node_type]?.label ?? node.layer;
  const systems = [...new Set([node.source_system, ...incoming.map((e) => e.source_system), ...defs.map((x) => x.source_system)].filter(Boolean))] as string[];
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[11px] uppercase tracking-wide text-ink-400">{layer}</p>
        <p className="font-semibold">{node.label}</p>
        <div className="mt-1 flex flex-wrap gap-1">{systems.map((s) => <SystemBadge key={s} system={s} />)}</div>
      </div>
      <div>
        <Row label="Source system" value={systems.join(", ") || null} />
        <Row label="Source table" value={node.source_table} mono />
        <Row label="Source column" value={node.source_column} mono />
        <Row label="Transformation" value={node.transformation ?? (incoming.length ? null : null)} mono />
        <Row label="Target table" value={node.target_table} mono />
        <Row label="Target column" value={node.target_column} mono />
        <Row label="Data layer" value={layer} />
        {d?.document_name && (
          <>
            <Row label="Document" value={d.document_name} />
            <Row label="Worksheet" value={d.worksheet} />
            <Row label="Row" value={d.row_number} />
          </>
        )}
        {d?.table_basis && <Row label="Table basis" value={d.table_basis} />}
        {d?.comment && <Row label="STTM comment" value={d.comment} />}
      </div>
      {d?.document_name && <SourceRef source={d} />}
      {defs.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">STTM definition by source</p>
          {defs.map((x, i) => (
            <div key={i} className="rounded-lg border border-navy-700 p-2 text-xs">
              <div className="mb-1 flex items-center gap-2">
                <SystemBadge system={x.source_system} />
                {x.deprecated && <Badge tone="amber">Superseded sheet</Badge>}
              </div>
              <p><span className="text-ink-400">Mapping: </span><span className="formula">{x.mapping ?? "—"}</span></p>
              {x.comment && <p className="mt-0.5"><span className="text-ink-400">Logic: </span><span className="formula">{x.comment}</span></p>}
              <div className="mt-1"><SourceRef source={x} /></div>
            </div>
          ))}
        </div>
      )}
      {incoming.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">Fed by</p>
          {incoming.map((e) => (
            <div key={e.id} className="flex items-start gap-1 text-xs">
              <SystemBadge system={e.source_system} />
              <ArrowRight className="mt-0.5 h-3 w-3 shrink-0 text-ink-500" />
              <span className="break-all">{nodeById.get(e.from_node_id)?.label}</span>
              <span className="text-ink-500">({e.relation.replace(/_/g, " ")})</span>
            </div>
          ))}
        </div>
      )}
      {node.kpi_id && (
        <button onClick={() => onOpenKpi(node.kpi_id!)} className="text-xs font-medium text-accent hover:underline">
          Open this field in the KPI Explorer →
        </button>
      )}
    </div>
  );
}
