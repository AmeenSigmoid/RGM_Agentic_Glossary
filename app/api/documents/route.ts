import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { listJobs } from "@/lib/server/jobs";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
    const market = marketParam(req);
    const { idx } = await getIndex(market);
    const versions = idx.ds.document_versions;
    const docs = idx.ds.documents.map((d) => {
      const vs = versions.filter((v) => v.document_id === d.id);
      const current = vs.find((v) => v.id === d.current_version_id) ?? vs[0] ?? null;
      return {
        ...d,
        versions: vs.map((v) => ({ ...v, sheets: undefined })),
        current: current ? { ...current } : null,
      };
    });
    let jobs: unknown[] = [];
    try {
      jobs = await listJobs(100);
    } catch {
      jobs = [];
    }
    return Response.json({ documents: docs, jobs, report: idx.ds.extraction_report ?? null }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
