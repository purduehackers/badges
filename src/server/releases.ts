import { z } from "zod";

const repository = "purduehackers/badge-designs";
const entry = z.object({ path: z.string(), type: z.string() });

async function github(path: string) {
  const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
    headers: { Accept: "application/vnd.github+json" },
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    throw new Error("Could not read the published badge files. Try local files instead.");
  return response.json();
}

export async function publishedReleases() {
  const commit = z
    .object({ sha: z.string().regex(/^[a-f0-9]{40}$/) })
    .parse(await github("commits/main"));
  const tree = z
    .object({ tree: z.array(entry), truncated: z.boolean() })
    .parse(await github(`git/trees/${commit.sha}?recursive=1`));
  if (tree.truncated)
    throw new Error("The published file list is incomplete. Use local files instead.");
  const previewFiles = new Map<string, Record<string, string>>();
  const raw = (path: string) =>
    `https://raw.githubusercontent.com/${repository}/${commit.sha}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const releases = new Map<string, { name: string; url: string }[]>();
  for (const item of tree.tree) {
    const preview = /^badges\/([^/]+)\/finish-(\d+)\.webp$/.exec(item.path);
    if (item.type === "blob" && preview) {
      const [, version, index] = preview;
      const images = previewFiles.get(version) ?? {};
      images[index] = raw(item.path);
      previewFiles.set(version, images);
      continue;
    }
    const match = /^badges\/([^/]+)\/([^/]+\.svg)$/.exec(item.path);
    if (item.type !== "blob" || !match) continue;
    const [, version, name] = match;
    if (name !== "stamp.svg" && !/^\d+(?:\.\d+)?x\d+(?:\.\d+)?-/.test(name)) continue;
    const files = releases.get(version) ?? [];
    files.push({
      name,
      url: raw(item.path),
    });
    releases.set(version, files);
  }
  return {
    revision: commit.sha,
    releases: [...releases]
      .filter(
        ([version, files]) =>
          version !== "0.0" &&
          /^\d+\.\d+$/.test(version) &&
          files.some((file) => file.name !== "stamp.svg"),
      )
      .map(([version, files]) => {
        const asset = (name: string) => {
          const path = `badges/${version}/${name}`;
          return tree.tree.some((item) => item.type === "blob" && item.path === path)
            ? raw(path)
            : undefined;
        };
        return {
          version,
          files,
          badge: asset("badge.svg"),
          badgeImage: asset("badge.png"),
          finishImages: previewFiles.get(version),
          stampImage: asset("stamp.png"),
          metadata: asset("metadata.json"),
        };
      })
      .sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true })),
  };
}
