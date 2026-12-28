// Only the normalized stock entries go to the server. Receipts stay in this tab.
export async function extractReceipt(file: File, progress: (text: string) => void) {
  if (!file.size || file.size > 15 * 1024 * 1024) throw Error("Upload a receipt up to 15 MB.");
  if (/\.(txt|csv)$/i.test(file.name)) return { text: await file.text(), scanned: false };
  const base = location.origin + "/receipt-reader/";
  let worker: import("tesseract.js").Worker | undefined;
  async function ocr(source: File | HTMLCanvasElement) {
    if (!worker) {
      const t = await import("tesseract.js");
      worker = await t.createWorker("eng", t.OEM.LSTM_ONLY, {
        workerPath: base + "worker.min.js",
        corePath: base + "core.js",
        langPath: base.slice(0, -1),
        workerBlobURL: false,
        logger: (m) =>
          progress(
            m.status === "recognizing text"
              ? "Reading text · " + Math.round(100 * m.progress) + "%"
              : "Preparing text recognition…",
          ),
      });
    }
    return (await worker.recognize(source)).data.text;
  }
  try {
    if (!/\.pdf$/i.test(file.name)) {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name))
        throw Error("Choose a PDF, JPG, PNG, WebP, TXT or CSV.");
      return { text: await ocr(file), scanned: true };
    }
    const pdf = await import("pdfjs-dist");
    pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
    const job = pdf.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      useSystemFonts: true,
      isEvalSupported: false,
    } as Parameters<typeof pdf.getDocument>[0]);
    try {
      const doc = await job.promise;
      if (doc.numPages > 12) throw Error("Upload up to 12 receipt pages.");
      let scanned = false;
      const pages: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        progress("Reading page " + i + " of " + doc.numPages);
        const page = await doc.getPage(i);
        const { items } = await page.getTextContent();
        const rows = new Map<number, { x: number; text: string }[]>();
        for (const item of items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const [x, y] = item.transform.slice(4);
          const key = [...rows.keys()].find((k) => Math.abs(k - y) < 3) ?? y;
          rows.set(key, [...(rows.get(key) || []), { x, text: item.str }]);
        }
        const text = [...rows.entries()]
          .sort(([a], [b]) => b - a)
          .map(([, r]) =>
            r
              .sort((a, b) => a.x - b.x)
              .map((t) => t.text)
              .join(" "),
          )
          .join("\n");
        if (/acrylic|stamp rubber|plexiglass|perspex/i.test(text)) pages.push(text);
        else {
          const first = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: Math.min(3, 2400 / Math.max(first.width, first.height)),
          });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvas, viewport }).promise;
          pages.push(await ocr(canvas));
          scanned = true;
        }
        page.cleanup();
      }
      return { text: pages.join("\n"), scanned };
    } finally {
      await job.destroy();
    }
  } finally {
    if (worker) await worker.terminate();
  }
}
