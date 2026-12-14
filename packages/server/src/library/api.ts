import fastifyStatic, { type SendOptions } from "@fastify/static";
import { Readable } from "node:stream";
import { openComic } from "@ribbon/host-node/comic";
import { pageType } from "@ribbon/core/comic/pages";
import { canDraw, comicPath, PDF_FILE, PDF_PAGE_WIDTHS, pdfPage, smallPage } from "./comic.ts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { signedIn, type Auth } from "../auth.ts";
import { readStored } from "./book-folder.ts";
import { bookDir, editedStored, KEPT_EDIT_FIELDS, type BookIndex, type StoredBook } from "./books.ts";
import { bytesToRows } from "@ribbon/core/csv";
import { servedBook, servedCorrections, servedRecords } from "./chapters.ts";
import { COVER_WIDTHS } from "./covers.ts";
import type { Mp3Frames } from "./frames.ts";
import { placerFor } from "./place.ts";
import type { ReadAlongs } from "./readalong.ts";
import { keepHeard, keepTranscript } from "./records.ts";
import type { LibrarySeries } from "./series.ts";

/** A cover's file name: its picture's hash and one of the widths it's made at. */
const COVER_NAME = new RegExp(`^([0-9a-f]{16})-(${COVER_WIDTHS.join("|")})\\.jpg$`);

/** Most a device sends of a book's records at once: a 60-hour book's whole transcript is about 5 MB. */
const RECORD_BYTES = 32 * 1024 * 1024;

/** A year: as long as a browser or an app keeps anything. A cover's address changes when its picture does. */
const FOREVER = "private, max-age=31536000, immutable";
/** Kept, but asked about every time: the answer is almost always "nothing changed". */
const ASK_FIRST = "private, no-cache";

/**
 * The library as the apps read it (docs/SERVER.md, sections 7 and 10),
 * for anyone signed in:
 *
 * - `GET /api/books`: every book, with each cover's shape and colour, and
 *   the ids of the books deleted, which a device that downloaded one takes
 *   off (the admin deletes one in routes.ts). A book a person edited is
 *   listed as edited, with its edits (the admin edits one in routes.ts). A
 *   comic's title and author are its name and byline, made from its details
 *   (books.ts). And the fields a book's edits may have here (`editFields`),
 *   and whether comics can be looked up on ComicVine here (`comicVine`,
 *   only when they can: comicvine-routes.ts).
 * - `GET /api/books/:id`: one book in full: its files, chapters and parts,
 *   the chapters as corrected (chapters.ts), its details as edited, a
 *   comic's own among them, and what ComicVine said of a comic matched
 *   there (`matched`, beside `edited`).
 * - `GET /api/series`: the library's series, each with its books in order,
 *   a comic labelled "#7" or "Vol. 1" (series.ts; the admin changes them in
 *   routes.ts).
 * - `GET /covers/:hash-:width.jpg`: a cover, at an address that never changes.
 * - `GET /api/books/:id/files/*`: a file of the book, for downloads; an
 *   MP3 with `?ms=` is sent from the frame where that moment falls, for a
 *   player that streams (the TV), which then starts it at its own 0.
 * - `POST /api/books/:id/records/:kind`: what a device heard of the
 *   narration (`heard`, `aligned`), as the CSV it keeps beside the book,
 *   merged into the book's own (records.ts), so every device and the TV
 *   read along with what any of them transcribed.
 *
 * The JSON answers carry an ETag and are sent "no-cache": a device
 * keeps them and asks again with If-None-Match, and gets a bare 304 when
 * nothing changed. Places are never in them, so they stay the same while
 * people listen. Files carry an ETag and Last-Modified and answer Range
 * and If-Range, so a download that stopped carries on where it was.
 */
export async function libraryApi(app: FastifyInstance, deps: { auth: Auth; books: BookIndex; series: LibrarySeries; dataDir: string; frames: Mp3Frames; readAlongs: ReadAlongs; comicVine?: boolean }): Promise<void> {
  // Sends files with Range, ETag and Last-Modified (the `send` module); no routes of its own.
  // Made now, not with the first book: the files plugin wants its folder to exist.
  mkdirSync(path.join(deps.dataDir, "books"), { recursive: true });
  await app.register(fastifyStatic, { root: path.join(deps.dataDir, "books"), serve: false });

  const mustSignIn = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(await signedIn(deps.auth, request))) await reply.code(401).send({ error: "Sign in first." });
  };

  app.get("/api/books", { onRequest: mustSignIn }, async (request, reply) =>
    sendRevalidated(request, reply, { books: deps.books.list(), deleted: deps.books.deleted(), editFields: KEPT_EDIT_FIELDS, ...(deps.comicVine ? { comicVine: true } : {}) }),
  );

  app.get("/api/series", { onRequest: mustSignIn }, async (request, reply) => sendRevalidated(request, reply, { series: deps.series.list() }));

  app.get<{ Params: { id: string } }>("/api/books/:id", { onRequest: mustSignIn }, async (request, reply) => {
    const stored = await storedBook(deps, request.params.id);
    if (!stored) return reply.code(404).send({ error: "No such book on this server." });
    const served = await servedBook(bookDir(deps.dataDir, request.params.id), stored);
    const id = request.params.id;
    return sendRevalidated(request, reply, editedStored(served, deps.books.edits(id), deps.books.chosenCover(id), deps.books.hasDetails(id), deps.books.match(id)));
  });

  app.get<{ Params: { name: string } }>("/covers/:name", { onRequest: mustSignIn }, async (request, reply) => {
    const match = COVER_NAME.exec(request.params.name);
    const id = match ? deps.books.byCover(match[1]!) : null;
    if (!id) return reply.code(404).send({ error: "No such cover." });
    return reply.header("cache-control", FOREVER).sendFile(path.posix.join(id, "covers", request.params.name), { cacheControl: false });
  });

  app.get<{ Params: { id: string; "*": string }; Querystring: { ms?: string } }>("/api/books/:id/files/*", { onRequest: mustSignIn }, async (request, reply) => {
    const stored = await storedBook(deps, request.params.id);
    const file = request.params["*"];
    // Only the book's own files: its EPUB or its comic, the audio its record lists, and the records carried in with it. Nothing else under its folder, and nothing outside it.
    const known = stored && (file === stored.book.ebook || file === stored.book.comic || stored.files.some((f) => f.path === file) || servedRecords(stored).some((kind) => file === `records/${kind}.csv`));
    if (!known) return reply.code(404).send({ error: "No such file in this book." });
    // The corrections with the chapter names the server filled in after them, made as they're asked for.
    const corrections = file === "records/corrections.csv" ? await servedCorrections(bookDir(deps.dataDir, request.params.id), stored) : null;
    if (corrections) return sendRevalidated(request, reply, null, new TextDecoder().decode(corrections), "text/csv; charset=utf-8");
    const where = path.posix.join(request.params.id, file);
    const ms = Number(request.query.ms);
    if (request.query.ms !== undefined && /\.mp3$/i.test(file) && deps.frames.available && Number.isFinite(ms) && ms > 0) {
      // From the moment's frame on, as if the file began there: its own ranges, and no ETag of the whole file's.
      const start = await deps.frames.start(request.params.id, stored, file, ms);
      // The plugin hands its options to @fastify/send, which takes `start`; the plugin's types leave it out.
      const fromFrame: SendOptions & { start: number } = { cacheControl: false, acceptRanges: true, etag: false, lastModified: false, start: start.byte };
      return reply.header("cache-control", ASK_FIRST).header("x-ribbon-starts-at-ms", String(start.ms)).sendFile(where, fromFrame);
    }
    return reply.header("cache-control", ASK_FIRST).sendFile(where, { cacheControl: false, acceptRanges: true, etag: true, lastModified: true });
  });

  // One page of a comic, read straight out of its archive (docs/COMICS.md, section 7): for a device that keeps no
  // copy of the book. Pages count from 1. A book's files never change, so a page is kept for good by whoever has it.
  // With `?small`, the page's small picture instead (section 15), made the first time it is asked for and kept.
  app.get<{ Params: { id: string; page: string }; Querystring: { width?: string; small?: string } }>("/api/books/:id/pages/:page", { onRequest: mustSignIn }, async (request, reply) => {
    const stored = await storedBook(deps, request.params.id);
    if (!stored?.book.comic || !stored.pages) return reply.code(404).send({ error: "No such comic on this server." });
    const page = stored.pages[Number(request.params.page) - 1];
    if (!/^\d+$/.test(request.params.page) || !page) return reply.code(404).send({ error: `This comic has ${stored.pages.length} pages, counted from 1.` });
    if (request.query.small !== undefined) {
      try {
        const picture = await smallPage(bookDir(deps.dataDir, request.params.id), stored.book.comic, stored.pages, Number(request.params.page) - 1);
        return reply.header("cache-control", FOREVER).type("image/jpeg").send(Buffer.from(picture));
      } catch {
        if (!(await canDraw())) return reply.code(503).send({ error: "This server can't make small pictures of pages: what it draws them on (@napi-rs/canvas) isn't installed (packages/server/README.md)." });
        return reply.code(500).send({ error: `Page ${request.params.page} isn't a picture this server can read.` });
      }
    }
    // A PDF's page is drawn, once, and kept (comic.ts): at the width asked for, of the two it is drawn at, else the larger.
    if (stored.book.comic === PDF_FILE) {
      const asked = Number(request.query.width);
      const width = PDF_PAGE_WIDTHS.find((w) => w === asked) ?? PDF_PAGE_WIDTHS[PDF_PAGE_WIDTHS.length - 1]!;
      try {
        const picture = await pdfPage(bookDir(deps.dataDir, request.params.id), Number(request.params.page) - 1, width);
        return reply.header("cache-control", FOREVER).type("image/jpeg").send(Buffer.from(picture));
      } catch {
        return reply.code(503).send({ error: "This server can't draw a PDF's pages: what pdf.js draws on in Node (@napi-rs/canvas) isn't installed (packages/server/README.md)." });
      }
    }
    const comic = await openComic(comicPath(bookDir(deps.dataDir, request.params.id)));
    const size = comic.entries.find((e) => e.name === page.name)?.size;
    reply.header("cache-control", FOREVER).type(pageType(page.name));
    if (size !== undefined) reply.header("content-length", size);
    // Sent as it is read, a chunk at a time; the archive is let go when the last has gone, or the device has.
    const pages = comic.source(page.name);
    return reply.send(
      Readable.from(
        (async function* () {
          try {
            yield* pages;
          } finally {
            await comic.close();
          }
        })(),
      ),
    );
  });

  // Records come as the CSV a device keeps them in.
  app.addContentTypeParser("text/csv", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
  app.post<{ Params: { id: string; kind: string }; Body: Buffer }>("/api/books/:id/records/:kind", { onRequest: mustSignIn, bodyLimit: RECORD_BYTES }, async (request, reply) => {
    if (request.params.kind !== "heard") return reply.code(404).send({ error: "A device sends what it heard at moments of a book (its heard record); a transcript is sent whole (PUT /api/books/:id/transcript)." });
    if (!Buffer.isBuffer(request.body)) return reply.code(415).send({ error: "Send the record as text/csv." });
    const kept = await keepHeard(deps.dataDir, request.params.id, (await bytesToRows(new Uint8Array(request.body))).rows);
    if (!kept) return reply.code(404).send({ error: "No such book on this server." });
    return kept;
  });

  // A book's transcript, made whole by a device with a graphics card, kept in place of the one it had: one device's, start to end (#152),
  // placed in the book's text by what was said in it as it comes in (place.ts).
  app.put<{ Params: { id: string }; Body: Buffer }>("/api/books/:id/transcript", { onRequest: mustSignIn, bodyLimit: RECORD_BYTES }, async (request, reply) => {
    const me = await signedIn(deps.auth, request);
    if (me?.role !== "admin") return reply.code(403).send({ error: "Only the admin's devices transcribe the library." });
    if (!Buffer.isBuffer(request.body)) return reply.code(415).send({ error: "Send the transcript as text/csv." });
    const place = deps.readAlongs.available ? placerFor(deps.readAlongs, deps.dataDir, request.params.id) : null;
    const kept = await keepTranscript(deps.dataDir, request.params.id, (await bytesToRows(new Uint8Array(request.body))).rows, place);
    if (!kept) return reply.code(404).send({ error: "No such book on this server." });
    // Noted, since the device only says it to its own log: a book refused over and over looks here like nothing at all.
    if (kept.missing > 0) request.log.warn(`refused a transcript of book ${request.params.id}: ${kept.missing} of its minutes aren't in it`);
    if (kept.missing > 0) return reply.code(422).send({ error: `That transcript isn't whole: ${kept.missing} ${kept.missing === 1 ? "minute" : "minutes"} of the narration aren't in it.`, missing: kept.missing });
    return reply.code(204).send();
  });
}

/**
 * Send JSON with an ETag made from it, or a bare 304 when the device already
 * has exactly this (If-None-Match). Made here rather than by a plugin so the
 * ETag is always of the JSON itself, whatever compression does after. A
 * body already made is sent as it is, as JSON unless it says otherwise.
 */
export function sendRevalidated(request: FastifyRequest, reply: FastifyReply, data: unknown, body = JSON.stringify(data), type = "application/json; charset=utf-8"): FastifyReply {
  const etag = `W/"${createHash("sha1").update(body).digest("base64url")}"`;
  reply.header("etag", etag).header("cache-control", ASK_FIRST);
  const asked = request.headers["if-none-match"];
  if (asked && asked.split(",").some((tag) => tag.trim() === etag || tag.trim() === "*")) return reply.code(304).send();
  return reply.type(type).send(body);
}

/** A book's full record from its folder, or null when there's no such book on the server's list. */
export async function storedBook(deps: { books: BookIndex; dataDir: string }, id: string): Promise<StoredBook | null> {
  return deps.books.has(id) ? readStored(deps.dataDir, id) : null;
}
