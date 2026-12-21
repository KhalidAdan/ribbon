// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import type { Book } from "@ribbon/core/types";
import { dateOfDay, dayOfDate, type Pace } from "@ribbon/core/pace";
import { dayOf } from "@ribbon/core/stats";
import { nodeHost } from "@ribbon/host-node/node";
import { AppController, type AppState, type Platform } from "../src/app/controller";
import { memorySources } from "../src/app/platform";
import { CalendarPage } from "../src/ui/Calendar";
import { ControllerContext } from "../src/ui/store";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The calendar (src/ui/Calendar.tsx), drawn for a controller with paces:
 * a row a pace, and its ends moved by the keys and by the pointer, kept
 * when let go, put back by Escape, and the change said with an Undo that
 * puts the pace back as it was. The arithmetic of days is core's, and is
 * tested there (core/test/pace-calendar.test.ts).
 */

const HOUR = 3_600_000;
// Monday 21 December 2026, at noon where the tests run.
const NOW = new Date(2026, 11, 21, 12).getTime();
const today = () => dayOf(Date.now(), new Date().getTimezoneOffset());

function sb(id: string, title: string): ScannedBook {
  const durationMs = 10 * HOUR;
  const book: Book = { id, path: id, title, rawTitle: id, author: "An Author", narrator: "", series: "", seriesIndex: null, year: 2000, cover: "", durationMs, sizeBytes: 1, fileCount: 1, genres: [] };
  return {
    book,
    source: "s1",
    files: [
      { path: `${id}.mp3`, order: 0, durationMs, sizeBytes: 1, mtimeMs: 0, title: "", part: "", partAuthor: "", disc: 1, track: 0, hasCover: false, coverFile: "", chapters: [], chaptersProbed: true },
    ],
    chapters: Array.from({ length: 10 }, (_, k) => ({ title: `Chapter ${k + 1}`, startMs: k * HOUR, endMs: (k + 1) * HOUR })),
    parts: [],
  };
}

const begun: Pace = { bookId: "begun", finishBy: "2027-01-31", days: [1, 2, 3, 4, 5, 6, 7], startsOn: "2026-12-01", chosenAt: "2026-12-01T09:00:00.000Z" };
const planned: Pace = { bookId: "planned", finishBy: "2027-03-14", days: [1, 2, 3, 4, 5, 6, 7], startsOn: "2027-02-01", chosenAt: "2026-12-01T09:00:00.000Z" };
// From before paces had first days: it began the day it was chosen.
const older: Pace = { bookId: "older", finishBy: "2027-02-28", days: [1, 2, 3, 4, 5], chosenAt: "2026-11-02T09:00:00.000Z" };

let root: Root | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function app(paces: Pace[]) {
  const platform: Platform = { host: nodeHost(), pickFolder: async () => null, allowFolder: async () => undefined, fileUrl: (p) => `file:///${p}`, sources: memorySources() };
  const c = new AppController(platform);
  const set = (patch: Partial<AppState>) => act(() => (c as unknown as { set(p: Partial<AppState>): void }).set(patch));
  set({ books: [sb("begun", "The Begun Book"), sb("planned", "The Planned Book"), sb("older", "The Older Book")], paces, screen: { pane: "calendar", from: "home" } });
  return c;
}

async function draw(c: AppController): Promise<void> {
  const el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root!.render(
      <ControllerContext.Provider value={c}>
        <CalendarPage />
      </ControllerContext.Provider>,
    ),
  );
}

const slider = (name: string) => document.querySelector<HTMLElement>(`[role=slider][aria-label="${name}"]`)!;
const paceOf = (c: AppController, bookId: string) => c.getState().paces.find((p) => p.bookId === bookId && !p.ended)!;
const key = (el: HTMLElement, k: string, more: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })));
/** Wait out the moment a slider waits after its last key before what it moved is kept. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 800)));

describe("the calendar", () => {
  it("draws a row for each pace, earliest first, and says how they stand", async () => {
    const c = app([planned, begun, older]);
    await draw(c);
    const titles = [...document.querySelectorAll("[role=listitem]")].map((row) => row.querySelector("button")?.getAttribute("aria-label")?.split(":")[0]);
    expect(titles).toEqual(["The Older Book", "The Begun Book", "The Planned Book"]);
    expect(document.querySelector("h1")?.textContent).toMatch(/^3 books with a pace, the last finishing by /);
    // A book not begun can move by its first day; one begun can't.
    expect(slider("The Planned Book: first day")).toBeTruthy();
    expect(slider("The Begun Book: first day")).toBeNull();
  });

  it("invites a first plan when there are no paces", async () => {
    const c = app([]);
    await draw(c);
    expect(document.body.textContent).toContain("Nothing planned yet");
    expect([...document.querySelectorAll("button")].some((b) => b.textContent === "Plan a book…")).toBe(true);
  });

  it("moves a day to finish by with the arrow keys, keeps it once they stop, and says so with an Undo", async () => {
    const c = app([begun, planned]);
    await draw(c);
    const end = slider("The Begun Book: finish by");
    end.focus();
    // Arrows on a slider are the slider's: they never reach the player's keys on the window.
    const player = vi.fn();
    window.addEventListener("keydown", player);
    key(end, "ArrowRight");
    key(end, "ArrowRight");
    key(end, "ArrowRight", { shiftKey: true });
    window.removeEventListener("keydown", player);
    expect(player).not.toHaveBeenCalled();
    // Shown at once, kept a moment after the last key.
    const ninth = new Date(Date.UTC(2027, 1, 9)).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    expect(end.getAttribute("aria-valuetext")).toMatch(new RegExp(`^${ninth}, about \\d+ min a day$`));
    expect(paceOf(c, "begun").finishBy).toBe("2027-01-31");
    await settle();
    expect(paceOf(c, "begun")).toMatchObject({ finishBy: "2027-02-09", startsOn: "2026-12-01" });
    const note = c.getState().notices.find((n) => n.what === "pace-changed");
    expect(note).toMatchObject({ title: "The Begun Book", was: begun });
    // Undo puts it back as it was.
    await act(() => c.restorePace(begun));
    expect(paceOf(c, "begun")).toMatchObject({ finishBy: "2027-01-31", startsOn: "2026-12-01" });
  });

  it("keeps what the keys moved when the focus leaves, and puts it back on Escape", async () => {
    const c = app([begun]);
    await draw(c);
    const end = slider("The Begun Book: finish by");
    end.focus();
    key(end, "ArrowLeft");
    key(end, "Escape");
    await settle();
    expect(paceOf(c, "begun").finishBy).toBe("2027-01-31");
    key(end, "PageDown");
    await act(async () => end.blur());
    expect(paceOf(c, "begun").finishBy).toBe("2027-01-24");
  });

  it("never moves a day to finish by before today", async () => {
    const c = app([begun]);
    await draw(c);
    const end = slider("The Begun Book: finish by");
    end.focus();
    for (let i = 0; i < 12; i++) key(end, "ArrowLeft", { shiftKey: true });
    await settle();
    expect(dayOfDate(paceOf(c, "begun").finishBy)).toBe(today());
  });

  it("drags a book not begun whole, both ends together, and opens its pace on a plain click", async () => {
    const c = app([planned]);
    await draw(c);
    const bar = document.querySelector<HTMLElement>('[role=listitem] button[aria-label^="The Planned Book: from"]')!;
    const press = (type: string, x: number) =>
      act(() => void (type === "pointerdown" ? bar : window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: 10 })));
    // Months show 7 px a day: 70 px is ten days on.
    press("pointerdown", 100);
    press("pointermove", 130);
    press("pointermove", 170);
    press("pointerup", 170);
    expect(paceOf(c, "planned")).toMatchObject({ startsOn: "2027-02-11", finishBy: "2027-03-24" });
    // A press that doesn't move is a click: the pace's dialog, nothing moved.
    press("pointerdown", 100);
    press("pointerup", 101);
    expect(document.body.textContent).toContain("Finish The Planned Book by");
    expect(paceOf(c, "planned")).toMatchObject({ startsOn: "2027-02-11", finishBy: "2027-03-24" });
  });

  it("puts a drag back when Escape is pressed or the pointer is lost", async () => {
    const c = app([begun]);
    await draw(c);
    const end = slider("The Begun Book: finish by");
    const at = (type: string, x: number) =>
      act(() => void (type === "pointerdown" ? end : window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 2, clientX: x, clientY: 10 })));
    at("pointerdown", 100);
    at("pointermove", 170);
    key(document.body, "Escape");
    at("pointerup", 170);
    expect(paceOf(c, "begun").finishBy).toBe("2027-01-31");
    at("pointerdown", 100);
    at("pointermove", 170);
    at("pointercancel", 170);
    expect(paceOf(c, "begun").finishBy).toBe("2027-01-31");
  });

  it("Undo keeps the first day of a pace from before paces had them", async () => {
    const c = app([older]);
    await draw(c);
    const end = slider("The Older Book: finish by");
    end.focus();
    key(end, "ArrowRight");
    await settle();
    expect(paceOf(c, "older").startsOn).toBe("2026-11-02");
    await act(() => c.restorePace(older));
    expect(paceOf(c, "older")).toMatchObject({ finishBy: "2027-02-28", startsOn: dateOfDay(dayOfDate("2026-11-02")) });
  });
});
