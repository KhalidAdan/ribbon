import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildParts } from "@ribbon/core/scan/parts";
import { Reorder } from "@ribbon/core/scan/reorder";
import { orderFiles } from "@ribbon/core/scan/scan";
import type { AudioFile } from "@ribbon/core/types";
import { inTurn, type BookInTurn } from "./book-folder.ts";
import type { BookIndex, FilledIn, StoredBook } from "./books.ts";
import { audioFingerprint } from "./fingerprint.ts";

/**
 * Books whose files play in another order than they were added in, put right.
 *
 * A book's files are put in order once, when it's added, and kept so in its
 * `book.json`. When the way that's worked out changes (core's `orderFiles`:
 * by the numbers in the files' names, where their tags contradict
 * themselves), a book added before is put in the new order here, once,
 * when the server starts.
 *
 * Everything kept about the book by its clock goes with the file it was in
 * (core's `Reorder`): its chapters, its silences, and its records, the
 * transcript among them, so no device has to transcribe it again. The rest
 * is worked out again by the jobs that follow at every start: where its
 * transcript's phrases are in its text (place.ts), the names of its chapters
 * (hydrate.ts), and the frames of its MP3s, kept by each file's place
 * (frames.ts).
 *
 * A place or a bookmark in the book isn't moved: it's kept in each device's
 * own log, which only that device adds to (docs/POSITION-FORMAT.md).
 *
 * Its records can't be changed in one step with its `book.json`, so they're
 * written beside first, and the order in `book.json` says how far it got:
 *
 *     old order ──records written to `reordered/`──▶ old order, `reordered/` full
 *         ▲                                              │ book.json written
 *         └── stopped here: started again                ▼
 *     new order ◀──records moved into place── new order, `reordered/` full
 *                                              (stopped here: finished at the next start)
 */

/** Where a book's records wait, in the new order, until its `book.json` is. */
const ASIDE = "reordered";

/** How putting the books in order went: how many were, and the ones that couldn't be, left as they were. */
export interface PutInOrder {
  moved: number;
  failed: string[];
}

export async function putFilesInOrder(dataDir: string, index: BookIndex): Promise<PutInOrder> {
  const done: PutInOrder = { moved: 0, failed: [] };
  for (const { id, audio } of index.list()) {
    if (!audio) continue;
    try {
      if (await inTurn(dataDir, id, (book) => putInOrder(book, id, index))) done.moved++;
    } catch {
      // A drive that stopped answering, a file gone from the book's folder: tried again at the next start.
      done.failed.push(id);
    }
  }
  return done;
}

/** One book, in its turn. Whether its files were in another order. */
async function putInOrder(book: BookInTurn, id: string, index: BookIndex): Promise<boolean> {
  const stored = await book.stored();
  if (!stored) return false;
  const aside = path.join(book.dir, ASIDE);
  const files = inOrder(stored.files);
  if (files.every((f, i) => f.path === stored.files[i]!.path)) {
    await takeFrom(aside, path.join(book.dir, "records"));
    return false;
  }
  const reorder = new Reorder(stored.files, files);
  const fingerprint = await audioFingerprint(files.map((f) => ({ absPath: path.join(book.dir, ...f.path.split("/")), sizeBytes: f.sizeBytes })));

  await rm(aside, { recursive: true, force: true });
  await mkdir(aside, { recursive: true });
  for (const name of await readdir(path.join(book.dir, "records")).catch(() => [] as string[])) {
    if (!name.endsWith(".csv")) continue;
    const moved = await reorder.record(name.slice(0, -".csv".length), await readFile(path.join(book.dir, "records", name)));
    if (moved) await writeFile(path.join(aside, name), moved);
  }
  await rm(path.join(book.dir, "frames"), { recursive: true, force: true });
  index.refingerprint(id, fingerprint);
  await book.change((now) => reordered(now, files, reorder));
  await takeFrom(aside, path.join(book.dir, "records"));
  return true;
}

/** A book's files in the order they play in, the stored ones left as they are. */
function inOrder(files: readonly AudioFile[]): AudioFile[] {
  const now = files.map((f) => ({ ...f }));
  orderFiles(now);
  return now;
}

/** A book's record with its files in their new order, and what it says by their clock or their places moved with them. */
function reordered(stored: StoredBook, files: AudioFile[], reorder: Reorder): StoredBook {
  // Placed again in the text by what was said, now that it's said in order.
  const { placed: _, ...rest } = stored;
  const next: StoredBook = { ...rest, files, chapters: reorder.chapters(stored.chapters), parts: buildParts(files) };
  if (stored.analysis) next.analysis = { ...stored.analysis, silence: stored.analysis.silence.map((s) => ({ ...s, file: reorder.file(s.file) })).sort((a, b) => a.file - b.file) };
  if (stored.filled) next.filled = unnamed(stored.filled);
  return next;
}

/** What the server filled in, without the names it gave the chapters by their places: worked out again (hydrate.ts). */
function unnamed({ chapters: _, ...filled }: FilledIn): FilledIn {
  return { ...filled, from: "" };
}

/** Move the records waiting in `aside` into place, over the ones in the old order. */
async function takeFrom(aside: string, records: string): Promise<void> {
  if (!(await stat(aside).catch(() => null))) return;
  for (const name of await readdir(aside)) await rename(path.join(aside, name), path.join(records, name));
  await rm(aside, { recursive: true, force: true });
}
