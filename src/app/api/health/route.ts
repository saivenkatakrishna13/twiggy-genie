// Liveness only. Does not query the database or expose configuration.
export function GET() {
  return Response.json({ status: "ok" });
}
