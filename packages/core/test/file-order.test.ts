import { describe, expect, it } from "vitest";
import { bytesToRows, rowsToBytes } from "@ribbon/core/csv";
import { TRANSCRIPT_FIELDS, transcriptFromRows, transcriptRows, type Transcript } from "@ribbon/core/reading/narration";
import { untranscribed } from "@ribbon/core/reading/transcript";
import { applyCorrections, buildChapters, type Correction } from "@ribbon/core/scan/chapters";
import { Reorder } from "@ribbon/core/scan/reorder";
import { orderFiles } from "@ribbon/core/scan/scan";
import type { AudioFile } from "@ribbon/core/types";

const file = (path: string, disc: number, track: number, durationMs = 60_000, part = ""): AudioFile => ({
  path,
  order: 0,
  durationMs,
  sizeBytes: 1,
  mtimeMs: 0,
  title: path.slice(path.lastIndexOf("/") + 1).replace(/^\d+ - |\.mp3$/g, ""),
  part,
  partAuthor: "",
  disc,
  track,
  hasCover: false,
  coverFile: "",
  chapters: [],
  chaptersProbed: true,
});

const ordered = (files: AudioFile[]) => {
  const now = files.map((f) => ({ ...f }));
  orderFiles(now);
  return now;
};
/** The numbers the files' names start with, in the order they play. */
const numbers = (files: AudioFile[]) => ordered(files).map((f) => Number(f.path.slice(f.path.lastIndexOf("/") + 1).match(/^\d+/)![0]));
const upTo = (n: number, from = 1) => Array.from({ length: n - from + 1 }, (_, i) => from + i);
const named = (n: number, name = "Chapter") => `Book/${String(n).padStart(2, "0")} - ${name}.mp3`;

describe("the order a book's files play in", () => {
  it("is the names' where the tags keep the disc numbers of several releases", () => {
    // The Return of the King as tagged: right tracks, and discs 1, 2, 5 and 6 of other sets.
    const disc = (n: number) => (n === 1 ? 5 : n === 19 ? 6 : n >= 12 ? 2 : 1);
    expect(numbers(upTo(19).map((n) => file(named(n), disc(n), n)))).toEqual(upTo(19));
    // The Two Towers as tagged: its discs jumbled, and one track wrong too.
    const jumbled = (n: number) => ([2, 4, 6, 7, 9, 10, 15].includes(n) ? 3 : [16, 17, 18, 19, 21].includes(n) ? 4 : 1);
    expect(numbers(upTo(21).map((n) => file(named(n), jumbled(n), n === 15 ? 5 : n)))).toEqual(upTo(21));
  });

  it("starts with the intro named 00, whose track is no track at all", () => {
    expect(numbers(upTo(27, 0).map((n) => file(named(n), 1, n)))).toEqual(upTo(27, 0));
  });

  it("is the tags' where they count through the book, whatever the names say", () => {
    // Five files numbered backwards, with tracks 1 to 5 the right way.
    expect(numbers(upTo(5).map((n) => file(named(n), 1, 6 - n)))).toEqual([5, 4, 3, 2, 1]);
    // Two discs, each counted from 1, in one folder; and two counted on from one to the next.
    const restarting = [file("Book/1-01 a.mp3", 1, 1), file("Book/1-02 b.mp3", 1, 2), file("Book/2-01 c.mp3", 2, 1), file("Book/2-02 d.mp3", 2, 2)];
    expect(ordered([...restarting].reverse()).map((f) => f.path)).toEqual(restarting.map((f) => f.path));
    expect(numbers(upTo(22).map((n) => file(named(n), n > 11 ? 2 : 1, n)))).toEqual(upTo(22));
  });

  it("is the tags' where the names don't put the book in order either", () => {
    // The same numbers on each disc, with a track missing: no number is a file's own.
    const twice = [file("Book/01 a.mp3", 1, 1), file("Book/03 b.mp3", 1, 3), file("Book/01 c.mp3", 2, 1)];
    expect(ordered([...twice].reverse()).map((f) => f.path)).toEqual(twice.map((f) => f.path));
    // A folder for each disc: a number in one says nothing of the other.
    const folders = [file("Book/CD1/05 a.mp3", 1, 5), file("Book/CD2/02 b.mp3", 2, 2)];
    expect(ordered([...folders].reverse()).map((f) => f.path)).toEqual(folders.map((f) => f.path));
    // One name without a number.
    const some = [file("Book/02 b.mp3", 1, 2), file("Book/01 c.mp3", 1, 4), file("Book/Epilogue.mp3", 1, 5)];
    expect(ordered([...some].reverse()).map((f) => f.path)).toEqual(some.map((f) => f.path));
  });

  it("is the stories' in an anthology, whatever their files are named", () => {
    const stories = [file("Book/2 First.mp3", 1, 7, 60_000, "First"), file("Book/1 Second.mp3", 2, 3, 60_000, "Second")];
    expect(ordered([...stories].reverse()).map((f) => f.part)).toEqual(["First", "Second"]);
  });
});

/** Three files as tagged: the first says disc 5, so it played last. Their lengths aren't whole minutes, as no file's is. */
const BEFORE = [file(named(2, "The Passing"), 1, 2, 130_000), file(named(3, "The Muster"), 1, 3, 70_500), file(named(1, "Minas Tirith"), 5, 1, 95_250)];
const NOW = ordered(BEFORE);

describe("a book's records when its files change order", () => {
  it("moves each chapter with its file, as the files in their new order have them", () => {
    expect(NOW.map((f) => f.title)).toEqual(["Minas Tirith", "The Passing", "The Muster"]);
    expect(new Reorder(BEFORE, NOW).chapters(buildChapters(BEFORE))).toEqual(buildChapters(NOW));
  });

  it("moves the transcript with its files, whole, each phrase and word so far into its file as it was", async () => {
    // As a desktop made it: its reader measures each file a few milliseconds shorter than the server, so every file after the first starts early.
    const early = [0, 4, 9];
    const starts = [0, 130_000, 200_500];
    const minutes = BEFORE.flatMap((f, i) => Array.from({ length: Math.ceil(f.durationMs / 60_000) }, (_, m) => ({ file: i, at: m * 60_000, end: Math.min((m + 1) * 60_000, f.durationMs) })));
    const made: Transcript = {
      spans: new Map(minutes.map((m) => [starts[m.file]! - early[m.file]! + m.at, starts[m.file]! - early[m.file]! + m.end])),
      heardBy: new Map(minutes.map((m) => [starts[m.file]! - early[m.file]! + m.at, "ggml-small-q5_1"])),
      // A phrase from the very first moment of each minute, and one near its end.
      said: minutes.flatMap((m) => {
        const at = starts[m.file]! - early[m.file]! + m.at;
        return [0, m.end - m.at - 300].map((into) => ({ startMs: at + into, endMs: at + into + 250, words: `file ${m.file} minute ${m.at} at ${into}`, chars: at, wordMs: [0, 50, 100, 150, 200, 240].map((w) => at + into + w) }));
      }),
    };
    expect(untranscribed(BEFORE, made.spans)).toEqual([]);

    const csv = (await new Reorder(BEFORE, NOW).record("aligned", await rowsToBytes(transcriptRows(made), TRANSCRIPT_FIELDS)))!;
    const moved = transcriptFromRows((await bytesToRows(csv)).rows);
    expect(untranscribed(NOW, moved.spans)).toEqual([]);
    expect(moved.spans.size).toBe(made.spans.size);
    expect(moved.heardBy.size).toBe(made.heardBy.size);
    expect(moved.said).toHaveLength(made.said.length);
    // Minas Tirith is the book's start now, and the others follow it.
    const startNow = [95_250, 225_250, 0];
    for (const phrase of moved.said) {
      const [, f, minute, into] = phrase.words.match(/file (\d) minute (\d+) at (\d+)/)!.map(Number) as [number, number, number, number];
      const meant = startNow[f]! + minute + into;
      expect(Math.abs(phrase.startMs - meant), phrase.words).toBeLessThanOrEqual(9);
      expect(phrase.endMs - phrase.startMs).toBeGreaterThan(240);
      expect(Math.abs(phrase.wordMs![5]! - meant - 240)).toBeLessThanOrEqual(9);
    }
    expect(Math.min(...moved.said.flatMap((x) => [x.startMs, ...x.wordMs!]))).toBe(0);
  });

  it("keeps the chapters corrections by hand made, where each is now", () => {
    const byHand: Correction[] = [
      { op: "rename", index: 2, title: "Book Five, Chapter One" },
      { op: "insert", startMs: 60_000, title: "The Grey Company rides" },
    ];
    const moved = new Reorder(BEFORE, NOW).corrections(byHand);
    const total = NOW.reduce((t, f) => t + f.durationMs, 0);
    expect(applyCorrections(buildChapters(NOW), moved, total, NOW).chapters.map((c) => [c.startMs, c.title])).toEqual([
      [0, "Book Five, Chapter One"],
      [95_250, "The Passing"],
      [155_250, "The Grey Company rides"],
      [225_250, "The Muster"],
    ]);
    expect(new Reorder(BEFORE, NOW).corrections([])).toEqual([]);
  });

  it("moves what was heard and paired by hand, and leaves a record that says nothing by the clock", async () => {
    const reorder = new Reorder(BEFORE, NOW);
    const rows = async (kind: string, csv: string) => (await bytesToRows((await reorder.record(kind, new TextEncoder().encode(csv)))!)).rows;
    expect(await rows("heard", "audio_ms,words,chars\n0,the passing,11\n200491,minas tirith,\n")).toEqual([
      { audio_ms: "0", words: "minas tirith", chars: "" },
      { audio_ms: "95250", words: "the passing", chars: "11" },
    ]);
    expect(await rows("pairing", "text,audio_ms\nc1.xhtml#0,200500\nc2.xhtml#0,\n")).toEqual([
      { text: "c1.xhtml#0", audio_ms: "0" },
      { text: "c2.xhtml#0", audio_ms: "" },
    ]);
    expect(await reorder.record("settings", new TextEncoder().encode("speed\n1.2\n"))).toBeNull();
    expect([0, 1, 2].map((i) => reorder.file(i))).toEqual([1, 2, 0]);
  });
});
