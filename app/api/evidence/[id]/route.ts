import { errorResponse, requireRole } from "@/lib/server/auth";
import { getIndex } from "@/lib/server/dataset";
import { marketParam, noStore } from "@/lib/server/http";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole("viewer");
    const { id } = await params;
    const { idx } = await getIndex(marketParam(req));
    const ev = idx.evidenceById.get(id);
    if (!ev) return Response.json({ error: "Source row not found." }, { status: 404 });
    // neighbouring rows give context (e.g. the header of the sheet)
    const sheetRows = idx.ds.document_evidence
      .filter((e) => e.document_version_id === ev.document_version_id && e.worksheet === ev.worksheet)
      .sort((a, b) => a.row_number - b.row_number);
    const header = sheetRows.slice(0, 3);
    const around = sheetRows.filter((e) => Math.abs(e.row_number - ev.row_number) <= 2);
    return Response.json({ evidence: ev, header, around }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
