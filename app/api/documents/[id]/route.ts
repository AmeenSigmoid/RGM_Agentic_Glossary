import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole("viewer");
    const { id } = await params;
    const sheet = new URL(req.url).searchParams.get("sheet");
    const { idx } = await getIndex(marketParam(req));
    const doc = idx.ds.documents.find((d) => d.id === id);
    if (!doc) return Response.json({ error: "Document not found." }, { status: 404 });
    const versions = idx.ds.document_versions.filter((v) => v.document_id === id);
    const rows = sheet
      ? idx.ds.document_evidence
          .filter((e) => e.document_id === id && e.document_version_id === doc.current_version_id && e.worksheet === sheet)
          .sort((a, b) => a.row_number - b.row_number)
      : [];
    const report = idx.ds.extraction_report as { uninterpreted_rows?: Array<{ document: string }> } | null;
    const conflicts = (idx.ds.conflicts ?? []).filter((c) =>
      c.items.some((i: Record<string, unknown>) => i.document_name === doc.file_name),
    );
    return Response.json(
      {
        document: doc,
        versions,
        rows,
        conflicts,
        uninterpreted: (report?.uninterpreted_rows ?? []).filter((r) => r.document === doc.file_name),
      },
      noStore,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
