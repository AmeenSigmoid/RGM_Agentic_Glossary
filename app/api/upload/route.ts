import { env } from "@/lib/server/env";
import { errorResponse, HttpError, requireRole } from "@/lib/server/auth";
import { createJob } from "@/lib/server/jobs";
import { validateUpload } from "@/lib/server/upload-validation";

export async function POST(req: Request) {
  try {
    const s = await requireRole("editor");
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > (env.maxUploadMb + 1) * 1024 * 1024) throw new HttpError(413, `Files must be ${env.maxUploadMb} MB or smaller.`);
    let upload;
    try {
      upload = await validateUpload(await req.formData(), env.maxUploadMb);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : "Invalid upload.");
    }
    try {
      const r = await createJob(upload, s.userId);
      return Response.json(r, { status: 202 });
    } catch (e) {
      throw new HttpError(503, e instanceof Error ? e.message : "Upload failed.");
    }
  } catch (e) {
    return errorResponse(e);
  }
}
