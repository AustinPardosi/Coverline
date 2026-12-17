// The text of a PDF made by @react-pdf/renderer (built-in fonts, Flate streams), for asserting what a document says.
import { inflateSync } from "node:zlib";

export function pdfText(pdf: Buffer): string {
  const raw = pdf.toString("latin1");
  let content = "";
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    try {
      content += inflateSync(pdf.subarray(start, raw.indexOf("endstream", start))).toString("latin1");
    } catch {
      // not a Flate stream (a font or image): no text in it
    }
  }
  // Each text run is a TJ array of hex strings; runs split at line wraps and JSX boundaries, so join them.
  return [...content.matchAll(/\[(.*?)\] TJ/g)].map((tj) => [...tj[1].matchAll(/<([0-9a-f]+)>/gi)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join("")).join("");
}
