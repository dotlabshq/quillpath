// The platform's health check (Flect probes GET /healthz). Touches nothing else.

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ok: true, service: "quillpath-web" });
}
