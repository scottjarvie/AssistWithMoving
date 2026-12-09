// @vitest-environment node
import { describe, expect, it } from "vitest";

import { transportLimits } from "../../shared/media-limits.mjs";
import * as httpModule from "../../convex/http";
import * as directImageUploadModule from "../../convex/lib/directImageUpload";
import * as restApiActionsModule from "../../convex/restApiActions";
import { imageDimensions as mediaStorageImageDimensions } from "../../convex/lib/mediaStorage";

function makePng(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function makeJpeg(
  width: number,
  height: number,
  { sofMarker = 0xc0, withAppSegment = false, fillBytes = 1 } = {},
) {
  const chunks: number[] = [0xff, 0xd8];
  if (withAppSegment) {
    chunks.push(0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66);
  }
  for (let i = 0; i < fillBytes; i += 1) chunks.push(0xff);
  chunks.push(
    sofMarker,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0xff,
    0xd9,
  );
  return new Uint8Array(chunks);
}

function makeWebpVp8x(width: number, height: number) {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from("RIFF", "ascii"), 0);
  bytes.set(Buffer.from("WEBP", "ascii"), 8);
  bytes.set(Buffer.from("VP8X", "ascii"), 12);
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

function makeWebpVp8(width: number, height: number) {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from("RIFF", "ascii"), 0);
  bytes.set(Buffer.from("WEBP", "ascii"), 8);
  bytes.set(Buffer.from("VP8 ", "ascii"), 12);
  bytes[26] = width & 0xff;
  bytes[27] = (width >> 8) & 0x3f;
  bytes[28] = height & 0xff;
  bytes[29] = (height >> 8) & 0x3f;
  return bytes;
}

function makeWebpVp8l(width: number, height: number) {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from("RIFF", "ascii"), 0);
  bytes.set(Buffer.from("WEBP", "ascii"), 8);
  bytes.set(Buffer.from("VP8L", "ascii"), 12);
  bytes[20] = 0x2f;
  const bits = ((height - 1) << 14) | (width - 1);
  bytes[21] = bits & 0xff;
  bytes[22] = (bits >> 8) & 0xff;
  bytes[23] = (bits >> 16) & 0xff;
  bytes[24] = (bits >> 24) & 0xff;
  return bytes;
}

const pngFixture = makePng(640, 480);
const jpegBaselineFixture = makeJpeg(1024, 768);
const jpegProgressiveFixture = makeJpeg(800, 600, {
  sofMarker: 0xc2,
  withAppSegment: true,
  fillBytes: 3,
});
const webpVp8xFixture = makeWebpVp8x(1920, 1080);
const webpVp8Fixture = makeWebpVp8(320, 240);
const webpVp8lFixture = makeWebpVp8l(512, 384);

// High-bit bytes whose low 7 bits match "RIFF....WEBP" (0x80 | ascii).
const highBitWebpLookalike = new Uint8Array([
  0xd2, 0xc9, 0xc6, 0xc6, 0x00, 0x00, 0x00, 0x00, 0xd7, 0xc5, 0xc2, 0xd0,
]);

function captureOutcome<T>(fn: () => T) {
  try {
    const value = fn();
    return {
      ok: true as const,
      value,
    };
  } catch (error) {
    return {
      ok: false as const,
      name: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

describe("Step 12/13: image-byte helpers and per-door parity pin", () => {
  it("pins registered Convex function exports on restApiActions and zero registrations on directImageUpload", () => {
    const collectRegistered = (mod: Record<string, unknown>, moduleName: string) =>
      Object.entries(mod).flatMap(([name, value]) => {
        if (
          value == null ||
          (typeof value !== "object" && typeof value !== "function")
        ) {
          return [];
        }
        const candidate = value as {
          isInternal?: boolean;
          isPublic?: boolean;
          isAction?: boolean;
          isMutation?: boolean;
          isQuery?: boolean;
          exportArgs?: () => string;
        };
        if (!candidate.isInternal && !candidate.isPublic) return [];
        return [
          {
            name: `${moduleName}:${name}`,
            visibility: candidate.isInternal ? "internal" : "public",
            kind: candidate.isAction
              ? "action"
              : candidate.isMutation
                ? "mutation"
                : candidate.isQuery
                  ? "query"
                  : "unknown",
            args: candidate.exportArgs ? JSON.parse(candidate.exportArgs()) : null,
          },
        ];
      });

    expect(collectRegistered(restApiActionsModule, "restApiActions")).toEqual([
      {
        name: "restApiActions:handle",
        visibility: "internal",
        kind: "action",
        args: expect.objectContaining({ type: "object" }),
      },
    ]);
    expect(collectRegistered(directImageUploadModule, "lib/directImageUpload")).toEqual([]);
    expect(collectRegistered(httpModule, "http")).toEqual([]);
    expect(typeof httpModule.createLegacyGrantGate).toBe("function");
    expect(httpModule.default).toBeDefined();
  });

  it("pins imageDimensions across PNG, JPEG, WebP and invalid inputs between direct upload and mediaStorage", () => {
    const cases: Array<[string, Uint8Array, string, { width: number; height: number } | null]> = [
      ["valid PNG", pngFixture, "image/png", { width: 640, height: 480 }],
      ["truncated PNG", pngFixture.slice(0, 23), "image/png", null],
      ["bad PNG magic", new Uint8Array(24), "image/png", null],
      ["valid JPEG SOF0", jpegBaselineFixture, "image/jpeg", { width: 1024, height: 768 }],
      ["valid JPEG APP1 + fill + SOF2", jpegProgressiveFixture, "image/jpeg", { width: 800, height: 600 }],
      ["JPEG with only SOI+EOI", new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), "image/jpeg", null],
      ["JPEG truncated segment", new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x01]), "image/jpeg", null],
      ["JPEG invalid segment length < 2", new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x01]), "image/jpeg", null],
      ["valid WebP VP8X", webpVp8xFixture, "image/webp", { width: 1920, height: 1080 }],
      ["valid WebP VP8 lossy", webpVp8Fixture, "image/webp", { width: 320, height: 240 }],
      ["valid WebP VP8L lossless", webpVp8lFixture, "image/webp", { width: 512, height: 384 }],
      ["WebP VP8L missing 0x2f signature", (() => { const copy = webpVp8lFixture.slice(); copy[20] = 0x00; return copy; })(), "image/webp", null],
      ["truncated WebP", webpVp8xFixture.slice(0, 29), "image/webp", null],
      ["unsupported MIME", pngFixture, "image/gif", null],
      ["empty bytes", new Uint8Array(0), "image/png", null],
    ];

    expect(directImageUploadModule.imageDimensions).toBe(mediaStorageImageDimensions);
    for (const [label, bytes, mimeType, expected] of cases) {
      expect(directImageUploadModule.imageDimensions(bytes, mimeType), `${label} (direct upload)`).toEqual(expected);
      expect(mediaStorageImageDimensions(bytes, mimeType), `${label} (mediaStorage)`).toEqual(expected);
    }
  });

  it("pins shared filename MIME inference and header MIME normalization across both doors", () => {
    const filenames: Array<[string | undefined, string | undefined]> = [
      ["photo.jpg", "image/jpeg"],
      ["photo.JPEG", "image/jpeg"],
      ["/nested/path/frame.png", "image/png"],
      ["scan.WebP", "image/webp"],
      ["photo.gif", undefined],
      ["voice.mp3", undefined],
      ["png", "image/png"],
      ["no-extension", undefined],
      ["", undefined],
      [undefined, undefined],
    ];
    for (const [filename, expected] of filenames) {
      expect(directImageUploadModule.mimeTypeForImageFilename(filename), `shared:${String(filename)}`).toBe(expected);
    }

    const headers: Array<[string | null | undefined, string | undefined]> = [
      ["image/png", "image/png"],
      ["  IMAGE/JPEG; charset=utf-8  ", "image/jpeg"],
      ["image/webp;boundary=abc", "image/webp"],
      [";charset=utf-8", undefined],
      ["   ", undefined],
      ["", undefined],
      [null, undefined],
      [undefined, undefined],
    ];
    for (const [header, expected] of headers) {
      expect(directImageUploadModule.normalizeImageHeaderMimeType(header), `shared:${String(header)}`).toBe(expected);
    }
  });

  it("pins MIME sniffing parity and preserves the high-bit ASCII per-door difference", () => {
    const sharedCases: Array<[string, Uint8Array, string | undefined]> = [
      ["valid PNG", pngFixture, "image/png"],
      ["short 4-byte PNG rejected (< 12)", new Uint8Array([0x89, 0x50, 0x4e, 0x47]), undefined],
      ["valid JPEG", jpegBaselineFixture, "image/jpeg"],
      ["3-byte JPEG SOI+0xff", new Uint8Array([0xff, 0xd8, 0xff]), "image/jpeg"],
      ["2-byte JPEG SOI rejected (< 3)", new Uint8Array([0xff, 0xd8]), undefined],
      ["valid WebP VP8X", webpVp8xFixture, "image/webp"],
      ["valid WebP VP8", webpVp8Fixture, "image/webp"],
      ["valid WebP VP8L", webpVp8lFixture, "image/webp"],
      ["short RIFF rejected (< 12)", Buffer.from("RIFF1234WEB", "ascii"), undefined],
      ["RIFF WAVE audio rejected", Buffer.from("RIFF1234WAVE", "ascii"), undefined],
      ["empty bytes", new Uint8Array(0), undefined],
      ["plain text", new TextEncoder().encode("not an image payload"), undefined],
    ];

    for (const [label, bytes, expected] of sharedCases) {
      expect(directImageUploadModule.sniffDirectUploadImageMimeType(bytes), `${label} (direct upload)`).toBe(expected);
      expect(restApiActionsModule.sniffRestActionImageMimeType(Buffer.from(bytes)), `${label} (rest action)`).toBe(expected);
    }

    // Per-door difference: Buffer.toString("ascii") masks bit 7, while String.fromCharCode does not.
    expect(directImageUploadModule.sniffDirectUploadImageMimeType(highBitWebpLookalike)).toBeUndefined();
    expect(restApiActionsModule.sniffRestActionImageMimeType(Buffer.from(highBitWebpLookalike))).toBe("image/webp");
  });

  it("pins base64 decoding, data-URL parsing, invalid inputs, and atob vs Buffer.from differences", () => {
    const fixtures = [
      { label: "PNG", mime: "image/png", bytes: pngFixture },
      { label: "JPEG", mime: "image/jpeg", bytes: jpegBaselineFixture },
      { label: "WebP", mime: "image/webp", bytes: webpVp8xFixture },
    ] as const;

    for (const fixture of fixtures) {
      const base64 = Buffer.from(fixture.bytes).toString("base64");
      const spaced = `${base64.slice(0, 8)}\n  ${base64.slice(8)}`;

      const httpDecoded = directImageUploadModule.decodeDirectUploadBase64Image(spaced);
      const restDecoded = restApiActionsModule.decodeRestActionBase64Image(spaced);
      expect(httpDecoded instanceof Uint8Array && !Buffer.isBuffer(httpDecoded)).toBe(true);
      expect(Buffer.isBuffer(restDecoded)).toBe(true);
      expect([...httpDecoded]).toEqual([...fixture.bytes]);
      expect([...restDecoded]).toEqual([...fixture.bytes]);

      const dataUrl = `DATA:${fixture.mime.toUpperCase()};charset=utf-8;BASE64,${spaced}`;
      const httpParsed = directImageUploadModule.parseDirectUploadImageDataUrl(dataUrl);
      const restParsed = restApiActionsModule.parseRestActionImageDataUrl(dataUrl);
      expect(httpParsed.mimeType).toBe(fixture.mime);
      expect(restParsed.mimeType).toBe(fixture.mime);
      expect([...httpParsed.bytes]).toEqual([...fixture.bytes]);
      expect([...restParsed.bytes]).toEqual([...fixture.bytes]);
    }

    // Data URL with omitted MIME type
    const bareBase64 = Buffer.from(pngFixture).toString("base64");
    expect(directImageUploadModule.parseDirectUploadImageDataUrl(`data:;base64,${bareBase64}`).mimeType).toBeUndefined();
    expect(restApiActionsModule.parseRestActionImageDataUrl(`data:;base64,${bareBase64}`).mimeType).toBeUndefined();

    // Shared invalid base64 / data URL rejections
    for (const badBase64 of ["", "   ", "QQ!!", "===", "QQ===="]) {
      expect(() => directImageUploadModule.decodeDirectUploadBase64Image(badBase64)).toThrow(
        "fileBase64 must contain base64 image data.",
      );
      expect(() => restApiActionsModule.decodeRestActionBase64Image(badBase64)).toThrow(
        "fileBase64 must contain base64 image data.",
      );
    }

    for (const badDataUrl of [
      "",
      "https://example.com/photo.png",
      "data:image/png,raw-not-base64",
      "data:image/png;base64,",
    ]) {
      expect(() => directImageUploadModule.parseDirectUploadImageDataUrl(badDataUrl)).toThrow(
        "dataUrl must be a base64 image data URL.",
      );
      expect(() => restApiActionsModule.parseRestActionImageDataUrl(badDataUrl)).toThrow(
        "dataUrl must be a base64 image data URL.",
      );
    }

    // Per-door difference: malformed base64 lengths/padding accepted leniently by Buffer.from
    // in restApiActions.ts but rejected by atob() in directImageUpload.ts.
    const httpSingleChar = captureOutcome(() => directImageUploadModule.decodeDirectUploadBase64Image("A"));
    const restSingleChar = captureOutcome(() => restApiActionsModule.decodeRestActionBase64Image("A"));
    expect(httpSingleChar).toMatchObject({ ok: false, name: "InvalidCharacterError" });
    expect(restSingleChar.ok).toBe(true);
    if (restSingleChar.ok) expect([...restSingleChar.value]).toEqual([]);

    const httpBadPad = captureOutcome(() => directImageUploadModule.decodeDirectUploadBase64Image("QQ="));
    const restBadPad = captureOutcome(() => restApiActionsModule.decodeRestActionBase64Image("QQ="));
    expect(httpBadPad).toMatchObject({ ok: false, name: "InvalidCharacterError" });
    expect(restBadPad.ok).toBe(true);
    if (restBadPad.ok) expect([...restBadPad.value]).toEqual([0x41]);

    const httpDataUrlBadPad = captureOutcome(() =>
      directImageUploadModule.parseDirectUploadImageDataUrl("data:image/png;base64,QQ="),
    );
    const restDataUrlBadPad = captureOutcome(() =>
      restApiActionsModule.parseRestActionImageDataUrl("data:image/png;base64,QQ="),
    );
    expect(httpDataUrlBadPad).toMatchObject({ ok: false, name: "InvalidCharacterError" });
    expect(restDataUrlBadPad.ok).toBe(true);
    if (restDataUrlBadPad.ok) {
      expect(restDataUrlBadPad.value.mimeType).toBe("image/png");
      expect([...restDataUrlBadPad.value.bytes]).toEqual([0x41]);
    }
  });

  it("pins direct-upload request parsing across raw bytes, multipart, JSON, headers and errors", async () => {
    // Raw binary with query metadata + legacy filename header fallback
    const rawReq = new Request("https://movingmanifest.test/api/v1/photos/upload", {
      method: "POST",
      headers: {
        "content-type": "image/jpeg; charset=binary",
        "x-movingmanifest-file-name": "legacy-box.jpg",
      },
      body: jpegBaselineFixture,
    });
    const rawParsed = await directImageUploadModule.parseDirectImageUploadRequest(rawReq, {
      moveId: "move_1",
      room: "  Kitchen ",
      capturedAt: "1700000000",
      generateAiSuggestions: "yes",
      ignoredField: "drop-me",
    });
    expect(rawParsed).toEqual({
      kind: "binary",
      body: {
        moveId: "move_1",
        room: "Kitchen",
        capturedAt: 1700000000,
        generateAiSuggestions: true,
        fileName: "legacy-box.jpg",
        mimeType: "image/jpeg",
      },
      bytes: jpegBaselineFixture,
      fileName: "legacy-box.jpg",
      mimeType: "image/jpeg",
    });

    // Content-Disposition UTF-8 filename* fallback
    const cdReq = new Request("https://movingmanifest.test/api/v1/photos/upload", {
      method: "POST",
      headers: {
        "content-type": "image/webp",
        "content-disposition": "attachment; filename*=UTF-8''living%20room.webp",
      },
      body: webpVp8xFixture,
    });
    const cdParsed = await directImageUploadModule.parseDirectImageUploadRequest(cdReq, {
      moveId: "move_1",
      generateAiSuggestions: "off",
    });
    expect(cdParsed).toMatchObject({
      kind: "binary",
      fileName: "living room.webp",
      mimeType: "image/webp",
      body: { moveId: "move_1", generateAiSuggestions: false, fileName: "living room.webp" },
    });

    // Multipart form data with explicit file type
    const form = new FormData();
    form.set("moveId", "move_1");
    form.set("caption", "Front view");
    form.set("capturedAt", "not-a-number");
    form.set("photo", new File([pngFixture], "front.png", { type: "image/png" }));
    const multipartReq = new Request("https://movingmanifest.test/api/v1/photos/upload", {
      method: "POST",
      body: form,
    });
    const multipartParsed = await directImageUploadModule.parseDirectImageUploadRequest(multipartReq, {});
    expect(multipartParsed).toMatchObject({
      kind: "binary",
      fileName: "front.png",
      mimeType: "image/png",
      body: {
        moveId: "move_1",
        caption: "Front view",
        fileName: "front.png",
        mimeType: "image/png",
      },
    });
    if (multipartParsed.kind === "binary") {
      expect("capturedAt" in multipartParsed.body).toBe(false);
      expect([...multipartParsed.bytes]).toEqual([...pngFixture]);
    }

    // Multipart form data with application/octet-stream file.type does NOT fall back to sniff
    const octetForm = new FormData();
    octetForm.set("moveId", "move_1");
    octetForm.set("file", new File([pngFixture], "front.bin", { type: "application/octet-stream" }));
    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          body: octetForm,
        }),
        {},
      ),
    ).rejects.toThrow("Direct evidence upload accepts JPEG, PNG, WebP, HEIC, HEIF, or PDF.");

    // JSON sourceUrl passthrough
    const jsonSourceReq = new Request("https://movingmanifest.test/api/v1/photos/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ moveId: "move_1", sourceUrl: "https://example.com/a.jpg" }),
    });
    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(jsonSourceReq, {}),
    ).resolves.toEqual({
      kind: "jsonSourceUrl",
      body: { moveId: "move_1", sourceUrl: "https://example.com/a.jpg" },
    });

    // JSON dataUrl + fileBase64
    const jsonDataUrlReq = new Request("https://movingmanifest.test/api/v1/photos/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveId: "move_1",
        dataUrl: `data:image/png;base64,${Buffer.from(pngFixture).toString("base64")}`,
      }),
    });
    const jsonDataUrlParsed = await directImageUploadModule.parseDirectImageUploadRequest(jsonDataUrlReq, {});
    expect(jsonDataUrlParsed).toMatchObject({
      kind: "binary",
      mimeType: "image/png",
    });

    const jsonBase64Req = new Request("https://movingmanifest.test/api/v1/photos/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        moveId: "move_1",
        fileName: "sofa.webp",
        fileBase64: Buffer.from(webpVp8xFixture).toString("base64"),
      }),
    });
    const jsonBase64Parsed = await directImageUploadModule.parseDirectImageUploadRequest(jsonBase64Req, {});
    expect(jsonBase64Parsed).toMatchObject({
      kind: "binary",
      fileName: "sofa.webp",
      mimeType: "image/webp",
    });

    // Error paths
    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          headers: { "content-type": "image/png" },
          body: new Uint8Array(0),
        }),
        {},
      ),
    ).rejects.toThrow("Image upload body was empty.");

    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          headers: { "content-type": "image/png" },
          body: new Uint8Array(transportLimits.image + 1),
        }),
        {},
      ),
    ).rejects.toThrow(/Images must be under .* for this transport\./);

    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{bad json",
        }),
        {},
      ),
    ).rejects.toThrow("Could not read JSON upload body.");

    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ moveId: "move_1" }),
        }),
        {},
      ),
    ).rejects.toThrow("Provide exactly one of sourceUrl, dataUrl, or fileBase64.");

    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: "hello",
        }),
        {},
      ),
    ).rejects.toThrow(
      "Use raw JPEG, PNG, WebP, HEIC, HEIF, or PDF bytes, multipart form data, or JSON with exactly one of sourceUrl, dataUrl, or fileBase64.",
    );

    const noFileForm = new FormData();
    noFileForm.set("moveId", "move_1");
    await expect(
      directImageUploadModule.parseDirectImageUploadRequest(
        new Request("https://movingmanifest.test/api/v1/photos/upload", {
          method: "POST",
          body: noFileForm,
        }),
        {},
      ),
    ).rejects.toThrow(
      "Multipart photo upload must include exactly one file field named file, image, or photo.",
    );
  });
});
