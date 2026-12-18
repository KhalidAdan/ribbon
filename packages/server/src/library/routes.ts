import type { ComicPanels } from "./panels.ts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import path from "node:path";
import { nodeHost } from "@ribbon/host-node/node";
import { signedIn, type Auth } from "../auth.ts";
import type { Events } from "../events.ts";
import type { Jobs } from "../jobs.ts";
import type { Places } from "../places.ts";
import { inTurn, readStored, removeBookDir } from "./book-folder.ts";
import { bookDir, type BookIndex, type KeptEdits } from "./books.ts";
import { coverFrom } from "./chosen-cover.ts";
import { EDIT_FIELDS, readAlongOff, sharedEdits, type EditValues } from "@ribbon/core/edits";
import { recordRows } from "./chapters.ts";
import { transcriptFromRows } from "@ribbon/core/reading/narration";
import { stretchesOf, untranscribed } from "@ribbon/core/reading/transcript";
import type { Mp3Frames } from "./frames.ts";
import { stateOf, type ReadAlongState, type ReadAlongs } from "./readalong.ts";
import type { SearchIndex } from "./search.ts";
import type { LibrarySeries, SeriesBookChange } from "./series.ts";
import { importFolder, type ImportProgress } from "./importer.ts";
import { findFolder } from "./folders.ts";
import { booksToHydrate, hydrateBooks } from "./hydrate.ts";
import { booksToDescribe, describeBooks, type Catalog, type DescribeProgress } from "./describe.ts";
import { startMatching } from "./comic-match.ts";
import type { ComicVine } from "./comicvine.ts";

/**
 * The order the admin's devices transcribe books in: the ones still missing
 * minutes first, the fewest missing first, since a book a few minutes short
 * reads along after seconds of hearing where a whole one takes half an hour.
 * Among equals, the order they came in (newest first, from the route). A
 * book whose read-along is turned off never gets here: the route leaves it
 * out, so no machine spends hours on a transcript nobody will read along.
 */
export function inTranscribingOrder<T extends { done: number; total: number }>(books: T[]): T[] {
  const left = (b: T) => b.total - b.done;
  return [...books].sort((a, b) => Number(left(a) === 0) - Number(left(b) === 0) || left(a) - left(b));
}

/**
 * The admin's side of the library: adding a folder of books, or one book's
 * own folder (`POST /api/library/import-book`), following the job that does it, deleting a book, editing a book's details for everyone
 * (`PUT /api/books/:id/edits`, its fields as edited, a cover chosen for
 * it, and its read-along turned off or back on), and making, changing and deleting a
 * series (`POST /api/series`, `PUT` and `DELETE /api/series/:id`, each with
 * its name and its books in order). And how every book reads along
 * (`GET /api/library/readalong`), so a book left by chapter is never found
 * only on the TV. The listing the apps read comes in its own routes.
 */
export function libraryRoutes(
  app: FastifyInstance,
  deps: { auth: Auth; jobs: Jobs; books: BookIndex; places: Places; series: LibrarySeries; events: Events; frames: Mp3Frames; readAlongs: ReadAlongs; search: SearchIndex; catalog: Catalog | null; comicVine: ComicVine | null; panels: ComicPanels; dataDir: string; folders: string[] },
): void {
  const host = nodeHost();

  // Adding a folder of books, or a folder that is one book's own (`asBook`): its files loose in it one book, not a book
  // each (importer.ts). The book's has an address of its own, so a desktop that asks a server from before it is told the
  // address isn't there, and nothing is added, rather than the server making a book of every file.
  const importing = (asBook: boolean) => async (request: FastifyRequest<{ Body: { folder?: unknown } }>, reply: FastifyReply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can add books." });
    const picked = typeof request.body?.folder === "string" ? request.body.folder.trim() : "";
    if (!picked) return reply.code(400).send({ error: "Give the folder's full path." });
    // Picked on another computer, perhaps a Windows one: found under the folders the server reads, or taken as it is.
    const folder = (await findFolder(picked, deps.folders)) ?? picked;
    if (!path.isAbsolute(folder)) {
      const where = deps.folders.length > 0 ? `in ${deps.folders.join(" or ")}` : "on its machine: give the server the folder your share is mounted at (RIBBON_FOLDERS)";
      return reply.code(400).send({ error: `The server can't find ${picked} ${where}.` });
    }
    const first: ImportProgress = { folder, found: 0, added: 0, skipped: 0, ebooks: 0, failed: 0, places: 0, current: null, notes: [] };
    const job = deps.jobs.start(
      "import",
      first,
      async (report) => {
        // Every device showing the library hears of each book as it's added, or given its EPUB, so shelves fill as the import
        // goes, and the admin's devices with a graphics card start transcribing what can be now.
        let added = 0;
        let ebooks = 0;
        const done = await importFolder({ host, dataDir: deps.dataDir, index: deps.books, addedBy: me.id, places: deps.places }, folder, (progress) => {
          report(progress);
          if (progress.added > added) {
            added = progress.added;
            deps.events.toEveryone({ type: "books", data: { added } });
          }
          if (progress.ebooks > ebooks) {
            ebooks = progress.ebooks;
            deps.events.toEveryone({ type: "books", data: { ebooks } });
          }
        }, { asBook });
        // What the folder knew of their places is theirs now, on every device they have.
        if (done.places > 0) deps.events.toPerson(me.id, { type: "places", data: {} });
        // The new books join the series they belong to, or make new ones.
        if (deps.series.find(deps.books.list(), Date.now()) > 0) deps.events.toEveryone({ type: "series", data: {} });
        // The new books' MP3s are indexed now, so the TV's first play from a moment doesn't wait on reading a whole file;
        // what they came without is filled in from their EPUBs; and their sentences are indexed, so they can be searched.
        await deps.frames.indexMissing(deps.books);
        if (deps.readAlongs.available) await hydrateBooks(deps.readAlongs, deps.dataDir, await booksToHydrate(deps.dataDir, deps.books), () => undefined);
        await deps.search.indexAll(deps.books, deps.readAlongs, deps.dataDir);
        // The ones still without a description get the catalog's, once this job is done (describe.ts).
        const catalog = deps.catalog;
        if (catalog) deps.jobs.start<DescribeProgress>("describe", { books: 0, done: 0, described: 0, current: null }, async (report) => describeBooks(catalog, deps.dataDir, await booksToDescribe(deps.dataDir, deps.books), report), me.id);
        // And the comics whose files name their issue on ComicVine are matched to it, one at a time (comic-match.ts).
        if (deps.comicVine) startMatching({ ...deps, comicVine: deps.comicVine }, me.id);
        return done;
      },
      me.id,
    );
    return reply.code(202).send({ job });
  };
  app.post("/api/library/import", importing(false));
  app.post("/api/library/import-book", importing(true));

  // Deleting a book: its files go from here, and from every device that downloaded it as each hears (the library answer lists it as deleted). Everyone's places in it stay theirs.
  app.delete<{ Params: { id: string } }>("/api/books/:id", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can delete books." });
    const id = request.params.id;
    if (!deps.books.remove(id, me.id, Date.now())) return reply.code(404).send({ error: "No such book on this server." });
    // Off the list first, so nobody starts a download of it; then out of search, and its files, once whatever is writing there has
    // finished (book-folder.ts).
    deps.search.remove(id);
    deps.panels.forget(id);
    await removeBookDir(deps.dataDir, id).catch((e: unknown) => request.log.warn({ err: e }, `could not remove the files of deleted book ${id}`));
    deps.events.toEveryone({ type: "books", data: { deleted: id } });
    return reply.code(204).send();
  });

  // A book's details as the admin corrected them, from the desktop's edit form, in place of the edits it had, and a cover chosen for it:
  // every device lists it so (books.ts), and hears it changed. Two at once: the last one stands.
  app.put<{ Params: { id: string }; Body: unknown }>("/api/books/:id/edits", { bodyLimit: EDIT_BYTES }, async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can edit the library's books." });
    const asked = editsAsked(request.body);
    if (!asked) return reply.code(400).send({ error: "Give the book's edited fields, each as text, and a cover as a picture, or null for its own." });
    const id = request.params.id;
    if (!deps.books.has(id)) return reply.code(404).send({ error: "No such book on this server." });
    // The picture made into the book's cover sizes, as a cover found on import is; one that can't be read changes nothing.
    const cover = asked.cover ? await coverFrom(host, deps.dataDir, id, asked.cover) : asked.cover;
    if (cover === "gone") return reply.code(404).send({ error: "No such book on this server." });
    if (cover === null && asked.cover) return reply.code(400).send({ error: "That picture can't be read: choose a JPEG, PNG or WebP image." });
    deps.books.saveEdits(id, asked.edits, me.id);
    if (cover !== undefined) deps.books.chooseCover(id, cover, me.id, asked.edits.updatedAt);
    deps.events.toEveryone({ type: "books", data: { edited: id } });
    return { edits: asked.edits, cover: deps.books.chosenCover(id) };
  });

  app.post<{ Body: unknown }>("/api/series", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can change the library's series." });
    const asked = seriesAsked(request.body);
    if (!asked) return reply.code(400).send({ error: "Give the series a name and its books, in order." });
    const made = deps.series.create(asked.name, asked.books, me.id, Date.now());
    if (!made) return reply.code(400).send({ error: "None of those books is on this server." });
    deps.events.toEveryone({ type: "series", data: {} });
    return reply.code(201).send({ series: made });
  });

  app.put<{ Params: { id: string }; Body: unknown }>("/api/series/:id", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can change the library's series." });
    const asked = seriesAsked(request.body);
    if (!asked) return reply.code(400).send({ error: "Give the series a name and its books, in order." });
    const saved = deps.series.save(request.params.id, asked.name, asked.books, me.id, Date.now());
    if (!saved) return reply.code(404).send({ error: "No such series on this server." });
    deps.events.toEveryone({ type: "series", data: {} });
    return { series: saved };
  });

  app.delete<{ Params: { id: string } }>("/api/series/:id", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can change the library's series." });
    if (!deps.series.drop(request.params.id, me.id, Date.now())) return reply.code(404).send({ error: "No such series on this server." });
    deps.events.toEveryone({ type: "series", data: {} });
    return reply.code(204).send();
  });

  // Every book with text and narration: where its read-along stands (readalong.ts, `stateOf`), the ones a person needs to look at first.
  app.get("/api/library/readalong", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can see how the library reads along." });
    reply.header("cache-control", "no-store");
    const books = [];
    // One at a time: a book whose transcript changed since is made again, which takes a moment on a slow machine.
    for (const b of deps.books.list().filter((b) => b.ebook && b.audio)) {
      const stored = await readStored(deps.dataDir, b.id);
      const standing = stored ? await deps.readAlongs.standing(b.id, stored) : "It's no longer on the server.";
      if (typeof standing === "string") books.push({ id: b.id, title: b.title, state: "unreadable" as const, error: standing });
      else books.push({ id: b.id, title: b.title, state: stateOf(standing), placed: standing.check.placed, heldOut: standing.check.heldOut, unmarked: standing.check.unmarked, pairedBy: standing.pairedBy, transcribed: standing.transcribed });
    }
    books.sort((a, b) => FIRST.indexOf(a.state) - FIRST.indexOf(b.state) || a.title.localeCompare(b.title));
    return { books };
  });

  // How much of each book's narration is transcribed, in the order the admin's devices with a graphics card work through
  // them (`inTranscribingOrder`), transcribing each whole and sending it (PUT /api/books/:id/transcript). A book whose
  // read-along the admin turned off isn't listed, so it's never picked; the transcript it has is kept as it is.
  app.get("/api/library/transcripts", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin's devices transcribe the library." });
    reply.header("cache-control", "no-store");
    const books = [];
    for (const b of deps.books.list().filter((b) => b.ebook && b.audio && !readAlongOff(b.edited?.values))) {
      const stored = await readStored(deps.dataDir, b.id);
      if (!stored) continue;
      const total = stretchesOf(stored.files).length;
      const missing = untranscribed(stored.files, transcriptFromRows(await recordRows(bookDir(deps.dataDir, b.id), stored, "aligned")).spans).length;
      books.push({ id: b.id, title: b.title, done: total - missing, total });
    }
    return { books: inTranscribingOrder(books.reverse()) };
  });

  app.get<{ Params: { id: string } }>("/api/jobs/:id", async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (!me) return reply.code(401).send({ error: "Sign in first." });
    if (me.role !== "admin") return reply.code(403).send({ error: "Only the admin can see the server's jobs." });
    const job = deps.jobs.get(request.params.id);
    if (!job) return reply.code(404).send({ error: "No such job." });
    return { job };
  });
}

/** The order books are listed in by how they read along: the ones that need a person first. */
const FIRST: readonly (ReadAlongState | "unreadable")[] = ["unreadable", "flagged", "unpaired", "waiting", "sentence", "off"];

/**
 * A book's edits as a request gives them: its fields as edited, each as
 * the edit form's text, kept as of now. A cover chosen by hand is a
 * picture on the device that chose it, never sent. Null when they aren't
 * edits.
 */
function editsAsked(body: unknown): { edits: KeptEdits; cover: Uint8Array | null | undefined } | null {
  const b = body as { values?: unknown; cover?: unknown } | null;
  if (typeof b?.values !== "object" || b.values === null || Array.isArray(b.values)) return null;
  const values: EditValues = {};
  for (const [field, value] of Object.entries(b.values)) {
    const f = EDIT_FIELDS.find((x) => x === field);
    if (!f || typeof value !== "string" || value.length > 20_000) return null;
    values[f] = value;
  }
  let cover: Uint8Array | null | undefined;
  if (b.cover === null) cover = null;
  else if (b.cover !== undefined) {
    const image = (b.cover as { image?: unknown }).image;
    if (typeof image !== "string") return null;
    cover = Buffer.from(image, "base64");
    if (cover.length === 0 || cover.length > PICTURE_BYTES) return null;
  }
  return { edits: { values: sharedEdits(values), updatedAt: new Date().toISOString() }, cover };
}

/** The biggest picture the edit form takes for a cover. */
const PICTURE_BYTES = 20 * 1024 ** 2;

/** An edit with a picture in it: the picture as base64 is a third bigger. */
const EDIT_BYTES = 32 * 1024 ** 2;

/** A series as a request gives it: a name, and its books in order, each with its number, title and whether it's on the shelf where given. Null when it isn't one. */
function seriesAsked(body: unknown): { name: string; books: SeriesBookChange[] } | null {
  const b = body as { name?: unknown; books?: unknown } | null;
  const name = typeof b?.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 200 || !Array.isArray(b?.books)) return null;
  const books: SeriesBookChange[] = [];
  for (const item of b.books as unknown[]) {
    const x = item as { id?: unknown; number?: unknown; title?: unknown; shelved?: unknown } | null;
    if (typeof x?.id !== "string") return null;
    if (x.number !== undefined && x.number !== null && (typeof x.number !== "number" || !Number.isFinite(x.number))) return null;
    if (x.title !== undefined && x.title !== null && typeof x.title !== "string") return null;
    if (x.shelved !== undefined && typeof x.shelved !== "boolean") return null;
    books.push({
      id: x.id,
      ...(x.number !== undefined ? { number: x.number as number | null } : {}),
      ...(x.title !== undefined ? { title: x.title as string | null } : {}),
      ...(x.shelved !== undefined ? { shelved: x.shelved } : {}),
    });
  }
  return { name, books };
}
