import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookId } from "@ribbon/core/bookid";
import { markId } from "@ribbon/core/bookmarks";
import type { ReadAlong } from "@ribbon/core/reading/readalong";
import { localIdOf } from "@ribbon/core/server-books";
import type { RibbonServer } from "../src/app.ts";
import { builtTool } from "../src/config.ts";
import type { ListedBook } from "../src/library/books.ts";
import { epub, importAs, mp3, serverWithAdmin } from "./fixture.ts";

const SENTENCES = ["The first sentence is here.", "A second one follows it.", "The third ends the chapter."];

/** The narration transcribed whole on a computer with a graphics card, each phrase found in the text: the heading is 11 characters, then the sentences. */
const TRANSCRIPT = "start_ms,end_ms,words,chars,heard_by,word_ms\n0,12000,,,ggml-small-q5_1,\n1000,3900,The first sentence is here,11,,\n4000,7900,A second one follows it,39,,\n8000,11500,The third ends the chapter,64,,\n";

/**
 * Read-along for a device that only draws and plays (the Apple TV): a
 * book's text with when each sentence is read, from the EPUB and the
 * transcript a computer with a graphics card sent whole, and the person's
 * place in it as a sentence.
 */
describe("read-along from the server", () => {
  let dir: string;
  let server: RibbonServer;
  let token = "";
  let book: ListedBook;
  const tv = { id: "urn:uuid:7b1e4c1a-3f0d-4d55-9a8e-2c4f6b0d9e11", name: "Ribbon on the living room TV" };
  const phone = { id: "urn:uuid:0c3d2e1f-9a8b-4c7d-8e6f-5a4b3c2d1e0f", name: "Ribbon on an iPhone" };

  beforeAll(async () => {
    const tool = builtTool("ribbon-ebook");
    expect(tool, "build the EPUB tool first: cargo build --manifest-path packages/desktop/src-tauri/Cargo.toml -p ribbon-ebook").not.toBeNull();
    dir = mkdtempSync(path.join(tmpdir(), "ribbon-readalong-"));
    const library = path.join(dir, "library");
    const folder = path.join(library, "An Author", "Read Along");
    mp3(path.join(folder, "01.mp3"), { title: "Read Along", album: "Read Along", artist: "An Author" }, undefined, 12);
    epub(path.join(folder, "Read Along.epub"), "Chapter One", SENTENCES);
    // A transcript in the folder's records, from before (#152), isn't carried in: the book reads only until one is sent whole.
    const id = bookId("An Author/Read Along", statSync(path.join(folder, "01.mp3")).size);
    mkdirSync(path.join(library, ".ribbon", "aligned"), { recursive: true });
    writeFileSync(path.join(library, ".ribbon", "aligned", `${id}.csv`), "start_ms,end_ms,words,chars\n0,12000,,\n1000,3900,The first sentence is here,11\n");
    const made = await serverWithAdmin(dir, { ebookTool: tool, framesTool: builtTool("ribbon-frames") });
    server = made.server;
    token = made.admin;
    await importAs(server, token, library);
    book = ((await get("/api/books")).json() as { books: ListedBook[] }).books[0]!;
  }, 60_000);
  afterAll(async () => {
    await server.app.close();
    server.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const get = (url: string, headers: Record<string, string> = {}) => server.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}`, ...headers } });
  const post = (url: string, payload: object) => server.app.inject({ method: "POST", url, payload, headers: { authorization: `Bearer ${token}` } });

  it("asks for a sign-in", async () => {
    for (const url of [`/api/books/${book.id}/readalong`, `/api/books/${book.id}/place`]) expect((await server.app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await server.app.inject({ method: "POST", url: `/api/books/${book.id}/place`, payload: {} })).statusCode).toBe(401);
  });

  it("reads only until a computer with a graphics card sends its whole transcript, which it keeps in place of what it had (#152)", async () => {
    const before = (await get(`/api/books/${book.id}/readalong`)).json() as ReadAlong;
    expect(before).toMatchObject({ ready: false, transcribed: { done: 0, total: 1 } });
    expect(before.blocks.flatMap((b) => b.sentences ?? []).some((s) => s.exact)).toBe(false);
    const put = (csv: string, as = token) => server.app.inject({ method: "PUT", url: `/api/books/${book.id}/transcript`, payload: csv, headers: { authorization: `Bearer ${as}`, "content-type": "text/csv" } });
    // A transcript that isn't whole is refused: its minute was never heard, only noted.
    const partial = await put("start_ms,end_ms,words,chars,heard_by,word_ms\n0,12000,,,,\n");
    expect(partial.statusCode).toBe(422);
    expect(partial.json()).toMatchObject({ missing: 1 });
    expect((await put(TRANSCRIPT)).statusCode).toBe(204);
    // A device no longer adds pieces to it.
    expect((await server.app.inject({ method: "POST", url: `/api/books/${book.id}/records/aligned`, payload: TRANSCRIPT, headers: { authorization: `Bearer ${token}`, "content-type": "text/csv" } })).statusCode).toBe(404);
    const list = (await get("/api/library/transcripts")).json() as { books: { id: string; done: number; total: number }[] };
    expect(list.books).toEqual([{ id: book.id, title: "Read Along", done: 1, total: 1 }]);
  });

  it("gives the book's text with when each sentence is read, exact where the narration was transcribed", async () => {
    const r = await get(`/api/books/${book.id}/readalong`);
    expect(r.statusCode).toBe(200);
    const readAlong = r.json() as ReadAlong;
    expect(readAlong.ready).toBe(true);
    expect(readAlong.blocks.map((b) => b.k)).toEqual(["h", "p"]);
    expect(readAlong.contents).toEqual([{ title: "Chapter One", block: 0 }]);
    const sentences = readAlong.blocks[1]!.sentences!;
    expect(sentences.map((s) => s.ms)).toEqual([1000, 4000, 8000]);
    expect(sentences.every((s) => s.exact)).toBe(true);

    // Asked again, nothing has changed: a bare 304.
    const again = await get(`/api/books/${book.id}/readalong`, { "if-none-match": r.headers.etag as string });
    expect(again.statusCode).toBe(304);
  });

  it("keeps a device's place in the book in its position log, under the book's id on every device", async () => {
    expect((await get(`/api/books/${book.id}/place`)).json()).toEqual({ place: null });
    const written = await post(`/api/books/${book.id}/place`, { device: tv, ms: 4500, why: "pause" });
    expect(written.json()).toEqual({ added: 1 });
    expect((await get(`/api/books/${book.id}/place`)).json()).toMatchObject({ place: { sentence: 2, ms: 4500, from: "listening" } });

    const { records } = (await get("/api/places")).json() as { records: { dev: string; book: { ids: string[] }; ms: number; seq: number }[] };
    const mine = records.filter((r) => r.dev === tv.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.book.ids).toContain(`urn:ribbon:${localIdOf(book)}`);
    // The next record from the same device goes past the last.
    await post(`/api/books/${book.id}/place`, { device: tv, ms: 5000, why: "periodic" });
    const next = ((await get("/api/places")).json() as { records: { dev: string; seq: number }[] }).records.filter((r) => r.dev === tv.id);
    expect(next[1]!.seq).toBeGreaterThan(next[0]!.seq);
  });

  it("says how far the person is through each book, for a library that keeps no log", async () => {
    const { books } = (await get("/api/progress")).json() as { books: Record<string, { ms: number; started: boolean; finished: boolean }> };
    expect(books[book.id]).toMatchObject({ ms: 5000, started: true, finished: false });
    // Within the last stretch of a book, it's finished.
    await post(`/api/books/${book.id}/place`, { device: tv, ms: 11_500, why: "end" });
    expect(((await get("/api/progress")).json() as { books: Record<string, { finished: boolean }> }).books[book.id]!.finished).toBe(true);
    await post(`/api/books/${book.id}/place`, { device: tv, ms: 5000, why: "seek" });
  });

  it("opens where a phone was last reading, at the sentence it was on", async () => {
    const reading = {
      v: 1,
      k: "pos",
      dev: phone.id,
      seq: Date.now() + 1000,
      t: new Date(Date.now() + 1000).toISOString(),
      book: { ids: [`urn:ribbon:${localIdOf(book)}-text`] },
      why: "close",
      loc: { href: "OEBPS/one.xhtml", type: "application/xhtml+xml", locations: { progression: 0.7, totalProgression: 0.7 }, text: { highlight: "The third ends the chapter." } },
    };
    expect((await post("/api/places", { device: phone, records: [reading] })).json()).toMatchObject({ added: 1 });
    expect((await get(`/api/books/${book.id}/place`)).json()).toMatchObject({ place: { sentence: 3, ms: 8000, from: "reading" } });
  });

  it("refuses a place it can't keep", async () => {
    expect((await post(`/api/books/${book.id}/place`, { device: tv, ms: -1, why: "pause" })).statusCode).toBe(400);
    expect((await post(`/api/books/${book.id}/place`, { device: tv, ms: 1000, why: "remote" })).statusCode).toBe(400);
    expect((await post(`/api/books/${book.id}/place`, { device: { id: "my-tv" }, ms: 1000, why: "pause" })).statusCode).toBe(400);
    expect((await post(`/api/books/0123456789abcdef/place`, { device: tv, ms: 1000, why: "pause" })).statusCode).toBe(404);
  });

  it("bookmarks whole sentences as the desktop bookmarks words selected in its reader, and takes them back", async () => {
    const del = (url: string, payload: object) => server.app.inject({ method: "DELETE", url, payload, headers: { authorization: `Bearer ${token}` } });
    expect((await get(`/api/books/${book.id}/bookmarks`)).json()).toEqual({ bookmarks: [] });
    const made = await post(`/api/books/${book.id}/bookmarks`, { device: tv, first: 2, last: 3 });
    expect(made.statusCode).toBe(200);
    const { bookmark } = made.json() as { bookmark: { id: string } };
    const quote = "A second one follows it. The third ends the chapter.";
    expect(bookmark).toMatchObject({ ms: 4000, note: "", quote, first: 2, last: 3 });

    // In the TV's log as the desktop's reader writes one (docs/POSITION-FORMAT.md, section 3.4), so every app shows it.
    type Mark = { k: string; dev: string; id: string; motivation: string; target: { ms: number; text: { quote: string } }; book: { ids: string[] } };
    const mark = ((await get("/api/places")).json() as { records: Mark[] }).records.find((r) => r.k === "mark");
    expect(mark).toMatchObject({ dev: tv.id, id: bookmark.id, motivation: "bookmarking", target: { ms: 4000, text: { quote } } });
    expect(mark!.book.ids).toContain(`urn:ribbon:${localIdOf(book)}`);

    // The same sentences bookmarked on another device are the same bookmark.
    const again = (await post(`/api/books/${book.id}/bookmarks`, { device: phone, first: 2, last: 3 })).json() as { bookmark: { id: string } };
    expect(again.bookmark.id).toBe(bookmark.id);
    expect((await get(`/api/books/${book.id}/bookmarks`)).json()).toMatchObject({ bookmarks: [{ id: bookmark.id, first: 2, last: 3, quote }] });

    const url = `/api/books/${book.id}/bookmarks/${encodeURIComponent(bookmark.id)}`;
    expect((await del(url, { device: tv })).json()).toEqual({ deleted: bookmark.id });
    expect((await get(`/api/books/${book.id}/bookmarks`)).json()).toEqual({ bookmarks: [] });
    expect((await del(url, { device: tv })).statusCode).toBe(404);
  });

  it("bookmarks a moment of the recording with a note, as the desktop's player does, and changes the note", async () => {
    const put = (url: string, payload: object) => server.app.inject({ method: "PUT", url, payload, headers: { authorization: `Bearer ${token}` } });
    const del = (url: string, payload: object) => server.app.inject({ method: "DELETE", url, payload, headers: { authorization: `Bearer ${token}` } });
    const made = await post(`/api/books/${book.id}/bookmarks`, { device: phone, ms: 6500, note: "  the lighthouse keeper's line " });
    expect(made.statusCode).toBe(200);
    const { bookmark } = made.json() as { bookmark: { id: string; quote?: string } };
    // Named as the desktop names a bookmark by time, so the same moment bookmarked anywhere is one bookmark.
    expect(bookmark).toEqual({ id: markId(localIdOf(book), 6500), ms: 6500, note: "the lighthouse keeper's line", created: expect.any(String) });

    type Mark = { k: string; id: string; modified?: string; body?: string; target: { ms: number } };
    const marks = async () => ((await get("/api/places")).json() as { records: Mark[] }).records.filter((r) => r.k === "mark" && r.id === bookmark.id);
    expect((await marks())[0]).toMatchObject({ target: { ms: 6500 }, body: "the lighthouse keeper's line" });

    const url = `/api/books/${book.id}/bookmarks/${encodeURIComponent(bookmark.id)}`;
    const noted = await put(url, { device: tv, note: "where she turns the lamp" });
    expect(noted.json()).toMatchObject({ bookmark: { id: bookmark.id, ms: 6500, note: "where she turns the lamp" } });
    expect((await marks()).at(-1)).toMatchObject({ body: "where she turns the lamp", modified: expect.any(String) });
    expect((await get(`/api/books/${book.id}/bookmarks`)).json()).toMatchObject({ bookmarks: [{ id: bookmark.id, note: "where she turns the lamp" }] });

    expect((await put(url, { device: tv })).statusCode).toBe(400);
    expect((await put(`/api/books/${book.id}/bookmarks/nothing-here`, { device: tv, note: "" })).statusCode).toBe(404);
    expect((await post(`/api/books/${book.id}/bookmarks`, { device: phone, ms: -1 })).statusCode).toBe(400);
    expect((await post(`/api/books/${book.id}/bookmarks`, { device: phone, ms: 1000, note: 7 })).statusCode).toBe(400);
    expect((await del(url, { device: tv })).json()).toEqual({ deleted: bookmark.id });
  });

  it("lists the person's bookmarks in every book, newest first, with the book's title", async () => {
    await post(`/api/books/${book.id}/bookmarks`, { device: tv, first: 1, last: 1 });
    await post(`/api/books/${book.id}/bookmarks`, { device: tv, first: 3, last: 3 });
    const r = await get("/api/bookmarks");
    expect(r.statusCode).toBe(200);
    const { bookmarks } = r.json() as { bookmarks: { quote: string; book: { id: string; title: string; author: string } }[] };
    expect(bookmarks.map((b) => b.quote)).toEqual(["The third ends the chapter.", "The first sentence is here."]);
    expect(bookmarks[0]!.book).toEqual({ id: book.id, title: "Read Along", author: "An Author" });
    expect((await server.app.inject({ method: "GET", url: "/api/bookmarks" })).statusCode).toBe(401);
  });

  it("keeps a stretch of listening as a session, and opens a listen-through with the first", async () => {
    type Record_ = { k: string; dev: string; started?: string; finished?: string; listened_ms?: number; from_ms?: number; to_ms?: number; speed?: number };
    const mine = async (k: string) => ((await get("/api/places")).json() as { records: Record_[] }).records.filter((r) => r.dev === tv.id && r.k === k);
    const start = "2026-10-20T20:00:00.000Z";
    const stretch = { device: tv, start, end: "2026-10-20T20:00:40.000Z", fromMs: 1000, toMs: 9000, speed: 1.25 };
    expect((await post(`/api/books/${book.id}/listened`, stretch)).json()).toEqual({ added: 2 });
    expect(await mine("read")).toMatchObject([{ started: start }]);
    expect(await mine("session")).toMatchObject([{ listened_ms: 40_000, from_ms: 1000, to_ms: 9000, speed: 1.25 }]);

    // The listen-through stays open; a stretch under thirty seconds, or one the person keeps no sessions of, adds nothing.
    expect((await post(`/api/books/${book.id}/listened`, { ...stretch, start: "2026-10-20T20:01:00.000Z", end: "2026-10-20T20:01:10.000Z" })).json()).toEqual({ added: 0 });
    expect((await post(`/api/books/${book.id}/listened`, { ...stretch, keep: false })).json()).toEqual({ added: 0 });
    expect((await post(`/api/books/${book.id}/listened`, { ...stretch, start: "2026-10-21T21:00:00.000Z", end: "2026-10-21T21:02:00.000Z" })).json()).toEqual({ added: 1 });
    expect(await mine("read")).toHaveLength(1);

    expect((await post(`/api/books/${book.id}/listened`, { ...stretch, end: "2026-10-20T19:00:00.000Z" })).statusCode).toBe(400);
    expect((await post(`/api/books/${book.id}/listened`, { ...stretch, fromMs: -1 })).statusCode).toBe(400);
    expect((await post(`/api/books/0123456789abcdef/listened`, stretch)).statusCode).toBe(404);
  });

  it("closes the listen-through when the book is finished, and says how it went", async () => {
    const r = await post(`/api/books/${book.id}/finished`, { device: tv });
    expect(r.statusCode).toBe(200);
    const { read } = r.json() as { read: { started: string; finished: string; listenedMs: number } };
    expect(read).toMatchObject({ started: "2026-10-20T20:00:00.000Z", listenedMs: 40_000 + 120_000 });
    expect(Date.parse(read.finished)).toBeGreaterThan(Date.parse(read.started));
    const { books } = (await get("/api/progress")).json() as { books: Record<string, { finished: boolean }> };
    expect(books[book.id]!.finished).toBe(true);

    // Finished already: as it was.
    expect((await post(`/api/books/${book.id}/finished`, { device: phone })).json()).toEqual({ read });
    // Listening again opens a new listen-through only when the person chose to start again.
    const again = { device: tv, start: "2026-10-22T20:00:00.000Z", end: "2026-10-22T20:01:00.000Z", fromMs: 0, toMs: 9000 };
    expect((await post(`/api/books/${book.id}/listened`, again)).json()).toEqual({ added: 1 });
    expect((await post(`/api/books/${book.id}/listened`, { ...again, again: true })).json()).toEqual({ added: 2 });
    expect(((await get("/api/progress")).json() as { books: Record<string, { finished: boolean }> }).books[book.id]!.finished).toBe(false);
    expect((await post(`/api/books/${book.id}/finished`, {})).statusCode).toBe(400);
  });

  it("lists every listen-through, marks a book not finished, and starts it again from the beginning", async () => {
    type Listen = { started: string; finished: string | null; listenedMs: number; ended: { how: string; at?: string } };
    const listens = async () => ((await get(`/api/books/${book.id}/listens`)).json() as { listens: Listen[] }).listens;
    const finished = async () => ((await get("/api/progress")).json() as { books: Record<string, { finished: boolean }> }).books[book.id]!.finished;
    // The first, finished; the one started again after it, going.
    expect((await listens()).map((l) => l.ended.how)).toEqual(["finished", "going"]);
    expect((await listens())[0]).toMatchObject({ started: "2026-10-20T20:00:00.000Z", listenedMs: expect.any(Number) });
    expect((await listens())[0]!.listenedMs).toBeGreaterThanOrEqual(160_000);

    // Marked finished, then not finished after all: the same listen-through opens again, as the desktop's does.
    await post(`/api/books/${book.id}/finished`, { device: phone });
    expect(await finished()).toBe(true);
    const reopened = await post(`/api/books/${book.id}/unfinished`, { device: phone });
    expect(reopened.json()).toMatchObject({ read: { started: "2026-10-22T20:00:00.000Z", finished: null } });
    expect(await finished()).toBe(false);
    expect((await listens()).map((l) => l.ended.how)).toEqual(["finished", "going"]);

    // Started again from the beginning before it was finished: a new listen-through, and the one before was left.
    const again = { device: tv, start: "2026-10-25T20:00:00.000Z", end: "2026-10-25T20:01:00.000Z", fromMs: 0, toMs: 9000, again: true };
    expect((await post(`/api/books/${book.id}/listened`, again)).json()).toEqual({ added: 2 });
    expect((await listens()).map((l) => l.ended)).toEqual([
      { how: "finished", at: expect.any(String) },
      { how: "left", at: "2026-10-25T20:00:00.000Z" },
      { how: "going" },
    ]);

    expect((await post(`/api/books/${book.id}/unfinished`, {})).statusCode).toBe(400);
    expect((await get("/api/books/0123456789abcdef/listens")).statusCode).toBe(404);
    expect((await server.app.inject({ method: "GET", url: `/api/books/${book.id}/listens` })).statusCode).toBe(401);
  });

  it("clears the person's history with the book, in both its editions, on every device, and keeps its bookmarks", async () => {
    const progress = async () => ((await get("/api/progress")).json() as { books: Record<string, { ms: number; started: boolean }> }).books[book.id];
    const bookmarks = async () => ((await get(`/api/books/${book.id}/bookmarks`)).json() as { bookmarks: unknown[] }).bookmarks.length;
    // The phone's reading place above was written a second ahead of its clock.
    await new Promise((r) => setTimeout(r, 1100));
    expect(await progress()).toBeDefined();
    const marked = await bookmarks();
    expect(marked).toBeGreaterThan(0);

    expect((await post(`/api/books/${book.id}/clear`, { device: phone })).json()).toEqual({ added: 1 });
    expect(await progress()).toBeUndefined();
    expect((await get(`/api/books/${book.id}/listens`)).json()).toEqual({ listens: [] });
    expect((await get(`/api/books/${book.id}/place`)).json()).toEqual({ place: null });
    expect(await bookmarks()).toBe(marked);
    // It goes to the desktop as a record of the phone's log, which the desktop reads the same way.
    const { records } = (await get("/api/places")).json() as { records: { k: string; dev: string; book: { ids: string[] } }[] };
    expect(records.filter((r) => r.k === "clear")).toMatchObject([{ dev: phone.id, book: { ids: expect.arrayContaining([`urn:ribbon:${localIdOf(book)}`, `urn:ribbon:${localIdOf(book)}-text`]) } }]);

    // What's heard after it is the book's history afresh.
    await post(`/api/books/${book.id}/place`, { device: tv, ms: 3000, why: "pause" });
    expect(await progress()).toMatchObject({ ms: 3000, started: true });

    expect((await post(`/api/books/${book.id}/clear`, {})).statusCode).toBe(400);
    expect((await post("/api/books/0123456789abcdef/clear", { device: phone })).statusCode).toBe(404);
    expect((await server.app.inject({ method: "POST", url: `/api/books/${book.id}/clear`, payload: { device: phone } })).statusCode).toBe(401);
  });

  it("finds a line remembered, by its words, as a sentence of the book's read-along", async () => {
    // Indexed as the book was added.
    const { results } = (await get(`/api/search?q=${encodeURIComponent("the second one that follows")}`)).json() as { results: { book: string; sentence: number; ms: number; chapter: string; text: string }[] };
    expect(results[0]).toMatchObject({ book: book.id, sentence: 2, ms: 4000, chapter: "Chapter One", text: "A second one follows it." });
    expect(((await get(`/api/search?q=third&book=${book.id}`)).json() as { results: { sentence: number }[] }).results.map((r) => r.sentence)).toEqual([3]);
    expect((await get("/api/search?q=third&book=0123456789abcdef")).statusCode).toBe(404);
    expect((await server.app.inject({ method: "GET", url: "/api/search?q=third" })).statusCode).toBe(401);
  });

  it("finds a book by its title, author or narrator, needing every word", async () => {
    const books = async (q: string) => ((await get(`/api/search?q=${encodeURIComponent(q)}`)).json() as { books: string[] }).books;
    expect(await books("read along")).toEqual([book.id]);
    expect(await books("an author")).toEqual([book.id]);
    // Words that aren't all in its details find no book, though a line may have them.
    expect(await books("the third ends the chapter")).toEqual([]);
    // Searching one book is for its lines only.
    expect(((await get(`/api/search?q=read&book=${book.id}`)).json() as { books: string[] }).books).toEqual([]);
  });

  it("refuses a bookmark it can't make", async () => {
    expect((await post(`/api/books/${book.id}/bookmarks`, { device: tv, first: 3, last: 2 })).statusCode).toBe(400);
    expect((await post(`/api/books/${book.id}/bookmarks`, { device: tv, first: 3, last: 9 })).statusCode).toBe(400);
    expect((await post(`/api/books/${book.id}/bookmarks`, { device: { id: "my-tv" }, first: 1, last: 1 })).statusCode).toBe(400);
    expect((await post(`/api/books/0123456789abcdef/bookmarks`, { device: tv, first: 1, last: 1 })).statusCode).toBe(404);
    expect((await server.app.inject({ method: "GET", url: `/api/books/${book.id}/bookmarks` })).statusCode).toBe(401);
  });
});

describe("read-along on a server without its commands", () => {
  /** A server with one book of an MP3 and an EPUB, and these commands. */
  const answer = async (tools: { ebookTool: string | null; framesTool: string | null }) => {
    const dir = mkdtempSync(path.join(tmpdir(), "ribbon-readalong-none-"));
    const folder = path.join(dir, "library", "Read Along");
    mp3(path.join(folder, "01.mp3"), { title: "Read Along", album: "Read Along", artist: "An Author" });
    epub(path.join(folder, "Read Along.epub"), "Chapter One", SENTENCES);
    const { server, admin } = await serverWithAdmin(dir, tools);
    await importAs(server, admin, path.join(dir, "library"));
    const id = server.books.list()[0]!.id;
    const r = await server.app.inject({ method: "GET", url: `/api/books/${id}/readalong`, headers: { authorization: `Bearer ${admin}` } });
    await server.app.close();
    server.db.close();
    rmSync(dir, { recursive: true, force: true });
    return { status: r.statusCode, error: (r.json() as { error: string }).error };
  };

  it("says it can't read EPUBs, rather than failing", async () => {
    const r = await answer({ ebookTool: null, framesTool: builtTool("ribbon-frames") });
    expect(r.status).toBe(503);
    expect(r.error).toMatch(/ribbon-ebook/);
  }, 60_000);

  it("says it can't send an MP3 from a moment, rather than letting the narration run out of step", async () => {
    const r = await answer({ ebookTool: builtTool("ribbon-ebook"), framesTool: null });
    expect(r.status).toBe(503);
    expect(r.error).toMatch(/ribbon-frames/);
  }, 60_000);
});
