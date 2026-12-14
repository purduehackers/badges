import { publishedReleases } from "@/server/releases";

export async function GET() {
  try {
    const { releases } = await publishedReleases();
    return Response.json(releases);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not load published files." },
      { status: 502 },
    );
  }
}
