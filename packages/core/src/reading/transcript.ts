import { msToText, type Alignment } from "./align";
import { alike, words } from "./openings";
import type { Anchor, WordAt } from "./anchors";

/**
 * Level 2 of read-along (#57): a stretch of the narration, transcribed on
 * this machine phrase by phrase, matched word by word to the text where
 * the pairing expects it. Each phrase that matches well becomes a
 * checkpoint, a few seconds apart, so a sentence maps to the moment it is
 * read. Pure.
 */

/** A phrase heard, with when it is said, in milliseconds of the book. */
export interface Said {
  startMs: number;
  endMs: number;
  words: string;
  /** When each of its words (apart by spaces) starts, when the model said: a word's own time, rather than a guess by its place in the phrase. */
  wordMs?: number[];
}

/** A phrase heard, with where it was found in the text (characters of the reading order), or null when it wasn't. */
export type PlacedPhrase = Said & { chars: number | null };

/** One line heard this many times in a row is whisper looping, not the narrator (#165). */
const LOOP = 4;

/** Whether whisper looped in a minute: the same line, heard as a phrase of its own, at least four times in a row. */
export function looped(phrases: readonly Said[]): boolean {
  let run = 1;
  for (let i = 1; i < phrases.length; i++) {
    run = sameLine(phrases[i]!, phrases[i - 1]!) ? run + 1 : 1;
    if (run >= LOOP) return true;
  }
  return false;
}

/** A minute's phrases with any loop kept once: a line heard over and over never stands for a minute of narration. */
export function withoutLoops(phrases: readonly Said[]): Said[] {
  const out: Said[] = [];
  for (let i = 0; i < phrases.length; ) {
    let j = i + 1;
    while (j < phrases.length && sameLine(phrases[j]!, phrases[i]!)) j++;
    out.push(...(j - i >= LOOP ? [phrases[i]!] : phrases.slice(i, j)));
    i = j;
  }
  return out;
}

function sameLine(a: Said, b: Said): boolean {
  return a.words.trim().toLowerCase() === b.words.trim().toLowerCase();
}

/** The narration is transcribed in stretches this long, by where they start in their file: the same minutes on every device and on the server. */
export const STRETCH_MS = 60_000;
/** How far either side of where the pairing puts a stretch its words are looked for, in characters: about a minute and a half of reading. */
export const STRETCH_SLACK = 2_500;

/** The language whisper is told a narration is in, as two letters: the EPUB's, else the audiobook's tags'; null to let it tell. */
export function narrationLanguage(...said: (string | undefined)[]): string | null {
  return (said.find((l) => l) ?? "").slice(0, 2).toLowerCase() || null;
}

/** A stretch of a book's narration: when it starts and ends in the book, its file, and where in that file it starts. */
export interface Stretch {
  startMs: number;
  endMs: number;
  file: number;
  offset: number;
}

/**
 * How far apart two machines may put the start of the same minute. An MP3
 * with no header saying how long it is has its length worked out, and the
 * desktop's reader and the server's ffprobe round that differently: a
 * millisecond a file, so every minute after the first few files starts a few
 * milliseconds apart (#328). Two minutes never start this close together:
 * a file's last stretch is always over a second long.
 */
export const SAME_MINUTE_MS = 500;

/** Whether the minute starting at `startMs` is transcribed, by this machine's count of the book or another's. */
export function hasMinute(spans: ReadonlyMap<number, number>, startMs: number): boolean {
  if (spans.has(startMs)) return true;
  for (const start of spans.keys()) if (Math.abs(start - startMs) <= SAME_MINUTE_MS) return true;
  return false;
}

/** The stretches of a book's narration not yet transcribed, in order: none when its transcript is whole. */
export function untranscribed(files: readonly { durationMs: number }[], spans: ReadonlyMap<number, number>): Stretch[] {
  return stretchesOf(files).filter((x) => !hasMinute(spans, x.startMs));
}

/** Every stretch of a book's narration, a minute each from the start of each file, in order. */
export function stretchesOf(files: readonly { durationMs: number }[]): Stretch[] {
  const out: Stretch[] = [];
  let t = 0;
  files.forEach((f, file) => {
    for (let offset = 0; offset < f.durationMs - 1000; offset += STRETCH_MS) out.push({ startMs: t + offset, endMs: t + Math.min(f.durationMs, offset + STRETCH_MS), file, offset });
    t += f.durationMs;
  });
  return out;
}

/**
 * A transcribed stretch placed in the text: its phrases (in milliseconds
 * of the book) matched word by word around where the pairing puts the
 * stretch, each phrase found starting at its checkpoint, and the
 * checkpoints. Where the apps and the server place what they hear.
 */
export function placeStretch(index: readonly WordAt[], alignment: Alignment, stretch: { startMs: number; endMs: number }, phrases: readonly Said[]): { said: PlacedPhrase[]; anchors: Anchor[] } {
  if (phrases.length === 0) return { said: [], anchors: [] };
  const m = matchTranscript(index, phrases, msToText(alignment, stretch.startMs) - STRETCH_SLACK, msToText(alignment, stretch.endMs) + STRETCH_SLACK);
  const said = phrases.map((p) => {
    const an = m.anchors.find((z) => z.ms >= p.startMs && z.ms < p.endMs);
    return an ? { ...p, startMs: an.ms, chars: an.chars } : { ...p, chars: null };
  });
  return { said, anchors: m.anchors };
}

export interface TranscriptMatch {
  anchors: Anchor[];
  /** Heard words found in the text, and all heard words: how well the stretch matched. */
  matched: number;
  heard: number;
}

const MATCH = 2;
const MISS = -1;
const GAP = -1;
/** Below this share of its words found, a stretch is not the text it was thought to be (credits, a wrong guess). */
const ENOUGH = 0.35;

/** The same word, as heard: alike, checked only for words that could be (the same first letter, about as long), which keeps the search fast. */
function same(a: string, b: string): boolean {
  return a === b || (a[0] === b[0] && Math.abs(a.length - b.length) <= 2 && alike(a, b));
}

/** The first word at or after a character, by binary search. */
function firstAt(index: readonly WordAt[], chars: number): number {
  let lo = 0;
  let hi = index.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (index[mid]!.at < chars) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Match a transcribed stretch to the text between two characters of the
 * reading order: the best local alignment of the heard words with the
 * text's (a narrator skips a heading, whisper mishears a name), then a
 * checkpoint at each phrase whose opening words were found.
 */
export function matchTranscript(index: readonly WordAt[], said: readonly Said[], from: number, to: number): TranscriptMatch {
  // Each word heard, with its own time when the model gave one for each of the phrase's words.
  const heard: { w: string; phrase: number; ms: number | null }[] = [];
  said.forEach((s, phrase) => {
    const tokens = s.words.split(/\s+/).filter(Boolean);
    const timed = s.wordMs?.length === tokens.length ? s.wordMs : null;
    tokens.forEach((token, t) => words(token).forEach((w) => heard.push({ w, phrase, ms: timed ? timed[t]! : null })));
  });
  const lo = firstAt(index, from);
  const hi = Math.max(lo, firstAt(index, to));
  const text = index.slice(lo, hi);
  const n = heard.length;
  const m = text.length;
  if (n === 0 || m === 0) return { anchors: [], matched: 0, heard: n };

  // Smith–Waterman: scores a row at a time, the way back kept for every cell.
  const way = new Uint8Array((n + 1) * (m + 1)); // 1 diagonal, 2 up (a heard word not in the text), 3 left (a text word not heard)
  let prev = new Int32Array(m + 1);
  let cur = new Int32Array(m + 1);
  let best = 0;
  let bi = 0;
  let bj = 0;
  for (let i = 1; i <= n; i++) {
    cur[0] = 0;
    const hw = heard[i - 1]!.w;
    for (let j = 1; j <= m; j++) {
      const d = prev[j - 1]! + (same(hw, text[j - 1]!.w) ? MATCH : MISS);
      const u = prev[j]! + GAP;
      const l = cur[j - 1]! + GAP;
      let v = 0;
      let w = 0;
      if (d > v) (v = d), (w = 1);
      if (u > v) (v = u), (w = 2);
      if (l > v) (v = l), (w = 3);
      cur[j] = v;
      way[i * (m + 1) + j] = w;
      if (v > best) (best = v), (bi = i), (bj = j);
    }
    [prev, cur] = [cur, prev];
  }

  // Back from the best cell: which text word each heard word is.
  const at = new Int32Array(n).fill(-1);
  let matched = 0;
  for (let i = bi, j = bj; i > 0 && j > 0; ) {
    const w = way[i * (m + 1) + j];
    if (w === 1) {
      if (same(heard[i - 1]!.w, text[j - 1]!.w)) {
        at[i - 1] = j - 1;
        matched++;
      }
      i--;
      j--;
    } else if (w === 2) i--;
    else if (w === 3) j--;
    else break;
  }
  if (matched < Math.max(3, n * ENOUGH)) return { anchors: [], matched, heard: n };

  // A checkpoint where each phrase begins, when one of its first three words was found.
  const anchors: Anchor[] = [];
  let i = 0;
  for (let p = 0; p < said.length; p++) {
    const start = i;
    while (i < n && heard[i]!.phrase === p) i++;
    const count = i - start;
    for (let k = 0; k < Math.min(3, count); k++) {
      const j = at[start + k]!;
      if (j < 0) continue;
      const s = said[p]!;
      // A later word of the phrase: its own time, or else its time by its share of the phrase.
      const ms = heard[start + k]!.ms ?? Math.round(s.startMs + ((s.endMs - s.startMs) * k) / Math.max(1, count));
      anchors.push({ ms, chars: text[j]!.at });
      break;
    }
  }
  return { anchors, matched, heard: n };
}
