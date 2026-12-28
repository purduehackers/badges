import { auth, configured } from "@/server/ph-id";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  if (!configured()) return new Response(null, { status: 503 });
  const response = await auth().handler(request);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
