import type { Metadata } from "next";
import Link from "next/link";

const title = "How to design a Hack Night badge and stamp | Purdue Hackers";
const description =
  "Make an acrylic badge and a matching passport stamp for Hack Night. Download two editable SVG examples, check the cut line and preview different materials.";
const url = "https://badges.purduehackers.com/how-to-design-a-badge";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, type: "article", siteName: "Purdue Hackers" },
};

const samples = [
  { file: "/practice-badge.svg", label: "Badge", alt: "Black lightning bolt and two stars inside a red cut line" },
  { file: "/practice-stamp.svg", label: "Stamp", alt: "The same bolt and stars left clear in a black field, surrounded by a red cut line" },
];

export default function BadgeGuide() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-12 text-[1.08rem] leading-relaxed text-neutral-200 sm:px-10 sm:py-20 [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-amber-300 [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-4 [&_a:focus-visible]:outline-amber-300 [&_h2]:mb-4 [&_h2]:mt-12 [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:leading-tight [&_p]:my-4">
      <nav aria-label="Breadcrumb" className="font-mono text-sm text-neutral-400">
        <a href="https://www.purduehackers.com/">Purdue Hackers</a> / <Link href="/">Badge Renderer</Link>
      </nav>
      <h1 className="mt-8 text-4xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
        How to design a Hack Night badge and stamp
      </h1>
      <p>
        Make two SVG files. One becomes a laser-cut acrylic badge and the other makes the stamp
        for a <a href="https://blog.purduehackers.com/posts/papers-please">Purdue Hackers passport</a>.
        The same drawing can do both jobs, but the colors mean different things.
      </p>
      <div className="my-8 grid grid-cols-2 gap-4">
        {samples.map(({ file, label, alt }) => (
          <figure key={file}>
            <img src={file} alt={alt} width={256} height={256} className="w-full rounded-lg bg-neutral-100 p-4 sm:p-8" />
            <figcaption className="mt-3 text-base"><a href={file} download>{label} SVG ↓</a></figcaption>
          </figure>
        ))}
      </div>
      <p>
        Download the practice files and open them in a vector editor, or{" "}
        <a href="/?badge=/practice-badge.svg">preview the badge in 3D</a>.
        The red line marks the edge. The bolt is black on the badge and clear on the stamp.
      </p>

      <h2>Draw the badge</h2>
      <ol className="ml-6 list-decimal space-y-3">
        <li>Start with a simple silhouette. For a real Hack Night, add the event number and date. Keep an editable copy before turning text into paths.</li>
        <li>Use solid black fills for the areas you want engraved. White leaves the acrylic alone. Turn the strokes in the artwork into filled paths.</li>
        <li>Draw one closed path around the outside. Give it a pure red stroke (<code>#FF0000</code>) and no fill. Keep this line as a stroke. Check for crossings and duplicate outlines.</li>
        <li>Export a plain SVG. Remove linked images, embedded photos and effects that depend on the editor.</li>
      </ol>

      <h2 id="stamp">Why does the stamp look backwards?</h2>
      <p>
        On the stamp, black marks rubber that gets removed. The rubber left behind carries the ink.
        To put a dark bolt on paper, leave the bolt clear and make the area around it black.
        Simplify little details that would run together in ink.
      </p>
      <p>
        Use black and white for the stamp artwork and keep the red outside path. Send the design
        to the Purdue Hackers badge workflow in its normal reading direction. The service mirrors
        the cutting export. If you flip the source too, lettering will come out backwards.
      </p>

      <h2>Check the files before handing them off</h2>
      <p>
        Drop the badge SVG into the <Link href="/">renderer</Link>. Look at the flat drawing, then
        switch between acrylic colors. Can you read the date? Are any parts of the outline held
        together by a very thin bridge? Try viewing the design at the size you plan to wear it.
      </p>
      <p>
        The renderer previews the badge. In the{" "}
        <a href="https://github.com/purduehackers/badges/blob/main/docs/workflow.md">design workflow</a>,
        review both the acrylic preview and the simulated stamp impression. Confirming the pair
        leaves the quantity and cutting sheets to the person making the badges.
      </p>
      <p>
        For inspiration, see <a href="https://blog.purduehackers.com/posts/the-best-badge">how we designed a badge</a>{" "}
        and browse <a href="https://github.com/purduehackers/badge-designs">past designs</a>.
        You can see the finished badges at <a href="https://events.purduehackers.com/hack-night">Hack Night</a>.
      </p>
    </main>
  );
}
