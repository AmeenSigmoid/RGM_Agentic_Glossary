export async function GET() {
  return Response.json({ ok: true, service: "rgm-agentic-glossary" }, { headers: { "Cache-Control": "no-store" } });
}
