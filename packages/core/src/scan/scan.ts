import { pipe, collect, flatMap, from, channel, tap, type Sink } from "@culvert/stream";
import { coalesce } from "../stream";
import type { Host, ScannedFile, ScanProgress } from "../host";
import type { AudioFile, Book, Chapter, Part } from "../types";
import { bookId } from "../bookid";
import { natcompare } from "../natsort";
import { RIBBON_DIR } from "./walk";
import { groupBooks, type BookGroup } from "./group";
import { probe } from "./probe";
import { orderKeys, parseNumbered, resolveMetadata, stripUnabridged, withSideFiles, type ResolvedMetadata } from "./metadata";
import { folderMarks, readSideFiles } from "./sidefiles";
import { buildChapters, applyCorrections, rowsToCorrections, type Correction } from "./chapters";
import { buildParts } from "./parts";
import { Reorder } from "./reorder";
import { booksToBytes, bytesToBooks, bytesToChapters, bytesToFiles, chaptersToBytes, filesToBytes, filesToRows, isStale, LIBRARY_DETAIL_COLUMN } from "./records";
import { bytesToRows, type Row } from "../csv";
import type { EditValues } from "../edits";
import { coverArgs } from "./cover";
import { bytesToEbooks, ebooksCsvIsCurrent, ebooksToBytes, pairByMetadata, packageFromTags, type EbookPackage } from "./ebooks";
import { readerOnly } from "../ebook";
import { bytesToComics, comicFromFiles, comicFromTags, comicsToBytes, keepsComicDetails, type ComicRecord } from "./comics";
import { namedComic } from "../comic-name";
import { archiveProblem, isPdfFile, pageOrder } from "../comic/pages";

export interface ScannedBook {
  book: Book;
  files: AudioFile[];
  chapters: Chapter[];
  /** The stories of an anthology, in order. Empty for a book that is one story. */
  parts: Part[];
  /** Files found but not yet read. Absent once the book is complete. */
  pending?: number;
  /** The id of the source folder the book came from; set by the app, not the scan. */
  source?: string;
  /** The book as the files describe it, when hand edits lie over `book`; set by the app. */
  original?: Book;
  /** The hand edits in effect; set by the app. */
  edits?: EditValues;
  /**
   * What ComicVine said of a comic in a folder, laid between `original` and
   * the edits (comicvine.ts, `withMatch`), and its issue's page to link back
   * to; absent when it isn't matched. Set by the app.
   */
  comicVineMatch?: import("../comicvine").ComicVineLayer;
  /** A book on a Ribbon server that isn't on this device yet: it downloads before it plays (core/server-books.ts). Set by the app. */
  remote?: RemoteBook;
}

/** What the shelf and the download need to know about a server's book before its files are here. */
export interface RemoteBook {
  /** The book's id on its server. */
  serverId: string;
  audio: boolean;
  ebook: boolean;
  /** Its cover's shape and colour, to lay the shelf out before the picture arrives. */
  cover: { hash: string; aspect: number; colour: string } | null;
}

export interface ScanOptions {
  signal?: AbortSignal;
  /** Live progress from the host scanner. */
  onProgress?: (p: ScanProgress) => void;
  /**
   * The library as it takes shape: first from folder names alone, then
   * with each book's tags, then durations, a few times a second. The
   * returned result is the complete list; this is what to paint before it
   * arrives.
   */
  onBooks?: (books: ScannedBook[]) => void;
  /** Skip files whose size and mtime match `.ribbon/files.csv`. Default true. */
  incremental?: boolean;
  /**
   * Library-relative paths, or folder prefixes, whose files are read
   * again even when unchanged: a book the listener asked to rescan.
   */
  forget?: string[];
  /** Write `.ribbon/*` records. Default true. */
  write?: boolean;
}

export interface ScanResult {
  books: ScannedBook[];
  errors: { path: string; message: string }[];
  probed: number;
  reused: number;
  /** Files the fast reader rejected that ffprobe then read. */
  rescued: number;
  elapsedMs: number;
  /**
   * Write the records. Already done when the scan ran with `write` on;
   * with it off, the caller decides when, so the shelf need not wait for
   * a slow share to accept two files.
   */
  save: () => Promise<void>;
  /** Where the time went, for the log. */
  timings: { recordsMs: number; scanMs: number; rescueMs: number; buildMs: number; writeMs: number; publishes: number; publishMs: number };
}

/** How often, at most, the streamed books are rebuilt and published. */
const PUBLISH_INTERVAL_MS = 120;

/** Everything on disk from the last scan, read once up front. */
interface Records {
  previous: Map<string, AudioFile>;
  /**
   * True when every file's tags are to be read again (records written
   * before the scan kept the details). `previous` still holds what was
   * known, so the shelf keeps showing it while the files are read.
   */
  reread: boolean;
  previousBooks: Map<string, Book>;
  /** What earlier scans read of each EPUB's package, by path. */
  previousEbooks: Map<string, EbookPackage>;
  /**
   * True when every EPUB's package is to be read again, once: ebooks.csv
   * was written before it kept a package's series, subjects and
   * translators. `previousEbooks` still holds what it did keep, so the
   * shelf shows each EPUB as it was until its package is read.
   */
  rereadEbooks: boolean;
  /** What earlier scans read of each comic, by path. */
  previousComics: Map<string, ComicRecord>;
  /**
   * True when every comic is to be read again: comics.csv was written
   * before comics kept their details (docs/BOOK-DETAILS.md, section 4).
   * `previousComics` still holds what it kept, so the shelf shows each
   * comic as it was while it is read.
   */
  rereadComics: boolean;
  corrections: Map<string, Correction[]>;
  filesCsv: Uint8Array | null;
  libraryCsv: Uint8Array | null;
  ebooksCsv: Uint8Array | null;
  comicsCsv: Uint8Array | null;
}

/**
 * Scan a library folder. The host walks and reads tags, streaming files
 * back as it goes; everything after that is a pure function of the file
 * list, so the books are rebuilt from whatever has arrived and published
 * through `onBooks` while the read continues. Chapter markers are not
 * read here: they are probed lazily by `ensureChapters` the first time a
 * book is opened, and cached in files.csv.
 */
export async function scanLibrary(host: Host, root: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const started = Date.now();
  let mark = started;
  const lap = () => {
    const now = Date.now();
    const ms = now - mark;
    mark = now;
    return ms;
  };
  const records = await readRecords(host, root, opts.incremental ?? true);
  const recordsMs = lap();
  const forget = opts.forget ?? [];
  const forgotten = (path: string) => forget.some((f) => path === f || path.startsWith(f.endsWith("/") ? f : `${f}/`));
  for (const path of [...records.previous.keys()]) if (forgotten(path)) records.previous.delete(path);
  for (const path of [...records.previousEbooks.keys()]) if (forgotten(path)) records.previousEbooks.delete(path);
  for (const path of [...records.previousComics.keys()]) if (forgotten(path)) records.previousComics.delete(path);
  // Anthology files recorded before stories had names are read again so theirs can be.
  for (const path of unnamedStories(records.previous)) records.previous.delete(path);
  // Nothing counts as known when every file is to be read again. An
  // EPUB whose package was read before is not opened again, unless what
  // was kept of it is from before its series and the rest; nor a comic,
  // unless its record is from before comics kept their details. A PDF
  // has no ComicInfo.xml to read again: its pages are all it has.
  const comicsKnown = [...records.previousComics.values()].filter((c) => !records.rereadComics || isPdfFile(c.path));
  const known = [...(records.reread ? [] : records.previous.values()), ...(records.rereadEbooks ? [] : records.previousEbooks.values()), ...comicsKnown].map((f) => ({ path: f.path, sizeBytes: f.sizeBytes, mtimeMs: f.mtimeMs }));

  // The host pushes batches of files; a channel turns them into a source,
  // and the pipeline folds them into the arrived set, rebuilds the shelf
  // at most once per window, and hands each shelf to the caller.
  const arrived = new Map<string, ScannedFile>();
  let publishes = 0;
  let publishMs = 0;
  const [writer, batches] = channel<ScannedFile[]>();
  let tail = Promise.resolve();
  const onFiles = opts.onBooks
    ? (files: ScannedFile[]) => {
        tail = tail.then(() => writer.write(files)).catch(() => undefined);
      }
    : undefined;
  const onBooks = opts.onBooks;
  const publishing = onBooks
    ? pipe(
        batches,
        tap((files) => {
          for (const f of files) arrived.set(f.path, f);
        }),
        coalesce(PUBLISH_INTERVAL_MS),
        rebuild(() => buildBooks(host, root, [...arrived.values()], records, [])),
        deliver((books) => {
          publishes++;
          onBooks(books);
        }),
      )
    : Promise.resolve();
  const rebuildTimer = (t: number) => (publishMs += Date.now() - t);

  const out = await host.scan(root, known, opts.onProgress, onFiles);
  await tail;
  await writer.close();
  await publishing;
  const scanMs = lap();

  function rebuild<T>(build: () => Promise<ScannedBook[]>) {
    return async function* (windows: AsyncIterable<T>) {
      for await (const _ of windows) {
        const t = Date.now();
        const books = await build();
        rebuildTimer(t);
        yield books;
      }
    };
  }

  const stage = (text: string) => opts.onProgress?.({ walked: out.walked, done: out.walked, stage: text });
  const unreadable = out.files.filter((f) => f.kind === "audio" && f.fresh && f.durationMs <= 0).length;
  if (unreadable > 0) stage(`Checking ${unreadable.toLocaleString()} ${unreadable === 1 ? "file" : "files"} the tag reader could not read…`);
  const rescued = await rescueUnreadable(host, root, out.files, opts.signal);
  const rescueMs = lap();
  stage("Organizing books…");
  const errors: ScanResult["errors"] = [];
  const books = await buildBooks(host, root, out.files, records, errors);
  const buildMs = lap();

  let saving: Promise<void> | null = null;
  const save = () => (saving ??= writeRecords(host, root, books, records, packagesOf(out.files, records), comicsOf(out.files, records)));
  if (opts.write ?? true) {
    stage("Saving the library…");
    await save();
  }
  const writeMs = lap();
  return {
    books,
    errors,
    probed: out.probed,
    reused: out.reused,
    rescued,
    elapsedMs: Date.now() - started,
    save,
    timings: { recordsMs, scanMs, rescueMs, buildMs, writeMs, publishes, publishMs },
  };
}

/** A sink that hands every item to `fn`. */
function deliver<T>(fn: (item: T) => void): Sink<T> {
  return async (source) => {
    for await (const item of source) fn(item);
  };
}

/** Group a file list into books. Pure, apart from `errors` collecting the unreadable. */
async function buildBooks(host: Host, root: string, files: readonly ScannedFile[], records: Records, errors: ScanResult["errors"]): Promise<ScannedBook[]> {
  const groups = groupBooks(files.map((f) => ({ relPath: f.path, absPath: host.join(root, ...f.path.split("/")), name: f.name, sizeBytes: f.sizeBytes, mtimeMs: f.mtimeMs })));
  const byPath = new Map(files.map((f) => [f.path, f]));
  const packages = packagesOf(files, records);
  const comics = comicsOf(files, records);
  const books = await pipe(
    from(groups),
    async function* (source) {
      for await (const group of source) {
        const b = group.comic ? buildComic(group, byPath, comics) : group.audio.length > 0 ? buildBook(group, byPath, records, errors, packages) : buildReaderOnly(group, byPath, packages);
        if (b) yield b;
      }
    },
    collect(),
  );
  return pairElsewhere(books, packages);
}

/**
 * What is known of each EPUB's package, by path: read on this pass, or
 * by an earlier one when the file is unchanged or still being read.
 * An EPUB nobody has read yet has none.
 */
function packagesOf(files: readonly ScannedFile[], records: Records): Map<string, EbookPackage> {
  const out = new Map<string, EbookPackage>();
  for (const f of files) {
    if (f.kind !== "ebook") continue;
    const was = records.previousEbooks.get(f.path);
    if (f.fresh && !f.pending) {
      // Read again unchanged and nothing came back (a share that dropped as it was read, say): what was read before stands.
      const unread = Object.keys(f.tags).length === 0 && was && !isStale(was, f);
      out.set(f.path, unread ? was : packageOf(f));
      continue;
    }
    // Being read again, it is what it was until it is; changed and not read, it is unknown.
    if (was && (f.pending || !isStale(was, f))) out.set(f.path, was);
  }
  return out;
}

/**
 * Each EPUB's package as its tags say, worked out once for each file the
 * host sends rather than on every rebuild: the shelf is rebuilt as often
 * as every PUBLISH_INTERVAL_MS while a scan streams in, and reading a
 * package's metadata (`parseOpf`) is the part of a rebuild that isn't
 * cheap. Kept by the very file the host sent, and let go with it.
 */
const packageByFile = new WeakMap<ScannedFile, EbookPackage>();
function packageOf(f: ScannedFile): EbookPackage {
  let p = packageByFile.get(f);
  if (!p) packageByFile.set(f, (p = packageFromTags(f, f.tags, f.hasCover)));
  return p;
}

/**
 * What is known of each comic, by path: read on this pass, or by an
 * earlier one when the file is unchanged or still being read.
 */
function comicsOf(files: readonly ScannedFile[], records: Records): Map<string, ComicRecord> {
  const out = new Map<string, ComicRecord>();
  for (const f of files) {
    if (f.kind !== "comic" && f.kind !== "pdf") continue;
    if (f.fresh && !f.pending) {
      out.set(f.path, comicFromTags(f, f.tags));
      continue;
    }
    const was = records.previousComics.get(f.path);
    if (was && (f.pending || !isStale(was, f))) out.set(f.path, was);
  }
  return out;
}

/**
 * A comic (docs/COMICS.md, section 4): one CBZ, one book. Unlike an EPUB
 * it is on the shelf before it is read, named by its file, since it will
 * never pair with anything; its details and its page count arrive with
 * its record, and its name, byline and place are made from those
 * (comic-name.ts). Its cover is its first page, made after the shelf is up.
 */
function buildComic(group: BookGroup, byPath: Map<string, ScannedFile>, comics: Map<string, ComicRecord>): ScannedBook | null {
  const path = group.comic!;
  const file = byPath.get(path);
  if (!file) return null;
  const record = comics.get(path);
  const id = bookId(group.path, file.sizeBytes);
  const folder = path.split("/").slice(-2, -1)[0] ?? "";
  const { title, rawTitle, series, year, genres, publisher, description, language, rightToLeft, ...own } = comicFromFiles(record, group.name, folder);
  // In the order a comic's fields have always come in, its own details after them, so what the server answers changes only by what is new.
  const book: Book = namedComic({
    id,
    path: group.path,
    title,
    rawTitle,
    author: "",
    narrator: "",
    series,
    seriesIndex: null,
    year,
    ...details({ publisher: publisher ?? "", description: description ?? "", language: language ?? "", genres: genres ?? [] }),
    cover: record && record.pages > 0 ? `${RIBBON_DIR}/covers/${id}.jpg` : "",
    comic: path,
    ...(record ? { pages: record.pages } : {}),
    ...(rightToLeft ? { rightToLeft } : {}),
    ...own,
    durationMs: 0,
    sizeBytes: file.sizeBytes,
    fileCount: 0,
  });
  return { book, files: [], chapters: [], parts: [], ...(!record && file.pending ? { pending: 1 } : {}) };
}

/**
 * A book that is only an EPUB (docs/READING.md, section 2): named by its
 * package, else by its file name, with no audio. Its series, genres and
 * translators are its package's too (docs/BOOK-DETAILS.md, section 2, "A
 * text"); a person's edits lie over them, and a series made or changed by
 * hand stands over the one it names (series.ts), as for any book. Its ISBN
 * is the text edition's, so it is not the book's. None while the EPUB is
 * still being read for the first time: it may yet pair with an audiobook.
 *
 * An EPUB that goes with an audiobook names nothing of it: the audiobook
 * is named by its tags and side files, as it always was.
 */
function buildReaderOnly(group: BookGroup, byPath: Map<string, ScannedFile>, packages: Map<string, EbookPackage>): ScannedBook | null {
  const path = group.ebook!;
  const file = byPath.get(path);
  if (!file) return null;
  const pkg = packages.get(path);
  if (!pkg && file.pending) return null;
  const id = bookId(group.path, file.sizeBytes);
  const title = pkg?.title.trim() || group.name;
  const year = pkg?.date.match(/\d{4}/)?.[0];
  const translators = pkg?.translators ?? [];
  const book: Book = {
    id,
    path: group.path,
    title,
    rawTitle: title,
    author: authorsOf(pkg?.authors ?? []),
    narrator: "",
    series: pkg?.series ?? "",
    seriesIndex: pkg?.seriesIndex ?? null,
    year: year ? Number(year) : null,
    ...details({ genres: pkg?.subjects ?? [], publisher: pkg?.publisher ?? "", description: pkg?.description ?? "", language: pkg?.language ?? "" }),
    cover: pkg?.hasCover ? `${RIBBON_DIR}/covers/${id}.jpg` : "",
    ebook: path,
    ...(translators.length > 0 ? { credits: { translators } } : {}),
    durationMs: 0,
    sizeBytes: file.sizeBytes,
    fileCount: 0,
  };
  return { book, files: [], chapters: [], parts: [] };
}

/** A package's authors as one line the shelf splits again: by commas when every name has a space, else by semicolons. */
function authorsOf(authors: readonly string[]): string {
  return authors.join(authors.every((a) => /\s/.test(a.trim())) ? ", " : "; ");
}

/**
 * EPUBs folder pairing left alone, paired with audiobooks elsewhere in
 * the library by ISBN, or by title and author, when that is unique both
 * ways. An EPUB that pairs stops being a book of its own.
 */
function pairElsewhere(books: ScannedBook[], packages: Map<string, EbookPackage>): ScannedBook[] {
  const alone = books.filter((b) => readerOnly(b.book) && packages.has(b.book.ebook!));
  const lacking = books.filter((b) => b.files.length > 0 && !b.book.ebook);
  if (alone.length === 0 || lacking.length === 0) return books;
  const pairs = pairByMetadata(
    lacking.map((b) => b.book),
    alone.map((b) => packages.get(b.book.ebook!)!),
  );
  if (pairs.size === 0) return books;
  const gone = new Set<string>();
  const ebookFor = new Map<string, string>();
  for (const [e, a] of pairs) {
    gone.add(alone[e]!.book.id);
    ebookFor.set(lacking[a]!.book.id, alone[e]!.book.ebook!);
  }
  return books
    .filter((b) => !gone.has(b.book.id))
    .map((b) => {
      const ebook = ebookFor.get(b.book.id);
      if (!ebook) return b;
      const cover = b.book.cover || (packages.get(ebook)?.hasCover ? `${RIBBON_DIR}/covers/${b.book.id}.jpg` : "");
      return { ...b, book: { ...b.book, ebook, cover } };
    });
}

/**
 * Covers that still need extracting: books with a picture in a file but
 * no cover image yet. Runs after the library is on screen, one book at a
 * time, and reports each book as its cover lands. The host copies the
 * picture bytes out of the tag when it can; ffmpeg is the fallback.
 * Returns the books that changed.
 */
export async function extractMissingCovers(
  host: Host,
  root: string,
  books: readonly ScannedBook[],
  onCover?: (book: ScannedBook) => void,
  signal?: AbortSignal,
): Promise<ScannedBook[]> {
  const prefix = `${RIBBON_DIR}/covers/`;
  const coversDir = host.join(root, RIBBON_DIR, "covers");
  let existing: Set<string> | null = null;
  const changed: ScannedBook[] = [];
  for (const b of books) {
    if (signal?.aborted) break;
    if (!b.book.cover.startsWith(prefix) || b.pending) continue;
    if (existing === null) {
      // One listing for the whole pass instead of one existence check per book.
      try {
        existing = new Set((await host.readDir(coversDir)).filter((e) => e.isFile).map((e) => e.name));
      } catch {
        existing = new Set();
      }
    }
    const name = b.book.cover.slice(prefix.length);
    if (existing.has(name)) continue;
    if (b.book.comic) {
      if (await comicCover(host, root, b.book)) {
        existing.add(name);
        changed.push(b);
        onCover?.(b);
      }
      continue;
    }
    // The audio's picture, else the cover the EPUB's package names.
    const src = b.files.find((f) => f.hasCover)?.path ?? b.book.ebook;
    if (!src) continue;
    const fromEbook = src === b.book.ebook;
    const abs = host.join(root, ...b.book.cover.split("/"));
    const srcAbs = host.join(root, ...src.split("/"));
    let ok = false;
    if (host.extractCover) {
      try {
        ok = await host.extractCover(srcAbs, abs);
      } catch {
        ok = false;
      }
    }
    if (!ok && !fromEbook) {
      await host.mkdir(coversDir);
      ok = (await host.run("ffmpeg", coverArgs(srcAbs, abs), signal)).code === 0;
    }
    if (ok) {
      existing.add(name);
      changed.push(b);
      onCover?.(b);
    }
  }
  return changed;
}

/** How wide a comic's cover is made: the shelf's widest drawing of one, at 2x. A page itself is several times that. */
export const COMIC_COVER_WIDTH = 800;

/**
 * A comic's cover: its first page, made small. The archive's list is read
 * here, lazily and once, rather than at the scan, so the scan stays one
 * small read per comic; an archive that isn't a comic's is left alone.
 */
async function comicCover(host: Host, root: string, book: Book): Promise<boolean> {
  const abs = host.join(root, ...book.comic!.split("/"));
  // A PDF's cover is its first page drawn, by whatever on the host draws one.
  if (isPdfFile(book.comic!)) return host.pdfCover ? host.pdfCover(abs, host.join(root, ...book.cover.split("/")), COMIC_COVER_WIDTH).catch(() => false) : false;
  if (!host.comicEntries || !host.comicCover) return false;
  try {
    const entries = await host.comicEntries(abs);
    if (archiveProblem(entries)) return false;
    const first = pageOrder(entries.map((e) => e.name))[0];
    if (!first) return false;
    return await host.comicCover(abs, first, host.join(root, ...book.cover.split("/")), COMIC_COVER_WIDTH);
  } catch {
    return false;
  }
}

/**
 * The fast tag reader is strict; ffmpeg is not. Any fresh audio file it
 * could not read gets one ffprobe pass here, eight at a time, so a book
 * with an odd header is still a book. Returns how many were rescued.
 */
async function rescueUnreadable(host: Host, root: string, files: ScannedFile[], signal?: AbortSignal): Promise<number> {
  const failed = files.filter((f) => f.kind === "audio" && f.fresh && f.durationMs <= 0);
  if (failed.length === 0) return 0;
  const results = await pipe(
    from(failed),
    flatMap(
      (f: ScannedFile) =>
        (async function* () {
          try {
            const r = await probe(host, host.join(root, ...f.path.split("/")), signal);
            if (r.durationMs > 0) {
              f.durationMs = r.durationMs;
              f.tags = { ...r.tags, ...f.tags };
              f.hasCover = f.hasCover || r.hasCover;
              f.chapters = r.chapters;
              f.chaptersKnown = true;
              yield true;
              return;
            }
          } catch {
            /* still unreadable: the caller reports it */
          }
          yield false;
        })(),
      { concurrency: 8 },
    ),
    collect(),
  );
  return results.filter(Boolean).length;
}

/** Which part of an anthology a file belongs to, 0-based, or -1. */
function partIndexOf(group: BookGroup, relPath: string): number {
  return group.parts ? group.parts.findIndex((p) => relPath.startsWith(p.path + "/")) : -1;
}

/** Files of an anthology whose record carries no story name: written before stories were recorded. */
function unnamedStories(previous: Map<string, AudioFile>): string[] {
  const entries = [...previous.values()].map((f) => ({ relPath: f.path, absPath: "", name: f.path.slice(f.path.lastIndexOf("/") + 1), sizeBytes: f.sizeBytes, mtimeMs: f.mtimeMs }));
  const out: string[] = [];
  for (const g of groupBooks(entries)) {
    if (!g.parts) continue;
    for (const a of g.audio) if (!previous.get(a.relPath)?.part) out.push(a.relPath);
  }
  return out;
}

/**
 * What to call each story. The album tag names it when every story has
 * one and no two agree, which is a novella tagged with its own title.
 * When the tags all name the anthology instead, or are missing, the
 * numbered folder names stand, without their numbers. Files read on an
 * earlier pass carry no tags here; their record remembers the name.
 */
function partNames(group: BookGroup, byPath: Map<string, ScannedFile>, records: Records): string[] {
  const parts = group.parts ?? [];
  const tagged = parts.map((p) => stripUnabridged(commonest(p.audio.map((a) => byPath.get(a.relPath)?.tags.album ?? ""))) || commonest(p.audio.map((a) => records.previous.get(a.relPath)?.part ?? "")));
  const distinct = tagged.every(Boolean) && new Set(tagged).size === tagged.length;
  return distinct ? tagged : parts.map((p) => p.name);
}

/** The most common non-empty value, ties to the first seen. */
function commonest(values: readonly string[]): string {
  const counts = new Map<string, number>();
  let best = "";
  let bestCount = 0;
  for (const v of values) {
    if (!v) continue;
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

function buildBook(group: BookGroup, byPath: Map<string, ScannedFile>, records: Records, errors: ScanResult["errors"], packages: Map<string, EbookPackage> = new Map()): ScannedBook | null {
  const files: AudioFile[] = [];
  const freshTags: Record<string, string>[] = [];
  let pending = 0;
  const partTitles = partNames(group, byPath, records);
  // Files read on an earlier pass carry no tags here; their record, or the part's own book record from before it was folded in, has the author.
  const partAuthors = (group.parts ?? []).map((p) => commonest(p.audio.map((a) => byPath.get(a.relPath)?.tags.artist ?? byPath.get(a.relPath)?.tags.album_artist ?? "")) || commonest(p.audio.map((a) => records.previous.get(a.relPath)?.partAuthor ?? "")) || records.previousBooks.get(p.path)?.author || "");
  for (const entry of group.audio) {
    const s = byPath.get(entry.relPath);
    if (!s) continue;
    const part = partIndexOf(group, entry.relPath);
    // Every file of a story carries its name, so the parts fall out of the file list alone.
    const story = part >= 0 ? { part: partTitles[part]!, partAuthor: partAuthors[part]! } : { part: "", partAuthor: "" };
    if (!s.fresh && !s.pending) {
      const cached = records.previous.get(entry.relPath);
      if (cached) {
        files.push({ ...cached, ...story, sizeBytes: entry.sizeBytes, mtimeMs: entry.mtimeMs });
        continue;
      }
    }
    if (s.pending) {
      pending++;
      // Being read again: until it is, it is what it was, length and chapters included.
      const was = records.previous.get(entry.relPath);
      if (was) {
        files.push({ ...was, ...story, sizeBytes: entry.sizeBytes, mtimeMs: entry.mtimeMs });
        continue;
      }
      files.push({ path: entry.relPath, order: 0, durationMs: 0, sizeBytes: entry.sizeBytes, mtimeMs: entry.mtimeMs, title: "", ...story, disc: 1, track: 0, hasCover: false, coverFile: "", chapters: [], chaptersProbed: false });
      continue;
    }
    if (s.durationMs <= 0 && Object.keys(s.tags).length === 0) {
      errors.push({ path: entry.relPath, message: "could not read this file" });
      continue;
    }
    const keys = orderKeys(s.tags);
    freshTags.push(s.tags);
    files.push({
      path: entry.relPath,
      order: 0,
      durationMs: s.durationMs,
      sizeBytes: entry.sizeBytes,
      mtimeMs: entry.mtimeMs,
      title: s.tags.title ?? "",
      ...story,
      // Stories play in their numbered order, whatever the disc tags say.
      disc: part >= 0 ? part + 1 : keys.disc,
      track: keys.track,
      hasCover: s.hasCover,
      coverFile: s.cover,
      chapters: s.chapters,
      chaptersProbed: s.chaptersKnown,
    });
  }
  if (files.length === 0) return null;
  orderFiles(files);

  // A loose file is its own book with the file's path as the group path.
  // A one-file book in its own folder is not loose: its folder still
  // names it, and a numbered folder still wins.
  const isLooseRootFile = group.audio.length === 1 && group.path === group.audio[0]!.relPath;
  const parentName = group.path.includes("/") ? group.path.slice(0, group.path.lastIndexOf("/")).split("/").pop() ?? "" : "";
  const metaFromFiles =
    freshTags.length > 0
      ? resolveMetadata(
          freshTags.map((tags) => ({ durationMs: 0, tags, hasCover: false, chapters: [], codec: "", sampleRate: 0, channels: 0 })),
          isLooseRootFile ? "" : group.name,
          group.name,
          isLooseRootFile ? "" : parentName,
        )
      : cachedMetadata(records.previousBooks.get(group.path), group.name, isLooseRootFile ? "" : parentName);
  // What metadata.opf, desc.txt and reader.txt say goes over the tags.
  const sideTexts = (group.side ?? []).map((f) => ({ name: f.name, text: byPath.get(f.relPath)?.tags.text ?? "" })).filter((f) => f.text);
  const meta = sideTexts.length > 0 ? withSideFiles(metaFromFiles, readSideFiles(sideTexts), !!parseNumbered(folderMarks(group.name).name)) : metaFromFiles;

  // An anthology by several hands is by "Various"; by one hand, by that hand.
  const distinctAuthors = new Set(partAuthors.filter(Boolean));
  if (group.parts && distinctAuthors.size > 1) meta.author = "Various";
  else if (group.parts && distinctAuthors.size === 1 && !meta.author) meta.author = [...distinctAuthors][0]!;

  const sizeBytes = files.reduce((s, f) => s + f.sizeBytes, 0);
  const durationMs = files.reduce((s, f) => s + f.durationMs, 0);
  const id = bookId(group.path, sizeBytes);
  // A picture in the audio first, else the cover of the EPUB that goes with it.
  const extracted = files.some((f) => f.hasCover) || (!!group.ebook && !!packages.get(group.ebook)?.hasCover);
  const cover = group.covers[0]?.relPath ?? files.find((f) => f.coverFile)?.coverFile ?? (extracted ? `${RIBBON_DIR}/covers/${id}.jpg` : "");

  let chapters = buildChapters(files);
  const kept = records.corrections.get(id) ?? [];
  const before = kept.length > 0 ? orderBefore(files, records) : null;
  const corrections = before ? new Reorder(before, files).corrections(kept) : kept;
  if (corrections.length > 0) chapters = applyCorrections(chapters, corrections, durationMs, files).chapters;
  const parts = buildParts(files);

  const book: Book = {
    id,
    path: group.path,
    title: meta.title,
    rawTitle: meta.rawTitle,
    author: meta.author,
    narrator: meta.narrator,
    series: meta.series,
    seriesIndex: meta.seriesIndex,
    year: meta.year,
    ...details(meta),
    cover,
    ...(group.ebook ? { ebook: group.ebook } : {}),
    durationMs,
    sizeBytes,
    fileCount: files.length,
  };
  return pending > 0 ? { book, files, chapters, parts, pending } : { book, files, chapters, parts };
}

/**
 * The order a book's files play in, and each file's place in it.
 *
 * Their tags': disc, then track, then natural filename, with untracked
 * files last when only some are tracked. But tags can contradict themselves
 * where the names don't: a book put together from several releases keeps
 * each one's disc numbers, so its first file says disc 5; an intro named
 * "00" is track 0, which reads as no track at all, and plays last. So when
 * the tags don't count through the book (`tagsCount`) and the files' names
 * do ("01 - Minas Tirith", "02 - The Passing of the Grey Company"), it's the
 * order of the names.
 */
export function orderFiles(files: AudioFile[]): void {
  const anyTrack = files.some((f) => f.track > 0);
  files.sort((a, b) => {
    if (a.disc !== b.disc) return a.disc - b.disc;
    if (anyTrack && a.track !== b.track) {
      if (a.track === 0) return 1;
      if (b.track === 0) return -1;
      return a.track - b.track;
    }
    return natcompare(a.path, b.path);
  });
  const numbers = tagsCount(files) ? null : numbersInNames(files);
  if (numbers) files.sort((a, b) => numbers.get(a)! - numbers.get(b)!);
  files.forEach((f, i) => (f.order = i));
}

/** Whether files in the order of their tags count through the book: 1, 2, 3, …, each disc from 1 or on from the disc before. */
function tagsCount(files: readonly AudioFile[]): boolean {
  return files.every((f, i) => {
    const last = files[i - 1];
    return f.track === (last?.track ?? 0) + 1 || (f.track === 1 && f.disc > last!.disc);
  });
}

/**
 * The number each file's name starts with, when those alone put the book in
 * order: every file has one, no two the same, all in one folder. Null for
 * any other book: numbers that start again on each disc, discs or stories
 * in folders of their own, or names that don't all start with a number.
 */
function numbersInNames(files: readonly AudioFile[]): Map<AudioFile, number> | null {
  const numbers = new Map<AudioFile, number>();
  const folders = new Set<string>();
  for (const f of files) {
    const slash = f.path.lastIndexOf("/");
    const number = f.path.slice(slash + 1).match(/^\s*(\d+)/)?.[1];
    if (!number || f.part) return null;
    folders.add(f.path.slice(0, slash + 1));
    numbers.set(f, Number(number));
  }
  return folders.size === 1 && new Set(numbers.values()).size === files.length ? numbers : null;
}

/** A book's files in the order the last scan kept them, when they play in another now; null when nothing moved. */
function orderBefore(files: readonly AudioFile[], records: Records): AudioFile[] | null {
  const before = files.flatMap((f) => records.previous.get(f.path) ?? []).sort((a, b) => a.order - b.order);
  return before.length === files.length && before.some((f, i) => f.path !== files[i]!.path) ? before : null;
}

/** What was worked out from a book's narration, kept by its clock: made again, or taken from its server again, when its files change order. */
const WORKED_OUT = ["heard", "aligned", "silence", "chapters"];
/** What people set about a book by its clock: moved with its files. */
const SET_BY_HAND = ["corrections", "pairing"];

/**
 * A book whose files play in another order than the last scan had them in
 * (`orderFiles` changed, or their tags did): what's kept beside it by its
 * clock is for the old order. What was set by hand moves with the files;
 * what Ribbon worked out is dropped, to be worked out again.
 */
async function reorderRecords(host: Host, root: string, book: ScannedBook, before: readonly AudioFile[]): Promise<void> {
  const reorder = new Reorder(before, book.files);
  const record = (kind: string) => host.join(root, RIBBON_DIR, kind, `${book.book.id}.csv`);
  for (const kind of SET_BY_HAND) {
    const kept = await readIfExists(host, record(kind));
    const moved = kept && (await reorder.record(kind, kept));
    if (moved) await host.writeFile(record(kind), moved);
  }
  for (const kind of WORKED_OUT) await host.remove(record(kind)).catch(() => undefined);
}

/**
 * Read embedded chapter markers with ffprobe for any file of the book
 * that has not been probed yet, then rebuild the chapters and keep them
 * beside the book. Returns the book unchanged when nothing was pending.
 *
 * Keeping them beside the book is a cache for next time: the chapters
 * read are returned either way. A folder that cannot be written (read
 * only from here, or a share that refuses renames) still gets its
 * chapters for this session, and `onUnsaved` is told why they were not
 * kept.
 */
export async function ensureChapters(host: Host, root: string, book: ScannedBook, signal?: AbortSignal, onUnsaved?: (e: unknown) => void): Promise<ScannedBook> {
  const pending = book.files.filter((f) => !f.chaptersProbed);
  if (pending.length === 0) return book;
  const files = book.files.map((f) => ({ ...f }));
  let changed = false;
  for (const f of files) {
    if (f.chaptersProbed) continue;
    if (signal?.aborted) return book;
    try {
      const r = await probe(host, host.join(root, ...f.path.split("/")), signal);
      f.chapters = r.chapters;
      if (r.durationMs > 0 && Math.abs(r.durationMs - f.durationMs) > 2000) f.durationMs = r.durationMs;
      // ffprobe sees pictures the tag reader can miss (second ID3 tags, odd containers).
      if (r.hasCover) f.hasCover = true;
      f.chaptersProbed = true;
      changed = true;
    } catch {
      // Leave it unprobed; the inferred chapter stands.
    }
  }
  if (!changed) return book;
  const durationMs = files.reduce((s, f) => s + f.durationMs, 0);
  let chapters = buildChapters(files);
  const corrections = await readCorrections(host, root, book.book.id);
  if (corrections.length > 0) chapters = applyCorrections(chapters, corrections, durationMs, files).chapters;
  let cover = book.book.cover;
  if (!cover && files.some((f) => f.hasCover)) {
    const candidate = `${RIBBON_DIR}/covers/${book.book.id}.jpg`;
    try {
      const done = await extractMissingCovers(host, root, [{ book: { ...book.book, cover: candidate }, files, chapters, parts: book.parts }], undefined, signal);
      if (done.length > 0) cover = candidate;
    } catch {
      // A cover that cannot be kept beside the book waits for the next time.
    }
  }
  const updated: ScannedBook = { book: { ...book.book, durationMs, cover }, files, chapters, parts: buildParts(files) };
  try {
    await updateFileRows(host, root, updated);
    await host.mkdir(host.join(root, RIBBON_DIR, "chapters"));
    await host.writeFile(host.join(root, RIBBON_DIR, "chapters", `${book.book.id}.csv`), await chaptersToBytes(chapters));
  } catch (e) {
    onUnsaved?.(e);
  }
  return updated;
}

/** The file's bytes, or null when it cannot be read. One round trip, not two. */
async function readIfExists(host: Host, path: string): Promise<Uint8Array | null> {
  try {
    return await host.readFile(path);
  } catch {
    return null;
  }
}

/** Every record the scan needs, read concurrently and once. */
async function readRecords(host: Host, root: string, incremental: boolean): Promise<Records> {
  const dir = host.join(root, RIBBON_DIR);
  const encoder = new TextEncoder();
  const [filesCsv, libraryCsv, ebooksCsv, comicsCsv, correctionFiles] = await Promise.all([
    incremental ? readIfExists(host, host.join(dir, "files.csv")) : Promise.resolve(null),
    readIfExists(host, host.join(dir, "library.csv")),
    incremental ? readIfExists(host, host.join(dir, "ebooks.csv")) : Promise.resolve(null),
    incremental ? readIfExists(host, host.join(dir, "comics.csv")) : Promise.resolve(null),
    host.readTextDir(host.join(dir, "corrections")),
  ]);
  let previousEbooks = new Map<string, EbookPackage>();
  if (ebooksCsv) {
    try {
      previousEbooks = await bytesToEbooks(ebooksCsv);
    } catch {
      /* read them again */
    }
  }
  // An ebooks.csv from before a package's series, subjects and translators
  // were kept has none of them: every EPUB's package is read once more,
  // this once, as a changed EPUB's is, streamed in after the shelf has
  // painted. What it does keep still shows until each package is read.
  const rereadEbooks = !!ebooksCsv && !ebooksCsvIsCurrent(ebooksCsv);
  let previousComics = new Map<string, ComicRecord>();
  if (comicsCsv) {
    try {
      previousComics = await bytesToComics(comicsCsv);
    } catch {
      /* read them again */
    }
  }
  // Records from before comics kept their details keep only some of what
  // each comic's files say: read every comic once more, this once, after
  // the shelf has painted, as on a first scan. Until each is read, it
  // shows as those records have it.
  const rereadComics = !!comicsCsv && !keepsComicDetails(comicsCsv);
  const previous = new Map<string, AudioFile>();
  // Records from before the scan kept descriptions, genres and the rest
  // carry none of them: read every file's tags once more, this once. What
  // they do say (lengths, chapters) still shows until each file is read.
  const detailed = !libraryCsv || new TextDecoder().decode(libraryCsv.subarray(0, 512)).split("\n", 1)[0]!.includes(LIBRARY_DETAIL_COLUMN);
  const reread = !!filesCsv && !detailed;
  if (filesCsv) {
    try {
      for (const list of (await bytesToFiles(filesCsv)).values()) for (const f of list) previous.set(f.path, f);
    } catch {
      /* a bad cache is just a full rescan */
    }
  }
  const previousBooks = new Map<string, Book>();
  if (libraryCsv) {
    try {
      for (const b of await bytesToBooks(libraryCsv)) previousBooks.set(b.path, b);
    } catch {
      /* ignore */
    }
  }
  const corrections = new Map<string, Correction[]>();
  for (const f of correctionFiles) {
    if (!f.name.endsWith(".csv")) continue;
    try {
      const list = rowsToCorrections((await bytesToRows(encoder.encode(f.text))).rows);
      if (list.length > 0) corrections.set(f.name.slice(0, -4), list);
    } catch {
      /* ignore */
    }
  }
  return { previous, reread, previousBooks, previousEbooks, rereadEbooks, previousComics, rereadComics, corrections, filesCsv, libraryCsv, ebooksCsv, comicsCsv };
}

/**
 * Metadata for a book whose files are all unchanged, or not yet read. The
 * folder-name rule is re-applied here so a curated numbered folder wins
 * even when the record was written before that rule existed.
 */
function cachedMetadata(b: Book | undefined, rawFolderName: string, parentFolderName = ""): ResolvedMetadata {
  const marks = folderMarks(rawFolderName);
  const folderName = marks.name;
  const numbered = parseNumbered(folderName);
  const parent = parentFolderName ? (parseNumbered(parentFolderName)?.name ?? parentFolderName) : "";
  const verbatim = folderName.trim();
  if (!b) {
    return { title: verbatim, rawTitle: verbatim, author: "", narrator: marks.narrator ?? "", series: numbered ? parent : "", seriesIndex: numbered ? numbered.index : null, year: marks.year ?? null, ...(marks.asin ? { asin: marks.asin } : {}) };
  }
  if (!numbered) return { title: b.title, rawTitle: b.rawTitle, author: b.author, narrator: b.narrator, series: b.series, seriesIndex: b.seriesIndex, year: b.year, ...details(b) };
  return { title: verbatim, rawTitle: verbatim, author: b.author, narrator: b.narrator, series: b.series || parent, seriesIndex: numbered.index, year: b.year, ...details(b) };
}

/** The optional fields of a book or its metadata, only those that say something. */
function details(m: Partial<ResolvedMetadata>): Partial<Book> {
  const out: Partial<Book> = {};
  if (m.subtitle) out.subtitle = m.subtitle;
  if (m.genres && m.genres.length > 0) out.genres = m.genres;
  if (m.publisher) out.publisher = m.publisher;
  if (m.description) out.description = m.description;
  if (m.language) out.language = m.language;
  if (m.isbn) out.isbn = m.isbn;
  if (m.asin) out.asin = m.asin;
  return out;
}

async function readCorrections(host: Host, root: string, id: string) {
  const bytes = await readIfExists(host, host.join(root, RIBBON_DIR, "corrections", `${id}.csv`));
  if (!bytes) return [];
  try {
    return rowsToCorrections((await bytesToRows(bytes)).rows);
  } catch {
    return [];
  }
}

function sameBytes(a: Uint8Array | null, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Write library.csv, files.csv, ebooks.csv and comics.csv, but only the ones that changed. */
async function writeRecords(host: Host, root: string, books: readonly ScannedBook[], records: Records, packages: Map<string, EbookPackage>, comicRecords: Map<string, ComicRecord>): Promise<void> {
  const dir = host.join(root, RIBBON_DIR);
  // Before files.csv says the new order, which is what says they have been moved.
  for (const b of books) {
    const before = orderBefore(b.files, records);
    if (before) await reorderRecords(host, root, b, before);
  }
  const library = await booksToBytes(books.map((b) => b.book));
  const fileRows: Row[] = [];
  for (const b of books) fileRows.push(...filesToRows(b.book.id, b.files));
  const files = await filesToBytes(fileRows);
  const ebooks = await ebooksToBytes([...packages.values()]);
  const comics = await comicsToBytes([...comicRecords.values()]);
  const writes = [
    { name: "library.csv", bytes: library, changed: !sameBytes(records.libraryCsv, library) },
    { name: "files.csv", bytes: files, changed: !sameBytes(records.filesCsv, files) },
    // Kept only once there is something in it, so a library without EPUBs gains no file.
    { name: "ebooks.csv", bytes: ebooks, changed: !sameBytes(records.ebooksCsv, ebooks) && (packages.size > 0 || !!records.ebooksCsv) },
    // The same for comics.
    { name: "comics.csv", bytes: comics, changed: !sameBytes(records.comicsCsv, comics) && (comicRecords.size > 0 || !!records.comicsCsv) },
  ].filter((w) => w.changed);
  if (writes.length === 0) {
    await mirrorRecords(host, root, library, files);
    return;
  }
  if (host.writeTextFiles) {
    const decoder = new TextDecoder();
    await host.writeTextFiles(writes.map((w) => ({ path: host.join(dir, w.name), text: decoder.decode(w.bytes) })));
  } else {
    await host.mkdir(dir);
    for (const w of writes) await host.writeFile(host.join(dir, w.name), w.bytes);
  }
  await mirrorRecords(host, root, library, files);
}

/** Keep the local mirror current. Best effort: a failure changes nothing. */
async function mirrorRecords(host: Host, root: string, library: Uint8Array, files: Uint8Array): Promise<void> {
  if (!host.recordsMirror) return;
  try {
    const decoder = new TextDecoder();
    await host.recordsMirror.write(root, { library: decoder.decode(library), files: decoder.decode(files) });
  } catch {
    /* the mirror is a convenience */
  }
}

/** Rewrite files.csv and library.csv with one book's rows replaced. */
async function updateFileRows(host: Host, root: string, book: ScannedBook): Promise<void> {
  const path = host.join(root, RIBBON_DIR, "files.csv");
  const existing = await readIfExists(host, path);
  const byBook = existing ? await bytesToFiles(existing) : new Map<string, AudioFile[]>();
  byBook.set(book.book.id, book.files);
  const rows: Row[] = [];
  for (const [id, files] of byBook) rows.push(...filesToRows(id, files));
  await host.writeFile(path, await filesToBytes(rows));
  const libPath = host.join(root, RIBBON_DIR, "library.csv");
  const lib = await readIfExists(host, libPath);
  if (lib) {
    const books = await bytesToBooks(lib);
    const i = books.findIndex((b) => b.id === book.book.id);
    if (i >= 0) {
      books[i] = book.book;
      await host.writeFile(libPath, await booksToBytes(books));
    }
  }
}

/**
 * Load the last scan without touching the audio files. The local mirror
 * is tried first, because it answers in a millisecond where a network
 * volume takes hundreds; otherwise library.csv, files.csv and the
 * chapters folder come from beside the books, all read at once. No
 * per-book I/O either way.
 */
export async function loadLibrary(host: Host, root: string): Promise<ScannedBook[] | null> {
  const mirror = await host.recordsMirror?.read(root).catch(() => null);
  if (mirror) {
    const encoder = new TextEncoder();
    return assemble(await bytesToBooks(encoder.encode(mirror.library)), await bytesToFiles(encoder.encode(mirror.files)), new Map());
  }
  const dir = host.join(root, RIBBON_DIR);
  const [lib, filesCsv, chapterFiles] = await Promise.all([
    readIfExists(host, host.join(dir, "library.csv")),
    readIfExists(host, host.join(dir, "files.csv")),
    host.readTextDir(host.join(dir, "chapters")),
  ]);
  if (!lib) return null;
  const books = await bytesToBooks(lib);
  const files = filesCsv ? await bytesToFiles(filesCsv) : new Map<string, AudioFile[]>();
  return assemble(books, files, new Map(chapterFiles.map((t) => [t.name, t.text])));
}

function assemble(books: Book[], files: Map<string, AudioFile[]>, chaptersByName: Map<string, string>): Promise<ScannedBook[]> {
  const encoder = new TextEncoder();
  return pipe(
    from(books),
    async function* (source) {
      for await (const book of source) {
        const bookFiles = files.get(book.id) ?? [];
        // In the order they play in now, from the first paint, whatever order the last scan kept; chapters kept in that order aren't its own.
        const kept = bookFiles.map((f) => f.path);
        orderFiles(bookFiles);
        const moved = bookFiles.some((f, i) => f.path !== kept[i]);
        const text = moved ? undefined : chaptersByName.get(`${book.id}.csv`);
        let chapters: Chapter[] = text ? await bytesToChapters(encoder.encode(text)) : [];
        if (chapters.length === 0) chapters = buildChapters(bookFiles);
        yield { book, files: bookFiles, chapters, parts: buildParts(bookFiles) };
      }
    },
    collect(),
  );
}
