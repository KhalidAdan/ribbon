import { bookId } from "./bookid";
import type { SharedMatch } from "./comicvine";
import { applyEdits, type SharedEdits } from "./edits";
import type { ScannedBook } from "./scan/scan";
import type { SeriesGroup, SeriesRecord } from "./series";
import type { Book, LoudnessMeasurement, SilenceRange } from "./types";

/** A server book's cover, before the picture itself: which picture it is, its shape, and its colours. */
export interface ServerCover {
  hash: string;
  /** Width over height. */
  aspect: number;
  /** The picture's average colour, `#rrggbb`. */
  colour: string;
  /** The colour its book is bound in on the bookcase, `#rrggbb` (bookcase/cloth.ts, `coverColour`). A server from before 0.53 doesn't send it. */
  cloth?: string;
}

/**
 * A book on a Ribbon server, as its library answer lists it
 * (packages/server/src/library/books.ts, `ListedBook`).
 */
export interface ServerBook {
  id: string;
  title: string;
  author: string;
  narrator: string;
  series: string;
  seriesIndex: number | null;
  durationMs: number;
  /** The audio's bytes, all files together. */
  sizeBytes: number;
  audio: boolean;
  ebook: boolean;
  /** The EPUB's bytes, when there is one. */
  ebookBytes: number | null;
  /** How many words its EPUB has, counted by the server from its text; null until it's read, and for a book with no EPUB. A server from before 0.32 doesn't send it. */
  words?: number | null;
  cover: ServerCover | null;
  /** A comic (docs/COMICS.md): its `sizeBytes` is its CBZ's. A server from before comics doesn't send it. */
  comic?: boolean;
  /** Its pages are a PDF's: the file a device keeps is `book.pdf`. A server from before PDFs doesn't send it. */
  pdf?: boolean;
  /** A comic's pages; null for any other book. */
  pages?: number | null;
  /** A comic read right to left, as its file says or a person's edit does; absent for any other. A server from before comics' directions were listed doesn't send it. */
  rightToLeft?: boolean;
  addedAt: string;
  /** The edits a person made to it, already laid over the fields above; absent when nobody edited it. */
  edited?: SharedEdits;
}

/**
 * A sentence a server's search found (packages/server/src/library/search.ts,
 * `Found`): the book, which sentence of its read-along it is, when it's read,
 * the contents entry it's under, and its words, the ones searched for marked
 * as [start, length] in `text` (UTF-16).
 */
export interface FoundSentence {
  book: string;
  sentence: number;
  ms: number;
  chapter: string | null;
  text: string;
  matches: [number, number][];
}

/**
 * A book's details beyond the listing's that a server sends with it in full:
 * a comic's own (docs/BOOK-DETAILS.md, section 4), which its edit form asks
 * for, and every book's others. A server from before comics had details of
 * their own sends none of a comic's.
 */
export type ServerBookDetails = Partial<Pick<Book, "rawTitle" | "subtitle" | "year" | "genres" | "rightToLeft" | "credits" | "issue" | "volume" | "collects" | "imprint" | "coverDate" | "onSale" | "storyArcs" | "comicvine">>;

/** A book in full, as the server sends it for a download (packages/server/src/library/books.ts, `StoredBook`). */
export interface ServerBookDetail {
  book: { id: string; title: string; author: string; narrator: string; series: string; seriesIndex: number | null; description?: string; isbn?: string; asin?: string; language?: string; publisher?: string; ebook?: string; comic?: string; sizeBytes?: number } & ServerBookDetails;
  files: { path: string; sizeBytes: number; durationMs: number }[];
  cover: ServerCover | null;
  ebookBytes?: number;
  /** The records that came in with it from its folder, by kind (`chapters`, `heard`, `aligned`, …): served as `records/<kind>.csv`. */
  records?: string[];
  /** Its loudness and silences, measured once on the server: a device that downloads it never measures it itself. */
  analysis?: { loudness: LoudnessMeasurement | null; silence: { file: number; ranges: SilenceRange[] }[] };
  /** The edits a person made to it, already laid over `book`; absent when nobody edited it. */
  edited?: SharedEdits;
  /** What ComicVine said of a comic matched there, laid under the edits, with its issue's page to link back to (comicvine.ts); absent when it isn't matched. */
  matched?: SharedMatch;
}

/**
 * A server's book as its files have it: the edits the server laid over it
 * taken off again. The desktop lays a book's edits over it itself (the
 * controller's `stamp`), and needs what the files say to take one back.
 */
export function filedBook(b: ServerBook): ScannedBook {
  const remote = remoteBook(b);
  return b.edited ? { ...remote, book: applyEdits(remote.book, b.edited.original) } : remote;
}

/** A downloaded book's details as its files have them, for the `metadata.opf` beside it: the edits are laid over it here. */
export function filedDetails(detail: ServerBookDetail): ServerBookDetail["book"] {
  return detail.edited ? applyEdits(detail.book, detail.edited.original) : detail.book;
}

/** How a folder being added to a server is going: the server's job reports it, and the desktop shows it. */
export interface ImportProgress {
  folder: string;
  /** Books the folder holds, once scanned. */
  found: number;
  added: number;
  /** Books already on the server, by their files or by an ISBN or ASIN. */
  skipped: number;
  /** Of those, audiobooks that came without their EPUB, given the one beside them in the folder now. */
  ebooks: number;
  failed: number;
  /** Records from the folder's position logs that the server hadn't got yet. */
  places: number;
  /** The book being copied now, if any. */
  current: string | null;
  /** One line per book skipped or failed, saying which and why. */
  notes: string[];
}

/** A job on the server: adding a folder, for now. */
export interface ServerJob {
  id: string;
  state: "waiting" | "running" | "done" | "failed";
  progress: ImportProgress;
  error: string | null;
}

/** A series of a server's library (packages/server/src/library/series.ts, `ServerSeries`): its books in order. */
export interface ServerSeries {
  id: string;
  name: string;
  /** Each book's `label` is what a list of the series calls a comic, "#7" or "Vol. 1", where it calls any other book "Book 2"; null for any other book. A server from before comics had details of their own doesn't send it. */
  books: { id: string; number: number | null; title: string | null; shelved: boolean; label?: string | null }[];
}

/**
 * A server's series as the shelf takes them (series.ts): each as a group,
 * with its books by their id on this device and each one's title as the
 * list shows it; and as a record of what's on the shelf, in the server's
 * order, with each book's number. The numbers are the record's, not the
 * group's, as a number a person set is: the series editor shows them in its
 * boxes, where they can be changed or cleared. Books the server doesn't
 * list are left out.
 */
export function seriesFromServer(series: readonly ServerSeries[], books: readonly ServerBook[]): { groups: SeriesGroup[]; records: SeriesRecord[] } {
  const here = new Map(books.map((b) => [b.id, localIdOf(b)]));
  const groups: SeriesGroup[] = [];
  const records: SeriesRecord[] = [];
  for (const s of series) {
    const members = s.books.flatMap((b) => (here.has(b.id) ? [{ ...b, local: here.get(b.id)! }] : []));
    if (members.length === 0) continue;
    const titled = members.filter((m) => m.title !== null);
    groups.push({
      key: s.id,
      name: s.name,
      bookIds: members.map((m) => m.local),
      ...(titled.length > 0 ? { titles: Object.fromEntries(titled.map((m) => [m.local, m.title!])) } : {}),
    });
    const choices = members.map((m, i) => ({ bookId: m.local, included: m.shelved, order: i + 1, ...(m.number !== null ? { number: m.number } : {}) }));
    records.push({ key: s.id, name: s.name, decidedAt: "", choices });
  }
  return { groups, records };
}

/** The width of cover kept on this device for the shelf: 2x of the 200 points it's drawn at. */
export const SHELF_COVER_WIDTH = 400;

/** Where a server's covers are kept in its folder on this device, by picture hash. */
export function serverCoverPath(hash: string): string {
  return `.ribbon/server-covers/${hash}-${SHELF_COVER_WIDTH}.jpg`;
}

/** The file a server's book of pages is kept as, there and on a device: a comic's archive, or a PDF. */
export function pagesFileOf(b: Pick<ServerBook, "pdf">): "book.cbz" | "book.pdf" {
  return b.pdf ? "book.pdf" : "book.cbz";
}

/**
 * The id a server's book has on this device. A downloaded book lives in a
 * folder named by its server id, so the scanner gives it
 * `bookId(serverId, audio bytes)` on every device alike, and its place,
 * synced from another device, finds it here before it's downloaded. A book
 * to read only is named by its EPUB, `<serverId>/book.epub`, and that
 * file's bytes (scan.ts, `buildReaderOnly`).
 */
export function localIdOf(b: Pick<ServerBook, "id" | "audio" | "sizeBytes" | "ebookBytes" | "comic" | "pdf">): string {
  // A comic or a PDF, like an EPUB alone, is one file in its folder on a device, and its id there is that file's.
  if (b.comic) return bookId(`${b.id}/${pagesFileOf(b)}`, b.sizeBytes);
  return b.audio ? bookId(b.id, b.sizeBytes) : bookId(`${b.id}/book.epub`, b.ebookBytes ?? 0);
}

/** A server's book that isn't on this device yet, as the shelf shows it. */
export function remoteBook(b: ServerBook): ScannedBook {
  return {
    book: {
      id: localIdOf(b),
      path: b.id,
      title: b.title,
      rawTitle: b.title,
      author: b.author,
      narrator: b.narrator,
      series: b.series,
      seriesIndex: b.seriesIndex,
      year: null,
      cover: b.cover ? serverCoverPath(b.cover.hash) : "",
      ...(b.ebook ? { ebook: `${b.id}/book.epub` } : {}),
      ...(b.comic ? { comic: `${b.id}/${pagesFileOf(b)}`, ...(typeof b.pages === "number" ? { pages: b.pages } : {}), ...(b.rightToLeft ? { rightToLeft: true } : {}) } : {}),
      durationMs: b.durationMs,
      sizeBytes: b.sizeBytes,
      fileCount: b.audio ? 1 : 0,
    },
    files: [],
    chapters: [],
    parts: [],
    remote: { serverId: b.id, audio: b.audio, ebook: b.ebook, cover: b.cover },
  };
}

/**
 * The `metadata.opf` written beside a downloaded book, so the scanner,
 * which reads that file (scan/sidefiles.ts), names it as the server does
 * rather than by its folder, which is a server id.
 */
export function opfFor(b: ServerBookDetail["book"]): string {
  const lines: string[] = [];
  const el = (name: string, text: string | undefined, attrs = "") => {
    if (text) lines.push(`    <${name}${attrs}>${escapeXml(text)}</${name}>`);
  };
  el("dc:title", b.title);
  split(b.author).forEach((a, i) => {
    el("dc:creator", a, ` id="author${i}"`);
    lines.push(`    <meta refines="#author${i}" property="role">aut</meta>`);
  });
  split(b.narrator).forEach((n, i) => {
    el("dc:contributor", n, ` id="narrator${i}"`);
    lines.push(`    <meta refines="#narrator${i}" property="role">nrt</meta>`);
  });
  if (b.series) {
    lines.push(`    <meta name="calibre:series" content="${escapeXml(b.series)}"/>`);
    if (b.seriesIndex !== null) lines.push(`    <meta name="calibre:series_index" content="${b.seriesIndex}"/>`);
  }
  el("dc:identifier", b.isbn ? `urn:isbn:${b.isbn}` : undefined);
  el("dc:identifier", b.asin ? `urn:asin:${b.asin}` : undefined);
  el("dc:description", b.description);
  el("dc:publisher", b.publisher);
  el("dc:language", b.language);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<package version="3.0" xmlns="http://www.idpf.org/2007/opf">`,
    `  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">`,
    ...lines,
    `  </metadata>`,
    `</package>`,
    "",
  ].join("\n");
}

/** "A, B & C" as the shelf shows several names, back into each name. */
function split(names: string): string[] {
  return names
    .split(/\s*(?:,|&|\band\b)\s*/)
    .map((n) => n.trim())
    .filter(Boolean);
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}
