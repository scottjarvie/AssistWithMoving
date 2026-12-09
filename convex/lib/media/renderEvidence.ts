"use node";

import sharp from "sharp";
import { matchesNewEvidenceSignature, usesServerEvidenceDimensions } from "../mediaStorage";

const maxPixels = 64_000_000;
const maxPdfPages = 30;
const maxPdfText = 100_000;
const pdfCoverSize = 2400;

export async function evidenceImageSource(original: Buffer, mimeType: string) {
  if (!matchesNewEvidenceSignature(original, mimeType)) throw new Error("The original does not match its declared type.");
  if (mimeType === "application/pdf") {
    const { poster, text, width, height } = await renderPdf(original);
    return { image: sharp(poster, { limitInputPixels: maxPixels }), text, width, height };
  }
  if (usesServerEvidenceDimensions(mimeType)) {
    const { default: decode } = await import("heic-decode");
    const images = await decode.all({ buffer: original });
    try {
      const { width, height } = images[0];
      if (!width || !height || width * height > maxPixels) throw new Error("Image dimensions exceed the processing limit.");
      const { data } = await images[0].decode();
      return { image: sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
        raw: { width, height, channels: 4 },
        limitInputPixels: maxPixels,
      }), width, height };
    } finally {
      images.dispose();
    }
  }
  return { image: sharp(original, { failOn: "none" }) };
}

async function renderPdf(original: Buffer) {
  // PDF.js also uses this in its fake worker on Node 20. Install it before
  // loading PDF.js and keep any native implementation supplied by the runtime.
  if (typeof Reflect.get(Promise, "withResolvers") !== "function") {
    Object.defineProperty(Promise, "withResolvers", {
      configurable: true,
      writable: true,
      value: function withResolvers<T>(this: PromiseConstructor) {
        let resolve!: (value: T | PromiseLike<T>) => void;
        let reject!: (reason?: unknown) => void;
        const promise = new this<T>((onResolve, onReject) => {
          resolve = onResolve;
          reject = onReject;
        });
        return { promise, resolve, reject };
      },
    });
  }
  const [{ getDocument }, { createCanvas }] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("@napi-rs/canvas"),
  ]);
  const task = getDocument({
    data: new Uint8Array(original), enableXfa: false, useSystemFonts: true,
    useWasm: false, maxImageSize: maxPixels, canvasMaxAreaInBytes: 64 * 1024 * 1024,
  });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const originalViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(3, pdfCoverSize / Math.max(originalViewport.width, originalViewport.height));
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    const canvas = createCanvas(width, height);
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: "white" }).promise;

    let text = "";
    for (let number = 1; number <= Math.min(document.numPages, maxPdfPages) && text.length < maxPdfText; number++) {
      const current = number === 1 ? page : await document.getPage(number);
      const content = await current.getTextContent();
      for (const item of content.items) {
        if (text.length >= maxPdfText) break;
        if ("str" in item) text += item.str.slice(0, maxPdfText - text.length) + (item.hasEOL ? "\n" : " ");
      }
      text += "\n\n";
      current.cleanup();
    }
    return { poster: canvas.toBuffer("image/png"), width, height, text: text.slice(0, maxPdfText).trim() };
  } finally {
    await task.destroy();
  }
}
