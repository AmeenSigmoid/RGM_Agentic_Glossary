import { errorResponse, requireRole } from "@/lib/server/auth";
import { listJobs } from "@/lib/server/jobs";
import { noStore } from "@/lib/server/http";

export async function GET() {
  try {
    await requireRole("viewer");
    return Response.json({ jobs: await listJobs(50) }, noStore);
  } catch (e) {
    return errorResponse(e);
  }
}
