import { cms, attendance } from "@/server/cms";
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("event");
  if (!id || !/^\d+$/.test(id))
    return Response.json({ error: "Select an event." }, { status: 400 });
  try {
    if (!(await cms.events()).some((e) => e.id === id)) throw Error("Unknown event");
    return Response.json(await attendance(id), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "RSVPs unavailable." }, { status: 503 });
  }
}
