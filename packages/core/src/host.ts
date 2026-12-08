/**
 * The only seam between core and the outside world. Node implements it
 * for tests and the CLI; Tauri implements it over plugin-fs, plugin-shell
 * and a few Rust commands. Core never imports anything else that touches
 * I/O.
 */

import type { Source } from "@culvert/stream";
import type { Chapter } from "./types";

export interface DirEntry {
  name: string;
  isDir: boolean;
  isFile: boolean;
}

export interface FileStat {
  sizeBytes: number;
  mtimeMs: number;
  isDir: boolean;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type Tool = "ffprobe" | "ffmpeg";

/** What the caller already knows about a file, so the scan can skip it. */
export interface KnownFile {
  path: string;
  sizeBytes: number;
  mtimeMs: number;
}

/** One file from a library scan. Audio fields are set only when `fresh`. */
export interface ScannedFile {
  /** Library-relative, forward slashes. */
  path: string;
  name: string;
  /**
   * Side files (metadata.opf, desc.txt, reader.txt) come back as "text"
   * with their contents in tags.text. An EPUB is "ebook": when fresh, its
   * package's title, author (semicolons between names), isbn (spaces
   * between), language, publisher, date and description are its tags,
   * `opf` is the package's `<metadata>` element as written (core reads its
   * series, subjects and translators: core/scan/ebooks.ts), and hasCover
   * says the package names a cover image. A CBZ is "comic":
   * when fresh, `pages` is how many pictures its archive lists and
   * `comicinfo` is its ComicInfo.xml as text, when it has one
   * (core/scan/comics.ts reads both). A PDF is "pdf": when fresh, `pages`
   * is how many pages it has, counted by whatever on the host can read one.
   */
  kind: "audio" | "image" | "text" | "ebook" | "comic" | "pdf";
  sizeBytes: number;
  mtimeMs: number;
  /** True when tags were read on this pass; false means "unchanged, reuse". */
  fresh: boolean;
  /**
   * True while the file has been found but not yet read. Appears only in
   * streamed batches; a scan's final result has no pending files.
   */
  pending: boolean;
  durationMs: number;
  /** Lower-cased tag names. */
  tags: Record<string, string>;
  hasCover: boolean;
  /** Library-relative path of a cover image the scanner wrote out of the
   *  file's tag, or empty when it did not. */
  cover: string;
  /** True when embedded chapter markers were actually read. */
  chaptersKnown: boolean;
  chapters: Chapter[];
}

export interface ScanProgress {
  /** Total files once the walk is complete; 0 while still walking. */
  walked: number;
  done: number;
  /** Files discovered so far while the walk is still running. */
  found?: number;
  /** What is happening after the tag read, for the progress line. */
  stage?: string;
}

export interface ScanOutput {
  files: ScannedFile[];
  walked: number;
  probed: number;
  reused: number;
  elapsedMs: number;
}

export interface TextFile {
  name: string;
  text: string;
}

export interface Host {
  readDir(path: string): Promise<DirEntry[]>;
  stat(path: string): Promise<FileStat>;
  exists(path: string): Promise<boolean>;
  readFile(path: string): Promise<Uint8Array>;
  /** Atomic: written to a sibling temp file and renamed into place. */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /**
   * Add bytes to the end of a file, creating it if needed. Not atomic: an
   * interrupted append can leave a partial last line, which the position
   * log tolerates. Optional: hosts without it read, add and rewrite.
   */
  appendFile?(path: string, data: Uint8Array): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Move a file or folder within the same volume. */
  rename(from: string, to: string): Promise<void>;
  /**
   * Whether ffmpeg and ffprobe can run here: not on iOS, which starts no
   * processes. Without them, loudness and silence, bookmark clips and the
   * read-along export are left out, and `run` answers at once that the tool
   * is not there. Absent means they can.
   */
  tools?: boolean;
  /** Run ffprobe or ffmpeg to completion. Never throws on non-zero exit. */
  run(tool: Tool, args: string[], signal?: AbortSignal): Promise<RunResult>;
  /**
   * Run a tool and stream its stderr as lines while it runs, so a
   * parser can fold the output live and an abort ends the stream. ffmpeg
   * reports everything on stderr. Optional: hosts without it are given
   * the finished transcript from `run` instead.
   */
  stream?(tool: Tool, args: string[], signal?: AbortSignal): Source<string>;
  join(...parts: string[]): string;
  /** A stable, human-readable name for this machine. */
  deviceName(): Promise<string>;
  /**
   * Walk a library and read tags from every audio file, the package of
   * every EPUB and the archive list of every comic not in `known`, in one
   * call. Implementations are free to
   * do this in parallel and without ffprobe. `onFiles` receives files as
   * they are found and as they are read: first the whole walk with
   * unread audio and EPUBs marked pending, then finished files, each
   * replacing its pending entry.
   */
  scan(root: string, known: KnownFile[], onProgress?: (p: ScanProgress) => void, onFiles?: (files: ScannedFile[]) => void): Promise<ScanOutput>;
  /**
   * Search Audible's catalog by title and author, and give back its answer
   * as JSON text. The catalog sends no CORS headers, so a page cannot ask
   * it; the host does. Optional: hosts without network access leave it out.
   */
  catalogSearch?(title: string, author: string, region: string): Promise<string>;
  /**
   * Ask ComicVine's API one of the requests core makes (comicvine.ts), with
   * the person's key, for a comic in a folder (docs/BOOK-DETAILS.md,
   * section 7): its HTTP status, 0 when ComicVine couldn't be reached, and
   * its answer as text. Its API sends no CORS headers, so a page cannot ask
   * it; the host does, building only ComicVine's addresses. How often it is
   * asked is core's (comicvine-gate.ts). Optional: hosts without network
   * access leave it out, and comics there aren't looked up.
   */
  comicVineAsk?(key: string, request: import("./comicvine").CvRequest): Promise<{ status: number; body: string }>;
  /** The small picture of a run's first cover, from ComicVine's own hosts only, or null when there's none to fetch. Optional, with `comicVineAsk`. */
  comicVinePicture?(url: string): Promise<Uint8Array | null>;
  /** Open a page of ComicVine's in the system's browser: a matched comic's link back. Only ComicVine's pages. Optional. */
  comicVineOpen?(url: string): Promise<void>;
  /**
   * Open an EPUB where it sits and give back its book model
   * (docs/READING.md, `ribbon-ebook/1`) as JSON text. Rejects with a
   * message starting "drm:" for a locked book and "unreadable:" for
   * anything else. Optional: hosts without the Rust side leave it out.
   */
  openEbook?(path: string): Promise<string>;
  /**
   * Read an EPUB's package for a scan: its metadata as tags (see
   * ScannedFile) and whether it names a cover. Null when it cannot be
   * read. Only the reference scanner asks; Tauri's scanner reads
   * packages itself. Optional.
   */
  readEbookPackage?(path: string): Promise<{ tags: Record<string, string>; hasCover: boolean } | null>;
  /**
   * Every file in a comic's archive, by name, with its size unpacked and
   * packed: read from the archive's own list, with no page opened. Rejects
   * when the file is not a zip. Optional: hosts that can't open one leave
   * it out, and their comics have no cover and can't be read.
   */
  comicEntries?(path: string): Promise<import("./comic/pages").ArchiveEntry[]>;
  /**
   * One entry of a comic's archive, whole. For the reference scanner and
   * the server, which read ComicInfo.xml and pages in their own process;
   * Tauri's scanner reads ComicInfo.xml itself and serves pages by address,
   * since bytes of this size are slow to bring through a command. Optional.
   */
  comicEntry?(path: string, entry: string): Promise<Uint8Array>;
  /**
   * Make a comic's cover from one of its pages: a JPEG at `target`, no
   * wider than `width`, so the shelf never decodes a page at full size.
   * Resolves false when the page can't be read as a picture. Optional.
   */
  comicCover?(path: string, entry: string, target: string, width: number): Promise<boolean>;
  /**
   * How many pages a PDF has (docs/COMICS.md, section 12), read from the
   * file in ranges. Rejects for a file that isn't a PDF, or is locked.
   * Optional: hosts with nothing that reads a PDF leave it out, and their
   * PDFs are shelved with no page count.
   */
  pdfPages?(path: string): Promise<number>;
  /**
   * Make a PDF's cover: its first page drawn as a JPEG at `target`, no
   * wider than `width`. Resolves false when it can't be drawn. Optional.
   */
  pdfCover?(path: string, target: string, width: number): Promise<boolean>;
  /**
   * Hear the first `seconds` of each clip with a whisper.cpp model on this
   * machine (#65): one answer per clip, null when a clip could not be
   * heard. Optional: hosts without the Rust side, or without ffmpeg (a
   * phone), leave it out.
   */
  speechOpenings?(model: string, clips: { path: string; startMs: number }[], seconds: number, language: string | null): Promise<(string | null)[]>;
  /**
   * Everything said in stretches of audio, `seconds` from each clip's start,
   * phrase by phrase with times in ms of its file, and when each word starts
   * where the model said (#57): one answer per clip, null when a clip could
   * not be heard, which is never the same as nothing said in it (#152).
   * Optional, as above.
   */
  speechTranscribe?(model: string, clips: { path: string; startMs: number }[], seconds: number, language: string | null, gentle?: boolean): Promise<({ startMs: number; endMs: number; words: string; wordMs?: number[] }[] | null)[]>;
  /**
   * Keep the computer from going to sleep while `on`, for transcribing
   * through the night (#158); the display still sleeps. Optional: only a
   * machine that hears has it.
   */
  stayAwake?(on: boolean): Promise<void>;
  /**
   * How long since anyone touched the computer, a key or the mouse
   * anywhere, in milliseconds; null where the system can't say. Still
   * here? goes by it (still-here.ts). Absent where there is no such thing.
   */
  idleMs?(): Promise<number | null>;
  /** Index a book's MP3s ahead of their first seek, in the background. Optional. */
  audioPrepare?(paths: string[]): Promise<void>;
  /** Make a read-along EPUB from a plan (core/reading/export.ts); resolves to its path. Optional. */
  exportEbook?(plan: import("./reading/export").ExportPlan, onProgress: (done: number, total: number) => void): Promise<string>;
  /** Download the speech model into the app's own folder; resolves to its path. */
  downloadSpeechModel?(onProgress: (done: number, total: number) => void): Promise<string>;
  /** True when a file looks like a whisper.cpp model. */
  speechModelOk?(path: string): Promise<boolean>;
  /**
   * Download one file of a book from a Ribbon server, straight to disk at
   * `target`, as the person signed in (`token`): through a `.part` file,
   * carrying on from one a stopped download left (docs/SERVER.md, section 8).
   * Optional: hosts without it can't keep a server's books.
   */
  serverDownload?(url: string, token: string, target: string, size: number, onProgress: (done: number, total: number) => void): Promise<void>;
  /** The space free on the disk that holds `path`, in bytes. Optional. */
  freeSpace?(path: string): Promise<number>;
  /** Every small text file in a directory, in one call. */
  readTextDir(dir: string): Promise<TextFile[]>;
  /**
   * Copy the picture embedded in an audio file to `target`, reading only
   * the picture bytes; for an EPUB, the cover image its package names.
   * Resolves false when there is none the host can find; the caller may
   * then try ffmpeg on audio. Optional: hosts without a native tag reader
   * leave it out.
   */
  extractCover?(src: string, target: string): Promise<boolean>;
  /**
   * Write several small text files in one call, each atomically (temp
   * file and rename) with parent folders created. Optional: hosts
   * without it get one `writeFile` per file.
   */
  writeTextFiles?(files: { path: string; text: string }[]): Promise<void>;
  /**
   * A local copy of a library's records (library.csv and files.csv as
   * text), kept beside the app so opening a library never waits on a
   * slow volume. The records beside the books remain the truth; this is
   * only what to paint first. Optional.
   */
  recordsMirror?: {
    read(root: string): Promise<{ dir: string; library: string; files: string; positions: string | null; covers: string[] } | null>;
    write(root: string, parts: { library?: string; files?: string; positions?: string }): Promise<void>;
    /** Copy covers in (skipping ones already there); resolves to every cover name present. */
    covers(root: string, covers: { name: string; src: string }[]): Promise<string[]>;
  };
}
