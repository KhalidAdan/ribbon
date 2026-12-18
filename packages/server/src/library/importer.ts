import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Host } from "@ribbon/core/host";
import { ensureChapters, scanLibrary, type ScannedBook } from "@ribbon/core/scan/scan";
import type { ImportProgress } from "@ribbon/core/server-books";
import type { Places } from "../places.ts";
import { inTurn, readStored } from "./book-folder.ts";
import { BookIndex, bookDir, booksDir, claimsOf, type StoredBook } from "./books.ts";
import { makeCovers } from "./covers.ts";
import { FolderPlaces } from "./folder-places.ts";
import { analyzeStored } from "./prepare.ts";
import { carriedAnalysis, carryRecords, findRecords } from "./records.ts";
import { audioFingerprint, fileFingerprint } from "./fingerprint.ts";
import { COMIC_FILE, DRAWING, PDF_FILE, cbrIntoBook, checkCbr, comicPath, isCbr, listPages, listPdfPages, pageToFile, pdfPageToFile } from "./comic.ts";
import { isPdfFile } from "@ribbon/core/comic/pages";
import { neverWrites } from "./never-writes.ts";
import { onlyTheBook } from "./one-book.ts";

export type { ImportProgress };

export interface ImportContext {
  /** Node's host, for reading the folder and running ffmpeg. */
  host: Host;
  dataDir: string;
  index: BookIndex;
  addedBy: string | null;
  /** Where the folder's places go, as the places of the person adding it; left out, they stay in the folder. */
  places?: Places;
  now?: () => number;
  /** Bytes free on the disk that holds a folder (statfs); given in tests. */
  freeBytes?: (folder: string) => Promise<number>;
}

/** Room left on the server's disk after a book is copied in, so it never fills to the last byte. */
export const SPARE_BYTES = 1024 ** 3;

/**
 * Add a folder of books to the server (docs/SERVER.md, sections 5 and 12):
 * scan it with Ribbon's own scanner, then for each book it finds, skip it
 * if it's here already, else copy its files in, read its chapters, make
 * its covers, and list it. A book that's here already without its EPUB is
 * given the one beside it in the folder now. Either way, the person adding
 * the folder's places in the book come in with it. The folder itself is
 * only ever read.
 *
 * `asBook` says the folder is one book's own: it's read from the folder it
 * sits in (one-book.ts), so the files loose in it are that one book and not
 * a book each.
 */
export async function importFolder(ctx: ImportContext, folder: string, report: (progress: ImportProgress) => void, opts: { asBook?: boolean } = {}): Promise<ImportProgress> {
  const picked = path.resolve(folder);
  const progress: ImportProgress = { folder: picked, found: 0, added: 0, skipped: 0, ebooks: 0, failed: 0, places: 0, current: null, notes: [] };
  if (!(await stat(picked).catch(() => null))?.isDirectory()) throw new Error(`There's no folder at ${picked}.`);
  // A whole drive has no folder above it to be read from: it's read as a folder of books.
  const asBook = !!opts.asBook && path.dirname(picked) !== picked;
  const root = asBook ? path.dirname(picked) : picked;
  const readOnly = neverWrites(ctx.host, root);
  const host = asBook ? onlyTheBook(readOnly, path.basename(picked)) : readOnly;
  const scan = await scanLibrary(host, root, { write: false });
  const books = scan.books.filter((b) => !b.pending);
  progress.found = books.length;
  report(progress);
  const places = ctx.places && ctx.addedBy ? new FolderPlaces(ctx.places, ctx.addedBy) : null;

  for (const scanned of books) {
    progress.current = scanned.book.title;
    report(progress);
    try {
      const added = await importBook(ctx, host, root, scanned);
      const listed = ctx.index.get(added.id);
      if (places && listed) progress.places += await places.carry(root, scanned, listed);
      if (added.added) progress.added++;
      else {
        progress.skipped++;
        if (added.ebook) progress.ebooks++;
        progress.notes.push(`${scanned.book.title}: already on the server.`);
      }
    } catch (e) {
      progress.failed++;
      progress.notes.push(`${scanned.book.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
    report(progress);
  }
  progress.current = null;
  return progress;
}

/** One book: skipped if it's here already (given its EPUB if it came without one: `ebook`), else copied in whole or not at all. */
async function importBook(ctx: ImportContext, host: Host, root: string, scanned: ScannedBook): Promise<{ added: boolean; id: string; ebook?: boolean }> {
  const abs = (rel: string) => path.join(root, ...rel.split("/"));
  const claims = claimsOf(scanned.book);
  // What is read and never heard is known by its one file: an EPUB alone, or a comic.
  const fingerprint =
    scanned.files.length > 0
      ? await audioFingerprint(scanned.files.map((f) => ({ absPath: abs(f.path), sizeBytes: f.sizeBytes })))
      : await fileFingerprint(abs((scanned.book.comic ?? scanned.book.ebook)!));
  const existing = ctx.index.find(fingerprint, claims);
  if (existing) {
    await fillRecords(ctx, root, scanned, existing);
    return { added: false, id: existing, ebook: await addEbook(ctx, root, scanned, existing) };
  }

  // Checked before anything is copied: a book that won't fit is left out, said why, and the import goes on to smaller ones.
  // Measured where the book goes, the books folder, not the data folder above it: they can be different disks.
  // A CBR is kept as the CBZ it is written out as (comic.ts): looked over first, and the room it needs is what it unpacks to.
  const cbr = !!scanned.book.comic && !isPdfFile(scanned.book.comic) && (await isCbr(abs(scanned.book.comic)));
  const comicBytes = cbr ? await checkCbr(abs(scanned.book.comic!)) : scanned.book.comic ? scanned.book.sizeBytes : 0;
  const bytes = scanned.files.reduce((s, f) => s + f.sizeBytes, 0) + (scanned.book.ebook ? (await stat(abs(scanned.book.ebook))).size : 0) + comicBytes;
  // A comic's pages, listed before anything is copied: a file that isn't a comic is left out, and says why.
  // A PDF is a book of pages too: its pages are counted and measured, and drawn when they are read.
  const pdf = !!scanned.book.comic && isPdfFile(scanned.book.comic);
  let pages = scanned.book.comic && !cbr ? await (pdf ? listPdfPages : listPages)(abs(scanned.book.comic)) : undefined;
  if (pages && pages.length === 0) throw new Error("it has no pages in it.");
  const books = booksDir(ctx.dataDir);
  await mkdir(books, { recursive: true });
  const free = await (ctx.freeBytes ?? freeBytes)(books);
  if (free < bytes + SPARE_BYTES) throw new Error(`there isn't room for it on the server's disk (${Math.round(bytes / 1024 ** 2)} MB, with ${Math.round(free / 1024 ** 2)} MB free).`);

  // Chapters the scan didn't read yet. Saving them beside the books is refused (the folder is read-only to us); they're kept all the same.
  const book = scanned.files.some((f) => !f.chaptersProbed) ? await ensureChapters(host, root, scanned, undefined, () => undefined) : scanned;

  const id = fingerprint.slice(0, 16);
  const final = bookDir(ctx.dataDir, id);
  // Built beside its final place and moved in when complete, so a book is never half there.
  const building = `${final}.adding-${randomBytes(4).toString("hex")}`;
  try {
    const inBook = (rel: string) => (rel === book.book.path ? path.posix.basename(rel) : path.posix.relative(book.book.path, rel));
    const files = [];
    for (const f of book.files) {
      const to = `audio/${inBook(f.path)}`;
      await copyIn(abs(f.path), path.join(building, ...to.split("/")), f.sizeBytes);
      files.push({ ...f, path: to, coverFile: "" });
    }
    const ebookBytes = book.book.ebook ? (await stat(abs(book.book.ebook))).size : undefined;
    if (book.book.ebook) await copyIn(abs(book.book.ebook), path.join(building, "book.epub"), ebookBytes);
    const pagesFile = pdf ? PDF_FILE : COMIC_FILE;
    if (cbr) pages = await cbrIntoBook(abs(book.book.comic!), building);
    else if (book.book.comic) await copyIn(abs(book.book.comic), path.join(building, pagesFile), book.book.sizeBytes);
    // A device knows a comic by its file's size (core's `localIdOf`), and the file it will be sent is the CBZ.
    const keptBytes = cbr ? { sizeBytes: (await stat(comicPath(building))).size } : {};

    // The cover: a picture beside the book (or one Ribbon pulled out on a computer), else the one inside the first audio file
    // that has one. A comic's is its first page, written out of the copy for ffmpeg to read and removed after.
    const firstPage = pages?.[0] ? path.join(building, `first-page${pdf ? ".jpg" : path.extname(pages[0].name) || ".jpg"}`) : undefined;
    // A PDF's first page is drawn; where the server has nothing to draw with, it has no cover, and is added all the same.
    if (firstPage && pdf) await pdfPageToFile(path.join(building, PDF_FILE), 0, 800, firstPage).catch(() => undefined);
    else if (firstPage) await pageToFile(comicPath(building), pages![0]!.name, firstPage);
    const picture = firstPage ?? (book.book.cover ? abs(book.book.cover) : undefined);
    const withPicture = book.files.find((f) => f.hasCover);
    const cover = await makeCovers(ctx.host, { ...(picture ? { image: picture } : {}), ...(withPicture ? { audio: abs(withPicture.path) } : {}) }, path.join(building, "covers"));

    if (firstPage) await rm(firstPage, { force: true });

    const stored: StoredBook = {
      book: { ...book.book, ...keptBytes, id, path: "", cover: cover ? `covers/${cover.hash}` : "", ...(book.book.ebook ? { ebook: "book.epub" } : {}), ...(pages ? { comic: pagesFile, pages: pages.length } : {}) },
      files,
      chapters: book.chapters,
      parts: book.parts,
      cover,
      ...(ebookBytes !== undefined ? { ebookBytes } : {}),
      ...(pages ? { pages } : {}),
      // A PDF's cover was drawn the way its pages are drawn now, and so will its pages be.
      ...(pdf ? { drawn: DRAWING } : {}),
    };
    // What Ribbon already worked out about the book comes in with it, so no device works it out again.
    const found = await findRecords(root, scanned);
    if (found) {
      const records = await carryRecords(found, building, []);
      if (records.length > 0) stored.records = records;
    }
    // Its loudness and silences: as measured before, or measured once here, from the copy.
    const analysis = (found && (await carriedAnalysis(found))) ?? (files.length > 0 ? await analyzeStored(ctx.host, building, stored) : null);
    if (analysis) stored.analysis = analysis;
    await writeFile(path.join(building, "book.json"), JSON.stringify(stored, null, 2));
    // Moved into place in the book's turn, as everything written there is (book-folder.ts).
    await inTurn(ctx.dataDir, id, async () => {
      await rename(building, final);
      ctx.index.add(id, fingerprint, stored, claims, ctx.addedBy, (ctx.now ?? Date.now)());
    });
    return { added: true, id };
  } catch (e) {
    await rm(building, { recursive: true, force: true });
    throw e;
  }
}

/**
 * A book that's on the server already: whatever records its folder has
 * that the server hasn't yet are carried in, so adding a folder again fills
 * in what an earlier add, or an earlier server, left behind.
 */
async function fillRecords(ctx: ImportContext, root: string, scanned: ScannedBook, id: string): Promise<void> {
  const found = await findRecords(root, scanned);
  if (!found) return;
  const carried = await carriedAnalysis(found);
  await inTurn(ctx.dataDir, id, async (book) => {
    const stored = await book.stored();
    if (!stored) return;
    const records = await carryRecords(found, book.dir, stored.records ?? []);
    await book.change((now) => {
      const more = records.filter((kind) => !now.records?.includes(kind));
      const analysis = now.analysis ?? carried ?? undefined;
      if (more.length === 0 && analysis === now.analysis) return now;
      return { ...now, ...(more.length > 0 ? { records: [...(now.records ?? []), ...more] } : {}), ...(analysis ? { analysis } : {}) };
    });
  });
}

/**
 * An audiobook on the server that came without its EPUB, given the one
 * beside it in the folder now: an EPUB put there after the book was added
 * joins it when the folder is added again, and the book is filled in,
 * searched, transcribed and read along like one that came with it. A book
 * that has an EPUB keeps the one it has. True when it was given one.
 */
async function addEbook(ctx: ImportContext, root: string, scanned: ScannedBook, id: string): Promise<boolean> {
  if (!scanned.book.ebook || scanned.files.length === 0) return false;
  const stored = await readStored(ctx.dataDir, id);
  if (!stored || stored.book.ebook || stored.files.length === 0) return false;
  const from = path.join(root, ...scanned.book.ebook.split("/"));
  const bytes = (await stat(from)).size;
  const free = await (ctx.freeBytes ?? freeBytes)(booksDir(ctx.dataDir));
  if (free < bytes + SPARE_BYTES) throw new Error(`there isn't room for its EPUB on the server's disk (${Math.round(bytes / 1024 ** 2)} MB, with ${Math.round(free / 1024 ** 2)} MB free).`);
  return inTurn(ctx.dataDir, id, async (book) => {
    // Deleted, or given one, since it was looked at.
    const here = await book.stored();
    if (!here || here.book.ebook) return false;
    // Copied beside its place and moved in when whole, so a book never has half an EPUB.
    const building = path.join(book.dir, `book.epub.adding-${randomBytes(4).toString("hex")}`);
    try {
      await copyIn(from, building, bytes);
      await rename(building, path.join(book.dir, "book.epub"));
    } catch (e) {
      await rm(building, { force: true });
      throw e;
    }
    await book.change((now) => ({ ...now, book: { ...now.book, ebook: "book.epub" }, ebookBytes: bytes }));
    ctx.index.giveEbook(id, bytes);
    return true;
  });
}

/** Bytes free on the disk that holds a folder. */
async function freeBytes(folder: string): Promise<number> {
  const disk = await statfs(folder);
  return disk.bavail * disk.bsize;
}

/** Copy a file into the server, a clone where the disk can make one, and check it all arrived. */
async function copyIn(from: string, to: string, expectedBytes?: number): Promise<void> {
  await mkdir(path.dirname(to), { recursive: true });
  await copyFile(from, to, constants.COPYFILE_FICLONE);
  if (expectedBytes !== undefined && (await stat(to)).size !== expectedBytes) throw new Error(`${path.basename(from)} didn't copy whole.`);
}
