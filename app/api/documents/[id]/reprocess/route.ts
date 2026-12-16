import { errorResponse, requireRole } from "@/lib/server/auth";
import { reprocessDocument } from "@/lib/server/jobs";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await requireRole("editor");
    const { id } = await params;
    const r = await reprocessDocument(id, s.userId);
    return Response.json(r, { status: 202 });
  } catch (e) {
    if (e instanceof Error && !("status" in e)) return Response.json({ error: e.message }, { status: 400 });
    return errorResponse(e);
  }
}
