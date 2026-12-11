// assist-walkthrough-v2-mp4-audio v2.0.0 sha256:67a486c18f7d02131c868b9adb022688473648221a4d6973f9ee92c50382544f
// Synced from assistwithlife shared/walkthrough-v2/mp4Audio.ts. Do not edit here; change it upstream and re-sync.
// Read the movie metadata and remux its audio track without reading video samples.
import { WALKTHROUGH_HARD_MAX_SECONDS } from "./core";

export const WALKTHROUGH_V2_MP4_AUDIO_VERSION = "2.0.0";
const MAX_MOOV_BYTES = 8 * 1024 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_CHUNKS = 40_000;

type Box = { type: string; start: number; payload: number; end: number };

function readBox(header: DataView, localStart: number, start: number, limit: number): Box {
  if (header.byteLength - localStart < 8) throw new Error("Incomplete media box.");
  const size = header.getUint32(localStart);
  const type = String.fromCharCode(...new Uint8Array(header.buffer, header.byteOffset + localStart + 4, 4));
  const headerSize = size === 1 ? 16 : 8;
  const length = size === 1 ? Number(header.getBigUint64(localStart + 8)) : size || limit - start;
  const end = start + length;
  if (!Number.isSafeInteger(end) || length < headerSize || end > limit) throw new Error("Invalid media box size.");
  return { type, start, payload: start + headerSize, end };
}

function boxes(view: DataView, start: number, end: number): Box[] {
  const result: Box[] = [];
  while (start < end) {
    if (result.length === 2_048) throw new Error("Too many media boxes.");
    const box = readBox(view, start, start, end);
    result.push(box);
    start = box.end;
  }
  return result;
}

function child(view: DataView, parent: Box, type: string): Box {
  const box = boxes(view, parent.payload, parent.end).find((entry) => entry.type === type);
  if (!box) throw new Error(`Missing ${type} media box.`);
  return box;
}

function header(type: string, length: number): ArrayBuffer {
  const bytes = new ArrayBuffer(8);
  new DataView(bytes).setUint32(0, length);
  new Uint8Array(bytes).set([...type].map((c) => c.charCodeAt(0)), 4);
  return bytes;
}

function uint(view: DataView, box: Box, offset: number): number {
  if (box.payload + offset + 4 > box.end) throw new Error(`Incomplete ${box.type} media box.`);
  return view.getUint32(box.payload + offset);
}

function checkAudioDuration(view: DataView, media: Box, table: Box): void {
  const duration = child(view, media, "mdhd");
  const version = uint(view, duration, 0) >>> 24;
  if (version !== 0 && version !== 1) throw new Error("Unsupported media header.");
  const timescale = uint(view, duration, version === 1 ? 20 : 12);
  const timing = child(view, table, "stts");
  const entries = uint(view, timing, 4);
  if (timing.payload + 8 + entries * 8 !== timing.end || !timescale) throw new Error("Invalid audio timing table.");
  let units = 0;
  let samples = 0;
  for (let i = 0; i < entries; i += 1) {
    const count = uint(view, timing, 8 + i * 8);
    samples += count;
    units += count * uint(view, timing, 12 + i * 8);
  }
  // Audio may extend a little past the movie because of encoder priming or padding.
  if (units / timescale > WALKTHROUGH_HARD_MAX_SECONDS + 2 || samples > 20_000_000) {
    throw new Error("Audio timing exceeds the supported walkthrough length.");
  }
}

type ByteRange = { start: number; end: number };

function relocateAudioChunks(
  view: DataView, table: Box, packedOffset: number, mediaData: readonly Box[],
): { chunks: ByteRange[]; byteLength: number } {
  const offsets = boxes(view, table.payload, table.end).find((box) => box.type === "stco" || box.type === "co64");
  if (!offsets) throw new Error("Missing audio chunk offsets.");
  const offsetBytes = offsets.type === "co64" ? 8 : 4;
  const chunkCount = uint(view, offsets, 4);
  if (chunkCount === 0 || chunkCount > MAX_AUDIO_CHUNKS || offsets.payload + 8 + chunkCount * offsetBytes !== offsets.end) {
    throw new Error("Invalid audio chunk offset table.");
  }

  const mapping = child(view, table, "stsc");
  const entryCount = uint(view, mapping, 4);
  if (!entryCount || entryCount > chunkCount || mapping.payload + 8 + entryCount * 12 !== mapping.end) {
    throw new Error("Invalid audio sample-to-chunk table.");
  }
  const entries = Array.from({ length: entryCount }, (_, i) => ({
    firstChunk: uint(view, mapping, 8 + i * 12),
    samplesPerChunk: uint(view, mapping, 12 + i * 12),
  }));
  if (entries[0].firstChunk !== 1 || entries.some(({ firstChunk, samplesPerChunk }, i) =>
    !samplesPerChunk || firstChunk > chunkCount || (i > 0 && firstChunk <= entries[i - 1].firstChunk))) {
    throw new Error("Invalid audio chunk boundaries.");
  }

  const sizes = child(view, table, "stsz");
  const fixedSize = uint(view, sizes, 4);
  const sampleCount = uint(view, sizes, 8);
  if (!fixedSize && sizes.payload + 12 + sampleCount * 4 !== sizes.end) throw new Error("Invalid audio sample-size table.");

  let entry = 0;
  let sample = 0;
  let byteLength = 0;
  const chunks: ByteRange[] = [];
  for (let chunk = 1; chunk <= chunkCount; chunk += 1) {
    if (entries[entry + 1]?.firstChunk === chunk) entry += 1;
    const { samplesPerChunk } = entries[entry];
    if (sample + samplesPerChunk > sampleCount) throw new Error("Audio sample count does not match its chunks.");
    let length = fixedSize * samplesPerChunk;
    if (!fixedSize) {
      for (let i = sample; i < sample + samplesPerChunk; i += 1) length += uint(view, sizes, 12 + i * 4);
    }
    const offsetAt = offsets.payload + 8 + (chunk - 1) * offsetBytes;
    const start = offsetBytes === 8 ? Number(view.getBigUint64(offsetAt)) : view.getUint32(offsetAt);
    const end = start + length;
    if (!Number.isSafeInteger(end) || !mediaData.some((box) => start >= box.payload && end <= box.end)) {
      throw new Error("Audio samples point outside the media data.");
    }
    if (offsetBytes === 8) view.setBigUint64(offsetAt, BigInt(packedOffset + byteLength));
    else view.setUint32(offsetAt, packedOffset + byteLength);
    byteLength += length;
    if (byteLength > MAX_AUDIO_BYTES) throw new Error("The encoded audio track exceeds the remux budget.");
    const last = chunks.at(-1);
    if (last?.end === start) last.end = end;
    else chunks.push({ start, end });
    sample += samplesPerChunk;
  }
  if (sample !== sampleCount || !byteLength) throw new Error("Audio sample table does not match its chunks.");
  return { chunks, byteLength };
}

type AudioTrackResult = { kind: "ready"; blob: Blob } | { kind: "no-audio" } | { kind: "unsupported" };

/** Handles self-contained, progressive MP4/MOV files with regular audio sample tables. */
export async function isolateMp4Audio(file: Blob, signal?: AbortSignal): Promise<AudioTrackResult> {
  signal?.throwIfAborted();
  try {
    const top: Box[] = [];
    let start = 0;
    while (start < file.size) {
      signal?.throwIfAborted();
      if (top.length === 2_048) return { kind: "unsupported" };
      const bytes = await file.slice(start, start + 16).arrayBuffer();
      const box = readBox(new DataView(bytes), 0, start, file.size);
      top.push(box);
      start = box.end;
    }
    const ftyp = top.find((box) => box.type === "ftyp" && box.end - box.start <= 4096);
    const moov = top.find((box) => box.type === "moov");
    const mediaData = top.filter((box) => box.type === "mdat");
    if (!moov || moov.end - moov.start > MAX_MOOV_BYTES || !mediaData.length || top.some((box) => box.type === "moof")) {
      return { kind: "unsupported" };
    }
    const bytes = await file.slice(moov.payload, moov.end).arrayBuffer();
    signal?.throwIfAborted();
    const view = new DataView(bytes);
    const movie = boxes(view, 0, bytes.byteLength);
    const movieHeader = movie.find((box) => box.type === "mvhd");
    if (!movieHeader) return { kind: "unsupported" };
    const audio = movie.filter((box) => box.type === "trak").map((track) => {
      const media = child(view, track, "mdia");
      const handler = child(view, media, "hdlr");
      return { track, media, isAudio: uint(view, handler, 8) === 0x736f756e }; // 'soun'
    }).find((entry) => entry.isAudio);
    if (!audio) return { kind: "no-audio" };

    const fileType = ftyp ? file.slice(ftyp.start, ftyp.end) : new Blob();
    const { track, media } = audio;
    const movieLength = 8 + (movieHeader.end - movieHeader.start) + (track.end - track.start);
    const table = child(view, child(view, media, "minf"), "stbl");
    checkAudioDuration(view, media, table);
    const { chunks, byteLength } = relocateAudioChunks(view, table, fileType.size + movieLength + 8, mediaData);
    const audioFile = new Blob([
      fileType, header("moov", movieLength), bytes.slice(movieHeader.start, movieHeader.end),
      bytes.slice(track.start, track.end), header("mdat", byteLength + 8),
      ...chunks.map(({ start, end }) => file.slice(start, end)),
    ], { type: "audio/mp4" });
    return { kind: "ready", blob: audioFile };
  } catch {
    signal?.throwIfAborted();
    return { kind: "unsupported" };
  }
}
