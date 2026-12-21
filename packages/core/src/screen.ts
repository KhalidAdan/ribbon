/**
 * What's on screen, as a state machine (docs/STATE-MACHINES.md): the page
 * that fills the window above the player bar, and the full player when
 * it's open over it. The reader (core/reading/session.ts) is drawn over
 * both, and opening it closes the full player.
 *
 * The window always shows the places (docs/NAVIGATION.md) as tabs: Home,
 * Books, Series, Search, Stats, Settings. Every other page belongs to the
 * place it was opened from, whose tab stays lit and which its way back
 * leads to.
 *
 * ```
 *   any page ── show ──▶ a place, or the bookcase or the calendar (from the place it's shown from)
 *            ── open a series ──▶ that series' page, from the place it's opened from
 *            ── open a book ──▶ that book's page, from that place, and from the bookcase or the calendar when it came from there
 *   a book's page, a series' page ── its book or series gone ──▶ the place it came from
 *
 *   full player: closed ── open (on a drawer or none) ──▶ open ── close ──▶ closed
 *                open   ── another drawer ──▶ open, on it
 * ```
 *
 * Each page carries what it shows: a book's page its book, a series' page
 * its series, so neither is left behind when another page shows. Every
 * page but Settings closes the full player as it opens.
 */

/** The places always on screen, as tabs, in the order they're drawn. */
export const PLACES = ["home", "books", "allSeries", "search", "stats", "settings"] as const;
export type Place = (typeof PLACES)[number];

export type Screen =
  | { pane: Place }
  /** The bookcase, every book spine-out under the lamp, opened from Home or Books. */
  | { pane: "bookcase"; from: Place }
  /** The calendar, every pace a bar across the months (docs/STUDY.md), opened from Home, Stats or a book's page. */
  | { pane: "calendar"; from: Place }
  /** One series' page. */
  | { pane: "series"; key: string; from: Place }
  /** A book's page; `fromBookcase` or `fromCalendar` when it was opened from one of those, so the way back leads there. */
  | { pane: "reader"; bookId: string; from: Place; fromBookcase: boolean; fromCalendar?: true };

export type Drawer = "chapters" | "bookmarks" | "speed";

/** The full player, open over everything on one of its drawers or none; null while it's closed. */
export type FullPlayer = { drawer: Drawer | null } | null;

export interface OnScreen {
  screen: Screen;
  fullPlayer: FullPlayer;
}

export type ScreenEvent =
  | { type: "show"; pane: Place | "bookcase" | "calendar" }
  | { type: "series"; key: string }
  | { type: "book"; bookId: string }
  /** The full player opens, on a drawer or none; asked for with no book loaded, it doesn't. */
  | { type: "expand"; drawer: Drawer | null }
  | { type: "collapse" }
  | { type: "drawer"; drawer: Drawer | null }
  /** Books are no longer on the shelf, or a series no longer is: a page showing one goes back to the place it came from. */
  | { type: "gone"; books?: ReadonlySet<string>; series?: string };

export const HOME: OnScreen = { screen: { pane: "home" }, fullPlayer: null };

/** Whether a page is one of the places, rather than a page opened from one. */
export function isPlace(pane: Screen["pane"]): pane is Place {
  return (PLACES as readonly string[]).includes(pane);
}

/** The place a page belongs to: itself, for a place; the one it was opened from, for any other. Its tab is lit. */
export function placeOf(screen: Screen): Place {
  return isPlace(screen.pane) ? screen.pane : (screen as { from: Place }).from;
}

/** What's on screen after an event: the one place it changes. Returns the same object when nothing does. */
export function screenAfter(now: OnScreen, event: ScreenEvent): OnScreen {
  switch (event.type) {
    case "show": {
      const screen: Screen = event.pane === "bookcase" || event.pane === "calendar" ? { pane: event.pane, from: placeOf(now.screen) } : { pane: event.pane };
      // Settings opens with the full player as it was; any other page closes it.
      return { screen, fullPlayer: event.pane === "settings" ? now.fullPlayer : null };
    }
    case "series":
      return { screen: { pane: "series", key: event.key, from: placeOf(now.screen) }, fullPlayer: null };
    case "book": {
      const s = now.screen;
      const fromCalendar = s.pane === "calendar" || (s.pane === "reader" && !!s.fromCalendar);
      return {
        screen: { pane: "reader", bookId: event.bookId, from: placeOf(s), fromBookcase: s.pane === "bookcase" || (s.pane === "reader" && s.fromBookcase), ...(fromCalendar ? { fromCalendar: true as const } : {}) },
        fullPlayer: null,
      };
    }
    case "expand":
      return { ...now, fullPlayer: { drawer: event.drawer } };
    case "collapse":
      return now.fullPlayer === null ? now : { ...now, fullPlayer: null };
    case "drawer":
      return now.fullPlayer === null || now.fullPlayer.drawer === event.drawer ? now : { ...now, fullPlayer: { drawer: event.drawer } };
    case "gone": {
      const s = now.screen;
      const gone = (s.pane === "reader" && !!event.books?.has(s.bookId)) || (s.pane === "series" && s.key === event.series);
      return gone ? { ...now, screen: { pane: placeOf(s) } } : now;
    }
  }
}

/** The book whose page shows, or null. */
export function pageBook(screen: Screen): string | null {
  return screen.pane === "reader" ? screen.bookId : null;
}
