import type { TranscriptSegment } from "../../../lib/walkthroughV2/core";

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function liveTranscriptSupported() {
  return recognitionConstructor() !== null;
}

/**
 * The browser's own speech recognition, timed against the walkthrough's active
 * clock so each phrase lines up with the frames around it. It is best effort:
 * if the browser stops listening, the recorded audio is still kept.
 */
export function createLiveTranscript(clock: () => number, onChange?: (segments: TranscriptSegment[]) => void) {
  const Constructor = recognitionConstructor();
  const segments: TranscriptSegment[] = [];
  let recognition: Recognition | null = null;
  let listening = false;
  let phraseStart: number | null = null;
  let failed = false;

  function begin() {
    if (!Constructor || failed || listening) return;
    try {
      recognition = new Constructor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US";
      recognition.onresult = (event) => {
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          phraseStart ??= Math.max(0, clock() - 1.5);
          if (!result.isFinal) continue;
          const text = result[0].transcript.trim();
          if (text) {
            segments.push({ startSec: phraseStart, endSec: Math.max(phraseStart, clock()), text });
            onChange?.([...segments]);
          }
          phraseStart = null;
        }
      };
      recognition.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed" || event.error === "audio-capture") failed = true;
      };
      // Browsers end long sessions on their own; keep listening while recording.
      recognition.onend = () => {
        if (listening && !failed) {
          try { recognition?.start(); } catch { failed = true; }
        }
      };
      listening = true;
      recognition.start();
    } catch {
      failed = true;
      listening = false;
    }
  }

  function end() {
    listening = false;
    phraseStart = null;
    try { recognition?.stop(); } catch { /* already stopped */ }
    recognition = null;
  }

  return {
    start: begin,
    pause: end,
    resume: begin,
    stop() { end(); return [...segments]; },
    cancel() { listening = false; try { recognition?.abort(); } catch { /* already stopped */ } recognition = null; },
    get segments() { return [...segments]; },
  };
}
