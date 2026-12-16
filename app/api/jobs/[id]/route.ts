import { errorResponse, requireRole } from "@/lib/server/auth";
import { getJob } from "@/lib/server/jobs";
import { noStore } from "@/lib/server/http";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole("viewer");
    const { id } = await params;
    const job = await getJob(id);
    if (!job) return Response.json({ error: "Job not found." }, { status: 404 });
    return Response.json({ job }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
