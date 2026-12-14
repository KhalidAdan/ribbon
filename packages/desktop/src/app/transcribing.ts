import type { Alignment } from "@ribbon/core/reading/align";
import type { WordAt } from "@ribbon/core/reading/anchors";
import { looped, placeStretch, stretchesOf, untranscribed, withoutLoops, type PlacedPhrase, type Said } from "@ribbon/core/reading/transcript";

/**
 * A book's narration transcribed whole (#152): every minute of it, from the
 * start of its first file to the end of its last, in order, heard by the
 * speech model on a machine with a graphics card and matched to the text as
 * it comes. The same for the book open in the reader and for a server's
 * books transcribed in the background, so a transcript is made one way.
 *
 * A minute that couldn't be heard isn't kept, so it's heard again; one heard
 * to have nothing in it is kept as that, with the model that heard it, so
 * the two are never confused. A transcript is whole when every minute is
 * kept, and only then does the book read along.
 */

/** Minutes heard in one call to the speech model. */
export const MINUTES_PER_CALL = 8;

/** A minute that loops is heard again in two halves this long: cut there, whisper hears what's said. */
const HALF_MS = 30_000;


/** How long one call may take before it's given up on: its eight minutes take seconds on a graphics card, a few minutes at worst while a book plays. */
export const HEARING_DEADLINE_MS = 10 * 60_000;

/** A call to the speech model that never answered (#158): given up on, so the transcribing can start again from what's kept. */
export class HearingStalled extends Error {
  constructor(ms: number) {
    super(`the speech model didn't answer in ${Math.round(ms / 60_000)} minutes`);
  }
}

/** What `asked` answers, or HearingStalled once `ms` go by without an answer. */
export function answerWithin<T>(asked: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new HearingStalled(ms)), ms);
  });
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

/** What a book's transcript is kept in as it grows: the minutes transcribed, which model heard each, every phrase and where it was found. */
export interface TranscriptSoFar {
  spans: Map<number, number>;
  heardBy: Map<number, string>;
  said: PlacedPhrase[];
  aligned: Map<number, number>;
  dirty: boolean;
}

export interface Transcription {
  transcript: TranscriptSoFar;
  /** The book's audio files, each with where it is on this machine. */
  files: readonly { path: string; durationMs: number }[];
  /** The text's words, to find what's heard in. */
  index: readonly WordAt[];
  /** The text paired with the audio as it is now: where to look for each minute's words. */
  alignment: () => Alignment;
  /** Hear clips of the audio, `seconds` long (a minute unless said) from each start: each one's phrases, or null when it couldn't be heard. */
  hear: (clips: { path: string; startMs: number }[], seconds?: number) => Promise<(Said[] | null)[]>;
  /** The model that hears, by its file's name (`ggml-small-q5_1`): kept with each minute. */
  model: string;
  /** Keep what's transcribed so far: called after every few minutes. */
  keep: () => Promise<void>;
  /** How far it has got: minutes transcribed, of all. */
  progress: (done: number, total: number) => void;
  /** Whether to go on: false once the book is closed, or another needs the model. */
  still: () => boolean;
  /** How long a call to hear may take: HEARING_DEADLINE_MS unless given. */
  deadlineMs?: number;
}

/**
 * Transcribe what's left of a book's narration, from the first minute not
 * yet transcribed to the end. `whole` when every minute is; `stopped` when
 * `still` said to stop; `failed` when a whole call's minutes couldn't be
 * heard, rather than going round again (the next try starts where this one
 * stopped). A call that doesn't answer in time throws HearingStalled, with
 * everything before it kept.
 */
export async function transcribeWhole(t: Transcription): Promise<"whole" | "stopped" | "failed"> {
  const total = stretchesOf(t.files).length;
  const { transcript } = t;
  for (;;) {
    const left = untranscribed(t.files, transcript.spans);
    t.progress(total - left.length, total);
    if (left.length === 0) return "whole";
    if (!t.still()) return "stopped";
    const batch = left.slice(0, MINUTES_PER_CALL);
    const said = await answerWithin(
      t.hear(batch.map((x) => ({ path: t.files[x.file]!.path, startMs: x.offset }))),
      t.deadlineMs ?? HEARING_DEADLINE_MS,
    );
    // A minute where whisper heard one line over and over (#165) is heard again in halves; what loops even then is kept once.
    const again = batch.flatMap((x, i) => (said[i] && looped(said[i]!) ? [i] : []));
    if (again.length > 0) {
      const halves = await answerWithin(
        t.hear(again.flatMap((i) => [0, HALF_MS].map((at) => ({ path: t.files[batch[i]!.file]!.path, startMs: batch[i]!.offset + at }))), HALF_MS / 1000),
        t.deadlineMs ?? HEARING_DEADLINE_MS,
      );
      again.forEach((i, k) => {
        const [first, second] = [halves[2 * k], halves[2 * k + 1]];
        said[i] = withoutLoops(first && second ? [...first, ...second] : said[i]!);
      });
    }
    const alignment = t.alignment();
    let heard = 0;
    batch.forEach((x, i) => {
      const phrases = said[i];
      // Couldn't be heard: not kept, so it's heard again.
      if (!phrases) return;
      heard++;
      transcript.spans.set(x.startMs, x.endMs);
      transcript.heardBy.set(x.startMs, t.model);
      transcript.dirty = true;
      // The file's times, as the book's.
      const shift = x.startMs - x.offset;
      const inBook = phrases
        .map((s) => ({ startMs: s.startMs + shift, endMs: s.endMs + shift, words: s.words.trim(), ...(s.wordMs ? { wordMs: s.wordMs.map((w) => w + shift) } : {}) }))
        .filter((s) => s.words);
      if (inBook.length === 0) return;
      const placed = placeStretch(t.index, alignment, x, inBook);
      for (const an of placed.anchors) transcript.aligned.set(an.ms, an.chars);
      transcript.said.push(...placed.said);
    });
    await t.keep();
    if (heard === 0) return "failed";
  }
}

/** A speech model's name, as kept with each minute it heard: its file's name without the extension. */
export function modelName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? path).replace(/\.bin$/i, "");
}
