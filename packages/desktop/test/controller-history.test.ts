import { afterAll, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { nodeHost } from "@ribbon/host-node/node";
import { AppController, type Platform } from "../src/app/controller";
import { memorySettings, memorySources } from "../src/app/platform";
import { endOf, readsOf } from "@ribbon/core/stats";
import { claimsFor, encodeRecord, logName } from "@ribbon/core/poslog";
import { progressOf } from "../src/ui/progress";
import { FIXTURE_ROOT } from "../tools/make-fixtures";

function platform(root: string, settings = memorySettings()): Platform {
  return { host: nodeHost(), pickFolder: async () => root, allowFolder: async () => undefined, fileUrl: (p) => `file:///${p}`, sources: memorySources(), appSettings: settings };
}

describe("listening history through the app", () => {
  afterAll(async () => {
    const dir = path.join(FIXTURE_ROOT, ".ribbon", "positions");
    for (const f of await fs.readdir(dir).catch(() => [] as string[])) if (f.endsWith(".ndjson") || f.endsWith(".json")) await fs.rm(path.join(dir, f), { force: true });
  });

  it("marks finished and not, starts again, corrects dates and deletes, and a fresh start sees it all", async () => {
    const settings = memorySettings();
    const c = new AppController(platform(FIXTURE_ROOT, settings));
    await c.boot();
    await c.pickLibrary();
    const book = c.getState().books.find((b) => b.book.path === "multi-mp3")!;
    const id = book.book.id;
    const s = () => c.getState();

    await c.markFinished(id);
    expect(progressOf(book, s()).finished).toBe(true);
    expect(readsOf(s().history.reads, id)).toHaveLength(1);

    await c.markUnfinished(id);
    expect(progressOf(book, s()).finished).toBe(false);
    expect(readsOf(s().history.reads, id)[0]!.finished).toBeUndefined();

    await c.markFinished(id);
    await c.listenAgain(id);
    const reads = readsOf(s().history.reads, id);
    expect(reads).toHaveLength(2);
    expect(reads[0]!.finished).toBeDefined();
    expect(reads[1]!.finished).toBeUndefined();

    await c.editRead(id, reads[0]!.id, "2025-01-01T12:00:00.000Z", "2025-02-01T12:00:00.000Z");
    expect(readsOf(s().history.reads, id)[0]!.finished).toBe("2025-02-01T12:00:00.000Z");

    await c.deleteRead(id, reads[1]!.id);
    expect(readsOf(s().history.reads, id)).toHaveLength(1);

    // Another start of the app, same settings (same device), reads the log beside the books.
    const again = new AppController(platform(FIXTURE_ROOT, settings));
    await again.boot();
    await again.pickLibrary();
    const back = readsOf(again.getState().history.reads, id);
    expect(back).toHaveLength(1);
    expect(back[0]!.started).toBe("2025-01-01T12:00:00.000Z");
    expect(progressOf(book, again.getState()).finished).toBe(true);
  });

  it("leaves a listen-through behind when the book is started again unfinished, and a fresh start sees it the same", async () => {
    const settings = memorySettings();
    const c = new AppController(platform(FIXTURE_ROOT, settings));
    await c.boot();
    await c.pickLibrary();
    const id = c.getState().books.find((b) => b.book.path === "single-m4b")!.book.id;
    const ends = (app: AppController) => {
      const reads = readsOf(app.getState().history.reads, id);
      return reads.map((r, i) => endOf(r, reads[i + 1]).how);
    };

    await c.listenAgain(id);
    await c.listenAgain(id);
    expect(ends(c)).toEqual(["left", "going"]);

    const again = new AppController(platform(FIXTURE_ROOT, settings));
    await again.boot();
    await again.pickLibrary();
    expect(ends(again)).toEqual(["left", "going"]);

    // Finishing closes the latest. The one left behind stays left: it was never finished.
    await again.markFinished(id);
    expect(ends(again)).toEqual(["left", "finished"]);
  });

  it("clears a book's history here and from another device, and a fresh start sees it cleared, not written back", async () => {
    const settings = memorySettings();
    const c = new AppController(platform(FIXTURE_ROOT, settings));
    await c.boot();
    await c.pickLibrary();
    const book = c.getState().books.find((b) => b.book.path === "multi-m4a-natural")!;
    const id = book.book.id;
    const s = () => c.getState();

    // Another device listened a minute in; this one finished it once and began again.
    const other = "urn:uuid:0b7e1d0e-5c3a-4f4e-9a8b-2f6d1c0e9a11";
    const minuteAgo = new Date(Date.now() - 60_000).toISOString();
    const pos = { v: 1, dev: other, seq: 1, t: minuteAgo, k: "pos", book: { ids: claimsFor(book.book) }, ms: 60_000, why: "pause" };
    await fs.writeFile(path.join(FIXTURE_ROOT, ".ribbon", "positions", logName(other)), encodeRecord(pos));
    await c.markFinished(id);
    await c.listenAgain(id);
    await c.rescanSourceById(book.source!);
    expect(s().positions[id]?.offsetMs).toBe(60_000);
    expect(readsOf(s().history.reads, id)).toHaveLength(2);

    await c.clearHistory(id);
    expect(s().positions[id] ?? null).toBeNull();
    expect(readsOf(s().history.reads, id)).toHaveLength(0);
    expect(progressOf(book, s()).started).toBe(false);

    // Read again, nothing comes back: the place this app knew was not written back beside the books.
    await c.rescanSourceById(book.source!);
    expect(s().positions[id] ?? null).toBeNull();
    const again = new AppController(platform(FIXTURE_ROOT, settings));
    await again.boot();
    await again.pickLibrary();
    expect(again.getState().positions[id] ?? null).toBeNull();
    expect(readsOf(again.getState().history.reads, id)).toHaveLength(0);

    // Listened to again after the clear, it counts.
    await again.markFinished(id);
    expect(readsOf(again.getState().history.reads, id)).toHaveLength(1);
  });

  it("keeps the device id between starts", async () => {
    const settings = memorySettings();
    const a = new AppController(platform(FIXTURE_ROOT, settings));
    await a.boot();
    const first = (await settings.read()).deviceId;
    const b = new AppController(platform(FIXTURE_ROOT, settings));
    await b.boot();
    expect(typeof first).toBe("string");
    expect((await settings.read()).deviceId).toBe(first);
  });
});
