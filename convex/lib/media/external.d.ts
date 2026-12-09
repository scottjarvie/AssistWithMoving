declare module "heic-decode" {
  type Image = { width: number; height: number; decode(): Promise<{ data: Uint8ClampedArray }> };
  const decode: {
    all(input: { buffer: Uint8Array }): Promise<Image[] & { dispose(): void }>;
  };
  export default decode;
}

declare module "pdfjs-dist/legacy/build/pdf.mjs" {
  export { getDocument } from "pdfjs-dist";
}
