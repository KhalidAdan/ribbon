import { describe, expect, it } from "vitest";
import { HOME, PLACES, pageBook, placeOf, screenAfter, type OnScreen, type ScreenEvent } from "@ribbon/core/screen";

const open = (screen: OnScreen["screen"], drawer: "chapters" | "bookmarks" | "speed" | null = null): OnScreen => ({ screen, fullPlayer: { drawer } });
const after = (now: OnScreen, ...events: ScreenEvent[]) => events.reduce(screenAfter, now);

describe("what's on screen", () => {
  it("shows each place, closing the full player as it does, but Settings", () => {
    for (const pane of ["home", "books", "allSeries", "search", "stats"] as const) expect(after(open({ pane: "settings" }), { type: "show", pane })).toEqual({ screen: { pane }, fullPlayer: null });
    expect(after(open({ pane: "home" }, "speed"), { type: "show", pane: "settings" })).toEqual(open({ pane: "settings" }, "speed"));
    expect(after(open({ pane: "home" }), { type: "series", key: "saga" })).toEqual({ screen: { pane: "series", key: "saga", from: "home" }, fullPlayer: null });
    expect(after(open({ pane: "home" }), { type: "book", bookId: "b" })).toEqual({ screen: { pane: "reader", bookId: "b", from: "home", fromBookcase: false }, fullPlayer: null });
  });

  it("keeps a page with the place it was opened from, through the pages opened from it", () => {
    const fromSearch = after(HOME, { type: "show", pane: "search" }, { type: "book", bookId: "a" });
    expect(fromSearch.screen).toEqual({ pane: "reader", bookId: "a", from: "search", fromBookcase: false });
    expect(placeOf(fromSearch.screen)).toBe("search");
    const series = after(HOME, { type: "show", pane: "allSeries" }, { type: "series", key: "saga" });
    expect(series.screen).toEqual({ pane: "series", key: "saga", from: "allSeries" });
    expect(after(series, { type: "book", bookId: "b" }).screen).toEqual({ pane: "reader", bookId: "b", from: "allSeries", fromBookcase: false });
    // Another book from a book's page, as from its series list, stays in the same place.
    expect(placeOf(after(series, { type: "book", bookId: "b" }, { type: "book", bookId: "c" }).screen)).toBe("allSeries");
    for (const place of PLACES) expect(placeOf({ pane: place })).toBe(place);
  });

  it("leads back to the bookcase from a book opened there, and from the books opened from that one's page", () => {
    const bookcase = after(HOME, { type: "show", pane: "books" }, { type: "show", pane: "bookcase" });
    expect(bookcase.screen).toEqual({ pane: "bookcase", from: "books" });
    const fromCase = after(bookcase, { type: "book", bookId: "a" });
    expect(fromCase.screen).toEqual({ pane: "reader", bookId: "a", from: "books", fromBookcase: true });
    expect(after(fromCase, { type: "book", bookId: "b" }).screen).toEqual({ pane: "reader", bookId: "b", from: "books", fromBookcase: true });
    expect(after(fromCase, { type: "show", pane: "home" }, { type: "book", bookId: "b" }).screen).toEqual({ pane: "reader", bookId: "b", from: "home", fromBookcase: false });
    expect(after(fromCase, { type: "series", key: "saga" }, { type: "book", bookId: "b" }).screen).toEqual({ pane: "reader", bookId: "b", from: "books", fromBookcase: false });
  });

  it("opens the calendar from a place, and leads back to it from a book opened there", () => {
    const calendar = after(HOME, { type: "show", pane: "stats" }, { type: "show", pane: "calendar" });
    expect(calendar).toEqual({ screen: { pane: "calendar", from: "stats" }, fullPlayer: null });
    expect(placeOf(calendar.screen)).toBe("stats");
    const book = after(calendar, { type: "book", bookId: "a" });
    expect(book.screen).toEqual({ pane: "reader", bookId: "a", from: "stats", fromBookcase: false, fromCalendar: true });
    expect(after(book, { type: "book", bookId: "b" }).screen).toMatchObject({ fromCalendar: true });
    expect(after(book, { type: "show", pane: "home" }, { type: "book", bookId: "b" }).screen).not.toHaveProperty("fromCalendar");
    // Opened from a book's page, it belongs to the place the book's page does.
    expect(after(book, { type: "show", pane: "calendar" }).screen).toEqual({ pane: "calendar", from: "stats" });
  });

  it("opens the full player on a drawer or none, changes drawer only while it's open, and closes", () => {
    const s = after(HOME, { type: "expand", drawer: "chapters" });
    expect(s.fullPlayer).toEqual({ drawer: "chapters" });
    expect(after(s, { type: "drawer", drawer: "bookmarks" }).fullPlayer).toEqual({ drawer: "bookmarks" });
    expect(after(s, { type: "collapse" }).fullPlayer).toBeNull();
    expect(after(HOME, { type: "drawer", drawer: "bookmarks" })).toBe(HOME);
    expect(after(HOME, { type: "collapse" })).toBe(HOME);
    // Opened again, it's on what it's asked to be on, not what it was left on.
    expect(after(s, { type: "collapse" }, { type: "expand", drawer: null }).fullPlayer).toEqual({ drawer: null });
  });

  it("goes back to the place it came from when the book or series a page shows is gone, and stays otherwise", () => {
    const book = after(HOME, { type: "show", pane: "books" }, { type: "expand", drawer: null }, { type: "book", bookId: "a" }, { type: "expand", drawer: "speed" });
    expect(after(book, { type: "gone", books: new Set(["a"]) })).toEqual({ screen: { pane: "books" }, fullPlayer: { drawer: "speed" } });
    expect(after(book, { type: "gone", books: new Set(["b"]) })).toBe(book);
    const series = after(HOME, { type: "series", key: "saga" });
    expect(after(series, { type: "gone", series: "saga" }).screen).toEqual({ pane: "home" });
    expect(after(series, { type: "gone", series: "other" })).toBe(series);
    expect(after(series, { type: "gone", books: new Set(["a"]) })).toBe(series);
  });

  it("says which book's page shows", () => {
    expect(pageBook({ pane: "reader", bookId: "a", from: "home", fromBookcase: false })).toBe("a");
    expect(pageBook({ pane: "series", key: "a", from: "home" })).toBeNull();
  });
});
