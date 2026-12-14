import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nodeHost } from "@ribbon/host-node/node";
import { bytesToFiles, filesToBytes, filesToRows } from "@ribbon/core/scan/records";
import { loadLibrary, scanLibrary, type ScannedBook } from "@ribbon/core/scan/scan";

/**
 * A library scanned before files were put in order by their names where
 * their tags contradict themselves (core's `orderFiles`): an intro named
 * "00" is track 0, and played last. The next scan puts it first, and what's
 * kept beside the book by its clock doesn't stay behind in the old order.
 */
describe("a book whose files change order since the last scan", () => {
  let root: string;
  let book: ScannedBook;
  const host = nodeHost();
  const record = (kind: string) => path.join(root, ".ribbon", kind, `${book.book.id}.csv`);
  const keep = (kind: string, csv: string) => (mkdirSync(path.dirname(record(kind)), { recursive: true }), writeFileSync(record(kind), csv));
  const titles = (b: ScannedBook) => b.files.map((f) => f.title);

  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), "ribbon-file-order-"));
    mkdirSync(path.join(root, "Legion"));
    // Lengths all different, so a record left behind is never where it should be by chance.
    ["Intro", "Chapter One", "Chapter Two"].forEach((title, n) =>
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=${n + 2}`, "-c:a", "libmp3lame", "-b:a", "64k", "-metadata", `title=${title}`, "-metadata", "album=Legion", "-metadata", `track=${n}`, path.join(root, "Legion", `0${n} - ${title}.mp3`)]),
    );
    book = (await scanLibrary(host, root)).books[0]!;
    // The last scan's records, as a version from before kept them: the intro last.
    const [intro, one, two] = book.files;
    const asKept = [one!, two!, intro!].map((f, order) => ({ ...f, order }));
    writeFileSync(path.join(root, ".ribbon", "files.csv"), await filesToBytes(filesToRows(book.book.id, asKept)));
    const twoBefore = one!.durationMs;
    keep("chapters", `index,start_ms,end_ms,title\n0,0,${twoBefore},Chapter One\n`);
    keep("corrections", "op,index,start_ms,title\nrename,1,,The Second\n");
    keep("pairing", `text,audio_ms\nc2.xhtml#0,${twoBefore}\n`);
    for (const kind of ["heard", "aligned", "silence"]) keep(kind, "worked out in the old order\n");
    keep("settings", "speed\n1.5\n");
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("is in the new order from the first paint, with chapters to match", async () => {
    const [painted] = (await loadLibrary(host, root))!;
    expect(titles(painted!)).toEqual(["Intro", "Chapter One", "Chapter Two"]);
    expect(painted!.files.map((f) => f.order)).toEqual([0, 1, 2]);
    expect(painted!.chapters.map((c) => c.title)).toEqual(["Intro", "Chapter One", "Chapter Two"]);
  });

  it("takes what was set by hand with it, and drops what was worked out in the old order, once", async () => {
    const scanned = (await scanLibrary(host, root)).books[0]!;
    const twoNow = scanned.files[0]!.durationMs + scanned.files[1]!.durationMs;
    expect(titles(scanned)).toEqual(["Intro", "Chapter One", "Chapter Two"]);
    // The chapter renamed is the one that was renamed, not the one now in its place.
    const named = [[0, "Intro"], [scanned.files[0]!.durationMs, "Chapter One"], [twoNow, "The Second"]];
    expect(scanned.chapters.map((c) => [c.startMs, c.title])).toEqual(named);
    expect(readFileSync(record("pairing"), "utf8")).toBe(`text,audio_ms\nc2.xhtml#0,${twoNow}\n`);
    for (const kind of ["heard", "aligned", "silence", "chapters"]) expect(existsSync(record(kind)), kind).toBe(false);
    expect(readFileSync(record("settings"), "utf8")).toBe("speed\n1.5\n");
    expect((await bytesToFiles(readFileSync(path.join(root, ".ribbon", "files.csv")))).get(book.book.id)!.map((f) => f.title)).toEqual(titles(scanned));

    // The next scan finds nothing moved: what was worked out since stays, and nothing is moved twice.
    keep("silence", "worked out in the new order\n");
    const again = (await scanLibrary(host, root)).books[0]!;
    expect(again.chapters.map((c) => [c.startMs, c.title])).toEqual(named);
    expect(readFileSync(record("pairing"), "utf8")).toBe(`text,audio_ms\nc2.xhtml#0,${twoNow}\n`);
    expect(existsSync(record("silence"))).toBe(true);
  });
});
