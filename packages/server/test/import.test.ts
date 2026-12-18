import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RibbonServer } from "../src/app.ts";
import { openDatabase } from "../src/db.ts";
import { BookIndex, type StoredBook } from "../src/library/books.ts";
import { listCloths } from "../src/library/book-folder.ts";
import { importFolder } from "../src/library/importer.ts";
import { booksToPrepare, prepareBooks } from "../src/library/prepare.ts";
import { servedBook } from "../src/library/chapters.ts";
import { carriedAnalysis } from "../src/library/records.ts";
import { nodeHost } from "@ribbon/host-node/node";
import { epub, importAs, makeLibraries, mp3, serverWithAdmin } from "./fixture.ts";

// Adding folders of books: a book with a cover, a book in two files, and
// the first book again in another folder, which is never added twice.
describe("adding a folder", () => {
  let dir: string;
  let shelf: string;
  let copies: string;
  let server: RibbonServer;
  let admin = "";

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "ribbon-import-"));
    ({ shelf, copies } = makeLibraries(dir));
    ({ server, admin } = await serverWithAdmin(dir));
  }, 60_000);
  afterAll(async () => {
    await server.app.close();
    server.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const importing = async (folder: string) => {
    const { status, job } = await importAs(server, admin, folder);
    expect(status).toBe(202);
    return job;
  };

  it("copies each new book in, with its chapters and covers", async () => {
    const job = await importing(shelf);
    expect(job.error).toBeNull();
    expect(job.state).toBe("done");
    expect(job.progress).toMatchObject({ found: 2, added: 2, skipped: 0, failed: 0, current: null });
    expect(server.books.count()).toBe(2);

    const ids = readdirSync(path.join(dir, "data", "books"));
    expect(ids).toHaveLength(2);
    const stored = ids.map((id) => JSON.parse(readFileSync(path.join(dir, "data", "books", id, "book.json"), "utf8")) as StoredBook);
    const red = stored.find((b) => b.book.title === "Red Book")!;
    const long = stored.find((b) => b.book.title === "Long Book")!;

    expect(red.files.map((f) => f.path)).toEqual(["audio/01.mp3"]);
    expect(long.files.map((f) => f.path)).toEqual(["audio/01.mp3", "audio/02.mp3"]);
    expect(long.chapters.map((c) => c.title)).toEqual(["Part one", "Part two"]);
    for (const b of stored) for (const f of b.files) expect(existsSync(path.join(dir, "data", "books", b.book.id, f.path))).toBe(true);

    // The red picture inside the first book: its shape, its colour, and a file at every width, none wider than the picture.
    expect(red.cover).not.toBeNull();
    expect(red.cover!.aspect).toBeCloseTo(300 / 450, 2);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(red.cover!.colour.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(200);
    expect(g! + b!).toBeLessThan(80);
    expect(readdirSync(path.join(dir, "data", "books", red.book.id, "covers")).sort()).toEqual([`${red.cover!.hash}-200.jpg`, `${red.cover!.hash}-400.jpg`, `${red.cover!.hash}-800.jpg`]);
    expect(long.cover).toBeNull();
    // And the cloth the red book is bound in on the bookcase: a red, deeper than the picture's.
    const [clothRed, clothGreen, clothBlue] = [1, 3, 5].map((i) => parseInt(red.cover!.cloth!.slice(i, i + 2), 16));
    expect(clothRed).toBeGreaterThan(120);
    expect(clothRed).toBeLessThan(r!);
    expect(clothGreen! + clothBlue!).toBeLessThan(80);

    // Measured once, here, from the copies: a tone has a loudness and no silences.
    for (const b of [red, long]) {
      expect(b.analysis?.loudness?.integratedLufs).toEqual(expect.any(Number));
      expect(b.analysis?.silence).toEqual([]);
    }
  });

  it("chooses, once, the cloth of a cover made before the server chose cloths", async () => {
    const red = server.books.list().find((b) => b.title === "Red Book")!;
    const cloth = red.cover!.cloth!;
    server.db.prepare("UPDATE book SET cover_cloth = NULL").run();
    expect(server.books.list().find((b) => b.id === red.id)!.cover).not.toHaveProperty("cloth");

    expect(await listCloths(nodeHost(), path.join(dir, "data"), server.books)).toBe(1);
    // From the small JPEG kept here, not the picture it was made from: the same colour to within a JPEG's rounding.
    const again = server.books.list().find((b) => b.id === red.id)!.cover!.cloth!;
    const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    channels(again).forEach((value, i) => expect(Math.abs(value - channels(cloth)[i]!)).toBeLessThanOrEqual(4));
    // Nothing is left beside the covers, and there is nothing to do a second time.
    expect(readdirSync(path.join(dir, "data", "books", red.id, "covers"))).toHaveLength(3);
    expect(await listCloths(nodeHost(), path.join(dir, "data"), server.books)).toBe(0);
  });

  it("measures, once, a book added before the server measured books", async () => {
    const dataDir = path.join(dir, "data");
    const id = readdirSync(path.join(dataDir, "books"))[0]!;
    const file = path.join(dataDir, "books", id, "book.json");
    const { analysis: _was, ...older } = JSON.parse(readFileSync(file, "utf8")) as StoredBook;
    writeFileSync(file, JSON.stringify(older));
    expect(await booksToPrepare(dataDir, server.books)).toEqual([id]);
    const done = await prepareBooks(nodeHost(), dataDir, [id], () => undefined);
    expect(done).toMatchObject({ books: 1, done: 1, current: null });
    expect((JSON.parse(readFileSync(file, "utf8")) as StoredBook).analysis?.loudness).not.toBeNull();
    expect(await booksToPrepare(dataDir, server.books)).toEqual([]);
  });

  it("measures again a book measured as nothing, and gives devices no such reading meanwhile (#228)", async () => {
    const dataDir = path.join(dir, "data");
    const id = readdirSync(path.join(dataDir, "books"))[0]!;
    const bookFolder = path.join(dataDir, "books", id);
    const file = path.join(bookFolder, "book.json");
    const read = () => JSON.parse(readFileSync(file, "utf8")) as StoredBook;
    // As ffmpeg 5.1 left 107 books, refusing the scan: 0 LUFS and no silences.
    writeFileSync(file, JSON.stringify({ ...read(), analysis: { loudness: { integratedLufs: 0, truePeakDbtp: null }, silence: [] } }));
    expect(await booksToPrepare(dataDir, server.books)).toEqual([id]);
    expect((await servedBook(bookFolder, read())).analysis).toBeUndefined();
    await prepareBooks(nodeHost(), dataDir, [id], () => undefined);
    const measured = read().analysis!;
    expect(measured.loudness!.integratedLufs).toBeLessThan(0);
    expect((await servedBook(bookFolder, read())).analysis).toEqual(measured);
    expect(await booksToPrepare(dataDir, server.books)).toEqual([]);
  });

  it("doesn't carry in a device's copy of a reading that measured nothing (#228)", async () => {
    const records = path.join(dir, "carried");
    for (const [kind, rows] of [
      ["loudness", "book_id,integrated_lufs,true_peak_dbtp,gain_db\nb1,0,,-12\n"],
      ["silence", "book_id,file_index,start_ms,end_ms\n"],
    ] as const) {
      mkdirSync(path.join(records, kind), { recursive: true });
      writeFileSync(path.join(records, kind, "b1.csv"), rows);
    }
    expect(await carriedAnalysis({ dir: records, id: "b1" })).toBeNull();
  });

  it("never adds the same book twice", async () => {
    const job = await importing(copies);
    expect(job.progress).toMatchObject({ found: 1, added: 0, skipped: 1, failed: 0 });
    expect(job.progress.notes).toEqual(["Red Book: already on the server."]);
    expect(server.books.count()).toBe(2);
    const again = await importing(shelf);
    expect(again.progress).toMatchObject({ found: 2, added: 0, skipped: 2 });
  });

  it("leaves the folders it reads exactly as they were", () => {
    for (const folder of [shelf, copies]) expect(existsSync(path.join(folder, ".ribbon"))).toBe(false);
  });

  it("refuses anyone but the admin, and a path that isn't a folder", async () => {
    const nobody = await server.app.inject({ method: "POST", url: "/api/library/import", payload: { folder: shelf } });
    expect(nobody.statusCode).toBe(401);
    const relative = await server.app.inject({ method: "POST", url: "/api/library/import", payload: { folder: "shelf" }, headers: { authorization: `Bearer ${admin}` } });
    expect(relative.statusCode).toBe(400);
    const missing = await importing(path.join(dir, "no such folder"));
    expect(missing.state).toBe("failed");
    expect(missing.error).toMatch(/There's no folder at/);
  });

  it("leaves out a book that won't fit on the server's disk, and says so", async () => {
    const dataDir = path.join(dir, "full");
    const db = openDatabase(dataDir);
    const asked: string[] = [];
    const freeBytes = async (folder: string) => (asked.push(folder), 10 * 1024 ** 2);
    const done = await importFolder({ host: nodeHost(), dataDir, index: new BookIndex(db), addedBy: null, freeBytes }, shelf, () => undefined);
    expect(done).toMatchObject({ found: 2, added: 0, failed: 2 });
    expect(done.notes.every((n) => /there isn't room for it on the server's disk/.test(n))).toBe(true);
    // The disk asked about is the books folder's, which can be a big drive of its own, never the data folder's above it.
    expect(new Set(asked)).toEqual(new Set([path.join(dataDir, "books")]));
    expect(existsSync(path.join(dataDir, "books")) ? readdirSync(path.join(dataDir, "books")) : []).toEqual([]);
    db.close();
  });

  it("tells every device as each book is added, so shelves fill as it goes", async () => {
    const { server: fresh, admin: freshAdmin } = await serverWithAdmin(path.join(dir, "events"));
    const heard: unknown[] = [];
    // Nobody in particular: everyone hears of new books.
    fresh.events.listen("anyone", (e) => heard.push(e));
    await importAs(fresh, freshAdmin, shelf);
    expect(heard).toEqual([
      { type: "books", data: { added: 1 } },
      { type: "books", data: { added: 2 } },
    ]);
    await fresh.app.close();
    fresh.db.close();
  });
});

// An EPUB put beside an audiobook after the book was added, and the folder
// added again: the book on the server is given it, and so can be transcribed.
describe("adding a folder again, with an EPUB beside a book already on the server", () => {
  let dir: string;
  let folder: string;
  let server: RibbonServer;
  let admin = "";
  let id = "";
  const book = () => path.join(folder, "Author One", "Red Book");
  const stored = () => path.join(dir, "data", "books", id);

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "ribbon-import-epub-"));
    folder = path.join(dir, "shelf");
    mp3(path.join(book(), "01.mp3"), { title: "Red Book", album: "Red Book", artist: "Author One" });
    ({ server, admin } = await serverWithAdmin(dir));
    await importAs(server, admin, folder);
    id = server.books.list()[0]!.id;
  }, 60_000);
  afterAll(async () => {
    await server.app.close();
    server.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives the book the EPUB, and tells every device", async () => {
    expect(server.books.get(id)).toMatchObject({ audio: true, ebook: false, ebookBytes: null });
    const file = path.join(book(), "Red Book.epub");
    epub(file, "Chapter One", ["It was a bright cold day.", "The clocks were striking."]);
    const heard: unknown[] = [];
    server.events.listen("anyone", (e) => heard.push(e));

    const { job } = await importAs(server, admin, folder);
    expect(job.progress).toMatchObject({ found: 1, added: 0, skipped: 1, ebooks: 1, failed: 0 });
    expect(heard).toContainEqual({ type: "books", data: { ebooks: 1 } });

    // The same book, listed with its EPUB, which is copied in whole, and nothing half copied left beside it.
    const bytes = statSync(file).size;
    expect(server.books.list()).toHaveLength(1);
    expect(server.books.get(id)).toMatchObject({ audio: true, ebook: true, ebookBytes: bytes });
    const record = JSON.parse(readFileSync(path.join(stored(), "book.json"), "utf8")) as StoredBook;
    expect(record.book.ebook).toBe("book.epub");
    expect(record.ebookBytes).toBe(bytes);
    expect(readFileSync(path.join(stored(), "book.epub")).equals(readFileSync(file))).toBe(true);
    expect(readdirSync(stored()).filter((name) => name.includes(".adding-"))).toEqual([]);

    // The admin's devices with a graphics card transcribe it now.
    const transcripts = await server.app.inject({ method: "GET", url: "/api/library/transcripts", headers: { authorization: `Bearer ${admin}` } });
    expect((transcripts.json() as { books: unknown[] }).books).toEqual([expect.objectContaining({ id, done: 0 })]);
  });

  it("keeps the EPUB a book has, whatever is beside it in the folder", async () => {
    const kept = readFileSync(path.join(stored(), "book.epub"));
    epub(path.join(book(), "Red Book.epub"), "Another Chapter", ["Something else entirely."]);
    const { job } = await importAs(server, admin, folder);
    expect(job.progress).toMatchObject({ found: 1, added: 0, skipped: 1, ebooks: 0, failed: 0 });
    expect(readFileSync(path.join(stored(), "book.epub")).equals(kept)).toBe(true);
  });

  it("leaves the folder it reads exactly as it was", () => {
    expect(readdirSync(book()).sort()).toEqual(["01.mp3", "Red Book.epub"]);
    expect(existsSync(path.join(folder, ".ribbon"))).toBe(false);
  });
});

// A book's own folder, its files loose in it, added by itself: read as a
// folder of books it would be a book a file; added as a book, it's the one
// book it is, as it would be from the folder it's in. Nothing else in that
// folder is added, and nothing anywhere is written.
describe("adding a book's own folder", () => {
  let dir: string;
  let book: string;
  let server: RibbonServer;
  let admin = "";

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "ribbon-import-book-"));
    const author = path.join(dir, "shelf", "Author Three");
    book = path.join(author, "Loose Book");
    for (const [n, title] of [["01", "Part one"], ["02", "Part two"], ["03", "Part three"]] as const) mp3(path.join(book, `${n}.mp3`), { title, album: "Loose Book", artist: "Author Three" });
    mp3(path.join(author, "Other Book", "01.mp3"), { title: "Other Book", album: "Other Book", artist: "Author Three" });
    ({ server, admin } = await serverWithAdmin(dir));
  }, 60_000);
  afterAll(async () => {
    await server.app.close();
    server.db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("as a folder of books, is a book for each file loose in it", async () => {
    const dataDir = path.join(dir, "as-a-folder");
    const db = openDatabase(dataDir);
    const done = await importFolder({ host: nodeHost(), dataDir, index: new BookIndex(db), addedBy: null }, book, () => undefined);
    expect(done).toMatchObject({ found: 3, added: 3, failed: 0 });
    db.close();
  });

  it("as a book, is the one book its files make, in their order, and nothing beside it", async () => {
    const { status, job } = await importAs(server, admin, book, true);
    expect(status).toBe(202);
    expect(job.state).toBe("done");
    expect(job.progress).toMatchObject({ folder: book, found: 1, added: 1, skipped: 0, failed: 0 });
    expect(server.books.count()).toBe(1);
    const [id] = readdirSync(path.join(dir, "data", "books"));
    const stored = JSON.parse(readFileSync(path.join(dir, "data", "books", id!, "book.json"), "utf8")) as StoredBook;
    expect(stored.book).toMatchObject({ title: "Loose Book", author: "Author Three" });
    expect(stored.files.map((f) => f.path)).toEqual(["audio/01.mp3", "audio/02.mp3", "audio/03.mp3"]);
  });

  it("added again, is found already there", async () => {
    const { job } = await importAs(server, admin, book, true);
    expect(job.progress).toMatchObject({ found: 1, added: 0, skipped: 1, failed: 0 });
    expect(job.progress.notes).toEqual(["Loose Book: already on the server."]);
    expect(server.books.count()).toBe(1);
  });

  it("leaves the book's folder and the one it's in exactly as they were", () => {
    expect(readdirSync(book).sort()).toEqual(["01.mp3", "02.mp3", "03.mp3"]);
    expect(readdirSync(path.dirname(book)).sort()).toEqual(["Loose Book", "Other Book"]);
  });
});
