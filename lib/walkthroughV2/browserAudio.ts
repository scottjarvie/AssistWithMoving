// assist-walkthrough-v2-browser-audio v2.0.0 sha256:01ce83d21bf97e27b8b2ac4c2a8356d70d8377462f8be6480b880b17227771eb
// Synced from assistwithlife shared/walkthrough-v2/browserAudio.ts. Do not edit here; change it upstream and re-sync.
import { WALKTHROUGH_AUDIO_SAMPLE_RATE, detectSpeechPauses } from "./core";
import { isolateMp4Audio } from "./mp4Audio";

export const WALKTHROUGH_V2_BROWSER_AUDIO_VERSION = "2.0.0";
const MAX_WHOLE_FILE_DECODE = 8 * 1024 * 1024;
const SAMPLE_RATE = WALKTHROUGH_AUDIO_SAMPLE_RATE;

export type SpeechTrack = { blob: Blob; durationSec: number };
export type SpeechResult = { audio: SpeechTrack | null; voicePauseMarksSec: number[]; audioUnavailableReason?: string };

export function unavailableSpeech(reason?: string): SpeechResult {
  return { audio: null, voicePauseMarksSec: [], ...(reason ? { audioUnavailableReason: reason } : {}) };
}

function encodeSpeech(pcm: Float32Array): SpeechResult {
  if (!pcm.length) return unavailableSpeech();
  const bytes = new ArrayBuffer(44 + pcm.length * 2);
  const wav = new DataView(bytes);
  wav.setUint32(0, 0x52494646); // RIFF
  wav.setUint32(4, bytes.byteLength - 8, true);
  wav.setUint32(8, 0x57415645); // WAVE
  wav.setUint32(12, 0x666d7420); // fmt
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true); // linear PCM
  wav.setUint16(22, 1, true); // mono
  wav.setUint32(24, SAMPLE_RATE, true);
  wav.setUint32(28, SAMPLE_RATE * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  wav.setUint32(36, 0x64617461); // data
  wav.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i += 1) {
    const value = Math.max(-1, Math.min(1, pcm[i]));
    wav.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  return {
    audio: { blob: new Blob([bytes], { type: "audio/wav" }), durationSec: pcm.length / SAMPLE_RATE },
    voicePauseMarksSec: detectSpeechPauses(pcm),
  };
}

export async function withAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function decode(file: Blob, durationSec: number, signal?: AbortSignal): Promise<SpeechResult> {
  signal?.throwIfAborted();
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const data = await withAbort(file.arrayBuffer(), signal);
  const audio = await withAbort(context.decodeAudioData(data), signal);
  const limit = Math.min(Math.round(durationSec * SAMPLE_RATE), audio.length);
  const pcm = new Float32Array(limit);
  for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
    const samples = audio.getChannelData(channel);
    for (let i = 0; i < limit; i += 1) pcm[i] += samples[i] / audio.numberOfChannels;
  }
  return encodeSpeech(pcm);
}

/** Play a Blob URL through a muted Web Audio graph while collecting only 16 kHz mono PCM. */
async function decodeStreaming(file: Blob, durationSec: number, signal?: AbortSignal): Promise<SpeechResult> {
  signal?.throwIfAborted();
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  const element = new Audio();
  const url = URL.createObjectURL(file);
  const stop = new AbortController();
  const streamingSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let processor: ScriptProcessorNode | undefined;
  try {
    element.preload = "auto";
    element.src = url;
    // This works without shipping a separate AudioWorklet asset. The processor
    // has a bounded output buffer and never copies encoded media into JS memory.
    const input = context.createMediaElementSource(element);
    processor = context.createScriptProcessor(1024, 1, 1);
    const mute = context.createGain();
    mute.gain.value = 0;
    input.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
    const pcm = new Float32Array(Math.ceil(durationSec * SAMPLE_RATE));
    let written = 0;
    let finish: () => void = () => undefined;
    const ended = new Promise<void>((resolve, reject) => {
      finish = resolve;
      element.onended = () => resolve();
      element.onerror = () => reject(new Error("This browser could not read the audio stream."));
    });
    // Listen before attempting playback. A deadline also covers autoplay blocking
    // and a disconnected audio device.
    timer = setTimeout(() => stop.abort(new Error("Audio stream decoding timed out.")), 8_000);
    const playing = Promise.all([context.resume(), element.play()]).then(() => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(new Error("Audio stream decoding timed out.")), (durationSec + 15) * 1_000);
    });
    let heard = false;
    processor.onaudioprocess = (event) => {
      if (element.paused || element.seeking) return;
      const samples = event.inputBuffer.getChannelData(0).subarray(0, pcm.length - written);
      if (!heard) heard = samples.some((sample) => sample !== 0);
      pcm.set(samples, written);
      written += samples.length;
      if (written >= pcm.length) finish();
    };
    await withAbort(Promise.all([playing, ended]), streamingSignal);
    return heard ? encodeSpeech(pcm.subarray(0, written)) : unavailableSpeech();
  } finally {
    clearTimeout(timer);
    element.onended = null;
    element.onerror = null;
    element.pause();
    element.removeAttribute("src");
    element.load();
    if (processor) {
      processor.onaudioprocess = null;
      processor.disconnect();
    }
    URL.revokeObjectURL(url);
    void context.close().catch(() => undefined);
  }
}

export async function extractWalkthroughSpeech(
  file: Blob, durationSec: number, signal?: AbortSignal,
): Promise<SpeechResult> {
  const track = await isolateMp4Audio(file, signal);
  if (track.kind === "no-audio") return unavailableSpeech();
  const decodable = track.kind === "ready" ? track.blob : file.size <= MAX_WHOLE_FILE_DECODE ? file : undefined;
  if (decodable) {
    try {
      return await decode(decodable, durationSec, signal);
    } catch {
      signal?.throwIfAborted();
    }
  }
  try {
    return await decodeStreaming(track.kind === "ready" ? track.blob : file, durationSec, signal);
  } catch {
    signal?.throwIfAborted();
    return unavailableSpeech("This browser could not read the walkthrough audio.");
  }
}
