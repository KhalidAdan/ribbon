import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bytesToRows, rowsToBytes } from "@ribbon/core/csv";
import { TRANSCRIPT_FIELDS, transcriptFromRows, transcriptRows } from "@ribbon/core/reading/narration";
import { untranscribed } from "@ribbon/core/reading/transcript";
import { buildChapters } from "@ribbon/core/scan/chapters";
import type { AudioFile } from "@ribbon/core/types";
import { buildServer, type RibbonServer } from "../src/app.ts";
import { builtTool } from "../src/config.ts";
import { openDatabase } from "../src/db.ts";
import type { StoredBook } from "../src/library/books.ts";
import { putFilesInOrder } from "../src/library/file-order.ts";
import { audioFingerprint } from "../src/library/fingerprint.ts";
import { epubOf, importAs, mp3, serverWithAdmin } from "./fixture.ts";

/** Three chapters, a file each, and what the narrator says in each: a sentence at 1 s and one near its end. */
const CHAPTERS = [
  { heading: "Minas Tirith", seconds: 70, sentences: ["The waygate hung in the void before them.", "It was a giant circle of wraithbone and old light."] },
  { heading: "The Passing of the Grey Company", seconds: 65, sentences: ["Eluadhri watched the runes along its rim kindle.", "Then the gate opened, and they stepped through."] },
  { heading: "The Muster of Rohan", seconds: 62, sentences: ["Nobody on the far side had expected company that evening.", "A kettle was boiling over a fire of broken furniture."] },
];
const MODEL = "ggml-small-q5_1";
/** The order the book was added in: its first file said disc 5, so it played last. */
const WRONG = [1, 2, 0];

/**
 * Books added before files were put in order by their names where their
 * tags contradict themselves (#330), put right when the server starts: the
 * book as it was then, in the wrong order with its transcript made in that
 * order, ends up as a book that was right all along.
 */
describe("a book whose files were added in the wrong order", () => {
  let dir: string;
  let data: string;
  let library: string;
  let config: Parameters<typeof buildServer>[0];
  let server: RibbonServer;
  let token = "";
  let id = "";
  /** The book as it should be: added in the right order, and transcribed in it. */
  let right: { stored: StoredBook; readAlong: unknown };

  const at = (...parts: string[]) => path.join(data, "books", id, ...parts);
  const stored = () => JSON.parse(readFileSync(at("book.json"), "utf8")) as StoredBook;
  const get = async (url: string) => (await server.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } })).json() as unknown;
  const transcript = async () => transcriptFromRows((await bytesToRows(readFileSync(at("records", "aligned.csv")))).rows);
  /** What a device with a graphics card sends for the files in this order, each phrase named for its file. */
  const transcribed = (files: readonly AudioFile[]) => {
    const spans = new Map<number, number>();
    const said: { startMs: number; endMs: number; words: string; chars: null }[] = [];
    let start = 0;
    for (const f of files) {
      for (let from = 0; from < f.durationMs; from += 60_000) spans.set(start + from, start + Math.min(from + 60_000, f.durationMs));
      const chapter = CHAPTERS.find((c) => c.heading === f.title)!;
      for (const [words, into] of [[chapter.sentences[0]!, 1000], [chapter.sentences[1]!, 50_000]] as const) said.push({ startMs: start + into, endMs: start + into + 5000, words, chars: null });
      start += f.durationMs;
    }
    return rowsToBytes(transcriptRows({ spans, heardBy: new Map([...spans.keys()].map((s) => [s, MODEL])), said }), TRANSCRIPT_FIELDS);
  };
  const close = async () => {
    await server.jobs.idle("work");
    await server.app.close();
    server.db.close();
  };
  const start = async () => {
    server = await buildServer(config);
    await server.jobs.idle("work");
  };

  beforeAll(async () => {
    expect(builtTool("ribbon-ebook"), "build the EPUB tool first: cargo build --release --manifest-path packages/desktop/src-tauri/Cargo.toml -p ribbon-ebook -p ribbon-frames").not.toBeNull();
    dir = mkdtempSync(path.join(tmpdir(), "ribbon-file-order-"));
    data = path.join(dir, "data");
    library = path.join(dir, "library");
    const folder = path.join(library, "The Return");
    CHAPTERS.forEach((c, i) => mp3(path.join(folder, `0${i + 1} - ${c.heading}.mp3`), { title: c.heading, album: "The Return", artist: "An Author" }, undefined, c.seconds));
    epubOf(path.join(folder, "The Return.epub"), { title: "The Return", chapters: CHAPTERS });
    const tools = { ebookTool: builtTool("ribbon-ebook"), framesTool: builtTool("ribbon-frames") };
    config = { dataDir: data, host: "127.0.0.1", port: 0, url: "https://ribbon.example", secret: "a test secret of thirty-two chars!!", ...tools };
    ({ server, admin: token } = await serverWithAdmin(dir, tools));
    await importAs(server, token, library);
    id = server.books.list()[0]!.id;
    const sent = await server.app.inject({ method: "PUT", url: `/api/books/${id}/transcript`, payload: Buffer.from(await transcribed(stored().files)), headers: { authorization: `Bearer ${token}`, "content-type": "text/csv" } });
    expect(sent.statusCode).toBe(204);
    right = { stored: stored(), readAlong: await get(`/api/books/${id}/readalong`) };
    expect(right.stored.files.map((f) => f.title)).toEqual(CHAPTERS.map((c) => c.heading));
    await close();
  }, 60_000);

  afterAll(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  /** The book as a server from before kept it: its files in the wrong order, and everything it knows by that order. */
  const asItWas = async () => {
    const files = WRONG.map((i, order) => ({ ...right.stored.files[i]!, order, disc: i === 0 ? 5 : 1, track: i + 1 }));
    const was: StoredBook = {
      ...right.stored,
      files,
      chapters: buildChapters(files),
      // A silence in each file, as long as its place by its name, kept by its place in the book.
      analysis: { loudness: right.stored.analysis!.loudness, silence: WRONG.map((i, file) => ({ file, ranges: [{ startMs: 10_000, endMs: 11_000 + i }] })) },
      filled: { from: "then", chapters: [{ index: 0, title: "A name by its place" }] },
    };
    rmSync(at("reordered"), { recursive: true, force: true });
    writeFileSync(at("book.json"), JSON.stringify(was));
    writeFileSync(at("records", "aligned.csv"), await transcribed(files));
    rmSync(at("frames"), { recursive: true, force: true });
    mkdirSync(at("frames"));
    for (const i of [0, 1, 2]) writeFileSync(at("frames", `${i}.bin`), "the frames of the file that was here");
    return { files, fingerprint: await audioFingerprint(files.map((f) => ({ absPath: at(...f.path.split("/")), sizeBytes: f.sizeBytes }))) };
  };

  beforeEach(async () => {
    const { fingerprint } = await asItWas();
    const db = openDatabase(data);
    db.prepare("UPDATE book SET fingerprint = ? WHERE id = ?").run(fingerprint, id);
    db.close();
  });

  it("is put in order at the next start, with its chapters, silences and transcript, and reads along as if it always had been", async () => {
    await start();
    const now = stored();
    expect(now.files.map((f) => [f.order, f.title])).toEqual(CHAPTERS.map((c, i) => [i, c.heading]));
    expect(now.chapters).toEqual(right.stored.chapters);
    expect(now.analysis!.silence.map((s) => [s.file, s.ranges[0]!.endMs])).toEqual([[0, 11_000], [1, 11_001], [2, 11_002]]);
    // No name is left from the old order, and the transcript was placed in the text again.
    expect(now.filled?.chapters).toBeUndefined();
    expect(now.placed).toBe(right.stored.placed);
    expect(untranscribed(now.files, (await transcript()).spans)).toEqual([]);
    expect(existsSync(at("reordered"))).toBe(false);
    // Each MP3's frames are its own.
    expect(readdirSync(at("frames")).sort()).toEqual(["0.bin", "1.bin", "2.bin"]);
    expect(readFileSync(at("frames", "0.bin"), "utf8")).not.toContain("the file that was here");
    expect(await get(`/api/books/${id}/readalong`)).toEqual(right.readAlong);
    // The next start finds nothing to do.
    expect(await putFilesInOrder(data, server.books)).toEqual({ moved: 0, failed: [] });
  }, 30_000);

  it("is still the same book when its folder is added again", async () => {
    const asAdded = await audioFingerprint(right.stored.files.map((f) => ({ absPath: at(...f.path.split("/")), sizeBytes: f.sizeBytes })));
    expect(server.books.find(asAdded, [])).toBeNull();
    expect(await putFilesInOrder(data, server.books)).toEqual({ moved: 1, failed: [] });
    expect(server.books.find(asAdded, [])).toBe(id);
    await importAs(server, token, library);
    expect(server.books.list().map((b) => b.id)).toEqual([id]);
  }, 30_000);

  it("comes out the same wherever it's stopped partway", async () => {
    // Before book.json was written: what was set aside is made again.
    mkdirSync(at("reordered"));
    writeFileSync(at("reordered", "aligned.csv"), "half a transcr");
    expect(await putFilesInOrder(data, server.books)).toEqual({ moved: 1, failed: [] });
    const moved = await transcript();
    expect(untranscribed(stored().files, moved.spans)).toEqual([]);

    // After it, before the records were moved into place: they are, and nothing is moved twice.
    const { files } = await asItWas();
    writeFileSync(at("book.json"), JSON.stringify({ ...right.stored }));
    mkdirSync(at("reordered"));
    writeFileSync(at("reordered", "aligned.csv"), await rowsToBytes(transcriptRows(moved), TRANSCRIPT_FIELDS));
    expect(untranscribed(files, (await transcript()).spans)).toEqual([]);
    expect(await putFilesInOrder(data, server.books)).toEqual({ moved: 0, failed: [] });
    expect((await transcript()).said).toEqual(moved.said);
    expect(existsSync(at("reordered"))).toBe(false);
  }, 30_000);

  it("is left as it was, for the next start, when a file of it can't be read", async () => {
    const before = readFileSync(at("book.json"), "utf8");
    const audio = at(...right.stored.files[2]!.path.split("/"));
    const bytes = readFileSync(audio);
    rmSync(audio);
    expect(await putFilesInOrder(data, server.books)).toEqual({ moved: 0, failed: [id] });
    expect(readFileSync(at("book.json"), "utf8")).toBe(before);
    writeFileSync(audio, bytes);
    expect(await putFilesInOrder(data, server.books)).toEqual({ moved: 1, failed: [] });
  }, 30_000);
});
