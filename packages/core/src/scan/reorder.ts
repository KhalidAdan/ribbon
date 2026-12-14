import { bytesToRows, rowsToBytes } from "../csv";
import { HEARD_FIELDS, heardFromRows, heardRows, pairingFromRows, pairingRows, PAIRING_FIELDS, TRANSCRIPT_FIELDS, transcriptFromRows, transcriptRows, type Transcript } from "../reading/narration";
import { SAME_MINUTE_MS } from "../reading/transcript";
import { fileStarts, totalDuration } from "../timeline";
import type { AudioFile, Chapter } from "../types";
import { applyCorrections, buildChapters, CORRECTION_HEADERS, correctionsToRows, normalize, rowsToCorrections, type Correction } from "./chapters";
import { bytesToChapters, chaptersToBytes } from "./records";

/**
 * A book whose files change order (`orderFiles`, scan.ts): what Ribbon kept
 * about it by its clock, put where its audio is now.
 *
 * Everything kept about a book's narration is kept in milliseconds from the
 * start of its first file: its transcript, its chapters, the pairings and
 * corrections made by hand. When its files change order, each of those goes
 * with the file it was in: so far into "01 - Minas Tirith" before, so far
 * into it after. Nothing has to be heard or worked out again.
 *
 *     was:  │ 02 ────── │ 03 ─── │ 01 ───▲─ │        ▲ a phrase in 01
 *     now:  │ 01 ───▲─ │ 02 ────── │ 03 ─── │        the same phrase
 *
 * The same files both times: a book with other files is another book
 * (bookid.ts). Pure, but for the records being bytes.
 */
export class Reorder {
  private readonly startsBefore: number[];
  /** How far each file moved along the book, by its place before. */
  private readonly shifts: number[];
  private readonly places: number[];
  private readonly totalMs: number;

  constructor(
    private readonly before: readonly AudioFile[],
    now: readonly AudioFile[],
  ) {
    this.startsBefore = fileStarts(before.map((f) => f.durationMs));
    const startsNow = fileStarts(now.map((f) => f.durationMs));
    const placeNow = new Map(now.map((f, i) => [f.path, i]));
    this.places = before.map((f) => placeNow.get(f.path)!);
    this.shifts = this.places.map((place, i) => startsNow[place]! - this.startsBefore[i]!);
    this.totalMs = totalDuration(now.map((f) => f.durationMs));
  }

  /** A file's place in the book now, by its place before. */
  file(index: number): number {
    return this.places[index] ?? index;
  }

  /** Where a moment of the book is now. */
  ms(at: number): number {
    return moveBy(this.shiftAt(at))(at);
  }

  /**
   * How far the file playing at this moment moved. A moment just before a
   * file starts is that file's start, as another machine counts it: two
   * measure an MP3 a millisecond apart, so a transcript made on one has
   * each file start a few milliseconds early by the other's clock
   * (transcript.ts, `SAME_MINUTE_MS`).
   */
  private shiftAt(at: number): number {
    let file = 0;
    while (file + 1 < this.startsBefore.length && this.startsBefore[file + 1]! <= at + SAME_MINUTE_MS) file++;
    return this.shifts[file] ?? 0;
  }

  chapters(list: readonly Chapter[]): Chapter[] {
    return normalize(
      list.map((c) => {
        const move = moveBy(this.shiftAt(c.startMs));
        return { title: c.title, startMs: move(c.startMs), endMs: Math.min(this.totalMs, move(c.endMs)) };
      }),
    );
  }

  /**
   * Corrections made by hand are steps, each by a chapter's place in the
   * list as it was, which the new order changes. So they become what they
   * came to: the chapters they made, each with its name, where it is now.
   */
  corrections(list: readonly Correction[]): Correction[] {
    if (list.length === 0) return [];
    const made = applyCorrections(buildChapters(this.before), list, this.totalMs, this.before).chapters;
    return [{ op: "clear" }, ...this.chapters(made).map((c): Correction => ({ op: "insert", startMs: c.startMs, title: c.title }))];
  }

  /** Each minute goes with its file, and each phrase with the minute it was heard in, so none is ever parted from its words' times. */
  transcript(t: Transcript): Transcript {
    const minutes = [...t.spans].sort((a, b) => a[0] - b[0]);
    const spans = new Map<number, number>();
    const heardBy = new Map<number, string>();
    for (const [start, end] of minutes) {
      const move = moveBy(this.shiftAt(start));
      spans.set(move(start), move(end));
      const by = t.heardBy.get(start);
      if (by) heardBy.set(move(start), by);
    }
    let minute = 0;
    const said = [...t.said]
      .sort((a, b) => a.startMs - b.startMs)
      .map((phrase) => {
        while (minute + 1 < minutes.length && minutes[minute + 1]![0] <= phrase.startMs) minute++;
        const move = moveBy(this.shiftAt(minutes[minute]?.[0] ?? phrase.startMs));
        return { ...phrase, startMs: move(phrase.startMs), endMs: move(phrase.endMs), ...(phrase.wordMs ? { wordMs: phrase.wordMs.map(move) } : {}) };
      });
    return { spans, heardBy, said: said.sort((a, b) => a.startMs - b.startMs) };
  }

  /** One of a book's records (`records/<kind>.csv`) as it is now; null for a kind that doesn't go by the book's clock, which stays as it is. */
  async record(kind: string, bytes: Uint8Array): Promise<Uint8Array | null> {
    if (kind === "chapters") return chaptersToBytes(this.chapters(await bytesToChapters(bytes)));
    const rows = async () => (await bytesToRows(bytes)).rows;
    if (kind === "corrections") return rowsToBytes(correctionsToRows(this.corrections(rowsToCorrections(await rows()))), CORRECTION_HEADERS);
    if (kind === "aligned") return rowsToBytes(transcriptRows(this.transcript(transcriptFromRows(await rows()))), TRANSCRIPT_FIELDS);
    if (kind === "pairing") return rowsToBytes(pairingRows(pairingFromRows(await rows()).map((f) => ({ ...f, audioMs: f.audioMs === null ? null : this.ms(f.audioMs) }))), PAIRING_FIELDS);
    if (kind === "heard") {
      const { heard, anchors } = heardFromRows(await rows());
      const moved = <T>(moments: ReadonlyMap<number, T>) => new Map([...moments].map(([at, what]) => [this.ms(at), what]));
      return rowsToBytes(heardRows(moved(heard), moved(anchors)), HEARD_FIELDS);
    }
    return null;
  }
}

/** Move a moment this far along the book, and never to before it starts: a file's start a few milliseconds early by another machine's clock is the book's, when that file comes first. */
function moveBy(shift: number): (ms: number) => number {
  return (ms) => Math.max(0, ms + shift);
}
