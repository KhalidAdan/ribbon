import { dayOf, spentMs, spentOn, type Spent } from "./stats";
import type { ReadingRecord, SessionRecord } from "./poslog";

/**
 * A pace: a day to finish a book by, and each day's share of it worked out
 * from how much is left (docs/STUDY.md). It's for the slow books, the ones
 * that are good for you and hard going. Only the choice is kept; everything
 * else is worked out from where you are, so a pace can never drift from the
 * book.
 *
 * Places here are fractions of the book, 0 to 1: a recording's place over
 * its length, or how far through its text, so a book that is only read
 * keeps a pace the same way as one that is heard.
 */
export interface Pace {
  bookId: string;
  /** The day to finish by, on the person's own calendar: "2027-03-14". */
  finishBy: string;
  /** The days of the week that count, 1 Monday to 7 Sunday, in order. */
  days: number[];
  /**
   * The first day that counts, on the person's own calendar: a book can be
   * planned before it's begun (the calendar, ui/Calendar.tsx). A pace from
   * before paces had start days began on the day it was chosen.
   */
  startsOn?: string;
  /** When it was chosen, ISO: on every device, the one chosen later stands. */
  chosenAt: string;
  /** True once it was taken off: kept, so taking it off here wins over an older choice elsewhere. */
  ended?: boolean;
}

export const EVERY_DAY: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

const DAY = 86_400_000;
const MIN = 60_000;

/** The day number of a calendar date, counted as `dayOf` counts them. */
export function dayOfDate(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.floor(Date.UTC(y!, m! - 1, d!) / DAY);
}

/** The calendar date of a day number: "2027-03-14". */
export function dateOfDay(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

/** The day of the week of a day number, 1 Monday to 7 Sunday. 1970-01-01 was a Thursday. */
export function weekdayOf(day: number): number {
  return ((((day + 3) % 7) + 7) % 7) + 1;
}

/** The day a pace begins: its start day, or for a pace from before start days, the day it was chosen. */
export function startDayOf(pace: Pace, tzOffsetMin: number): number {
  return pace.startsOn ? dayOfDate(pace.startsOn) : dayOf(Date.parse(pace.chosenAt), tzOffsetMin);
}

/** How many of the days from `from` to `to`, both included, are days that count. */
export function countedDays(from: number, to: number, days: readonly number[]): number {
  let n = 0;
  for (let d = from; d <= to; d++) if (days.includes(weekdayOf(d))) n++;
  return n;
}

/** What a pace needs to know about its book. */
export interface PaceBook {
  /**
   * The whole book in minutes of your time, as milliseconds: a recording's
   * length at the speed you hear it at, or, for a book only read, how long
   * it would take you at the pace you've read it so far. Null until known.
   */
  lengthMs: number | null;
  /** Where its chapters end, as fractions of the book, in order, with their titles. */
  chapters: readonly { end: number; title: string }[];
  /** How close to the end of today's share counts as there: a recording's thirty seconds, a sliver of a text. */
  slack: number;
}

/** A recording, as a pace sees it: its length at the speed it's heard at, and its chapters. */
export function recordingForPace(durationMs: number, speed: number, chapters: readonly { endMs: number; title: string }[]): PaceBook {
  const d = Math.max(1, durationMs);
  return {
    lengthMs: durationMs / (speed > 0 ? speed : 1),
    chapters: chapters.map((c) => ({ end: Math.min(1, c.endMs / d), title: c.title })),
    slack: Math.min(0.01, 30_000 / d),
  };
}

/** You must have read a book this long before your reading of it says how long the rest will take. */
export const READ_ENOUGH_MS = 10 * MIN;

/**
 * A book that is only read, as a pace sees it: how long the whole would take
 * you, from the time you've spent reading it and how far that took you, once
 * there's enough of it to go on. No chapters yet: a text's chapters are
 * known only once it's opened.
 */
export function textForPace(readings: readonly ReadingRecord[]): PaceBook {
  let ms = 0;
  let through = 0;
  for (const r of readings) {
    ms += Math.max(0, r.read_ms);
    if (typeof r.from === "number" && typeof r.to === "number") through += Math.max(0, r.to - r.from);
  }
  return { lengthMs: ms >= READ_ENOUGH_MS && through >= 0.005 ? ms / through : null, chapters: [], slack: 0.002 };
}

/**
 * Where today began in a book: the place the day's first listening or
 * reading of it started from (`stretches`, with what's going on now), or,
 * with none yet today, where you are. So today's share stays where it was
 * set as you work through it.
 */
export function dayStartPlace(stretches: readonly { startMs: number; from: number }[], now: number, nowMs: number, tzOffsetMin: number): number {
  const today = dayOf(nowMs, tzOffsetMin);
  let first: { startMs: number; from: number } | null = null;
  for (const s of stretches) {
    if (dayOf(s.startMs, tzOffsetMin) !== today) continue;
    if (!first || s.startMs < first.startMs) first = s;
  }
  return first ? clamp(first.from) : clamp(now);
}

/**
 * A book's stretches of listening or reading, for `dayStartPlace`: its
 * sessions over a recording of `durationMs`, or its readings when it's
 * only read (`durationMs` 0).
 */
export function paceStretchesOf(spent: readonly Spent[], bookId: string, durationMs: number): Stretch[] {
  const out: Stretch[] = [];
  for (const s of spent) {
    if (durationMs > 0) {
      if (s.k === "session" && spentOn(s) === bookId) {
        const session = s as SessionRecord;
        out.push({ startMs: Date.parse(s.start), from: session.from_ms / durationMs, to: session.to_ms / durationMs });
      }
    } else if (s.k === "reading" && typeof s.from === "number" && spentOn(s) === bookId) {
      out.push({ startMs: Date.parse(s.start), from: s.from, to: typeof s.to === "number" ? s.to : s.from });
    }
  }
  return out;
}

/** A stretch of listening or reading one book: when it began, and where in the book it began and ended, as fractions. */
export interface Stretch {
  startMs: number;
  from: number;
  to: number;
}

/**
 * Where a pace stands today:
 * - `planned`: its first day is still to come.
 * - `on`: today has a share, not reached yet.
 * - `done`: today's share is reached.
 * - `day-off`: today isn't one of the days that count.
 * - `finished`: the book is.
 * - `late`: the day to finish by has passed, or no day that counts is left before it.
 */
export type PaceStanding = "planned" | "on" | "done" | "day-off" | "finished" | "late";

export interface PaceToday {
  standing: PaceStanding;
  /** Where today's share starts and ends, as fractions of the book; `to` is null with no share today. */
  from: number;
  to: number | null;
  /** The chapter today's share ends with, when it ends at the end of one. */
  endsWith: string | null;
  /** Otherwise, the chapter it ends partway through, and how many minutes of your time into it, when those are known. */
  endsIn: { title: string; minutes: number | null } | null;
  /** Today's share in minutes of your time, when the book's length is known. */
  minutes: number | null;
  /** The days that count from today, or from the first day when that's still to come, to the day to finish by, both included. */
  daysLeft: number;
  /** What's left spread over those days, in minutes a day, when the book's length is known. */
  minutesPerDay: number | null;
}

/**
 * Today's share of a book: what's left at the start of today, spread
 * evenly over the days that count, today first, ending at the close of a
 * chapter when one ends within a quarter of a share of the even place.
 * Behind or ahead, the rest is spread again every day, so a missed day
 * asks a little more of each one left and nothing else.
 */
export function paceToday(pace: Pace, book: PaceBook, place: { atDayStart: number; now: number; finished: boolean }, nowMs: number, tzOffsetMin: number): PaceToday {
  const today = dayOf(nowMs, tzOffsetMin);
  const start = startDayOf(pace, tzOffsetMin);
  const first = Math.max(today, start);
  const last = dayOfDate(pace.finishBy);
  const from = clamp(place.atDayStart);
  const daysLeft = first > last ? 0 : countedDays(first, last, pace.days);
  const perDay = (left: number) => (book.lengthMs != null && daysLeft > 0 ? (left * book.lengthMs) / daysLeft / MIN : null);
  const none = (standing: PaceStanding): PaceToday => ({ standing, from, to: null, endsWith: null, endsIn: null, minutes: null, daysLeft, minutesPerDay: standing === "finished" ? null : perDay(1 - from) });

  if (place.finished) return none("finished");
  if (daysLeft === 0) return none("late");
  if (today < start) return none("planned");
  if (!pace.days.includes(weekdayOf(today))) return none("day-off");

  const share = (1 - from) / daysLeft;
  const even = daysLeft === 1 ? 1 : from + share;
  const chapter = daysLeft === 1 ? null : chapterNear(book.chapters, from + book.slack, even, share / 4);
  const to = chapter ? chapter.end : even;
  const endsWith = chapter ? chapter.title : daysLeft === 1 ? "the end" : null;
  return {
    standing: clamp(place.now) >= to - book.slack ? "done" : "on",
    from,
    to,
    endsWith,
    endsIn: endsWith ? null : chapterAround(book, to),
    minutes: book.lengthMs != null ? ((to - from) * book.lengthMs) / MIN : null,
    daysLeft,
    minutesPerDay: perDay(1 - from),
  };
}

/** The chapter a place falls partway through, and how far into it in minutes of your time. */
function chapterAround(book: PaceBook, at: number): { title: string; minutes: number | null } | null {
  let start = 0;
  for (const c of book.chapters) {
    if (at < c.end) return { title: c.title, minutes: book.lengthMs != null ? ((at - start) * book.lengthMs) / MIN : null };
    start = c.end;
  }
  return null;
}

/** The chapter whose end is nearest `target`, past `after` and no further from it than `within`. */
function chapterNear(chapters: PaceBook["chapters"], after: number, target: number, within: number): { end: number; title: string } | null {
  let best: { end: number; title: string } | null = null;
  for (const c of chapters) {
    if (c.end <= after || Math.abs(c.end - target) > within) continue;
    if (!best || Math.abs(c.end - target) < Math.abs(best.end - target)) best = c;
  }
  return best;
}

/**
 * The day to finish by at so many minutes a day: the days that count
 * from today on, or from `startDay` when that's later, as many as what's
 * left takes at that rate.
 */
export function finishByFor(minutesPerDay: number, left: number, lengthMs: number, days: readonly number[], nowMs: number, tzOffsetMin: number, startDay = -Infinity): string {
  const today = Math.max(dayOf(nowMs, tzOffsetMin), startDay);
  const need = Math.max(1, Math.ceil((clamp(left) * lengthMs) / MIN / Math.max(1, minutesPerDay)));
  if (!days.length) return dateOfDay(today);
  let d = today;
  for (let n = 0; ; d++) if (days.includes(weekdayOf(d)) && ++n === need) return dateOfDay(d);
}

/** How many days back "lately" looks. */
export const LATELY_DAYS = 28;
/** Below this many minutes a day, no pace is too much. */
export const LOAD_FLOOR_MIN = 30;
/** How far over what you've done lately a day's shares may go before Ribbon says so. */
export const LOAD_OVER = 1.5;

export interface Load {
  /** Minutes a day the paces ask. */
  needMinutes: number;
  /** Minutes a day you've spent with your books lately, listening and reading, the days with none included. */
  latelyMinutes: number;
  /** True when the paces ask well over what you've done lately. */
  tooMuch: boolean;
}

/**
 * What your paces ask a day against what you've done lately: not a rule
 * of anyone else's, but your own last four weeks, so an hour a day is fine
 * for someone who listens two and too much for someone who listens twenty
 * minutes. Today isn't counted: it isn't over.
 */
export function loadOf(needMinutes: number, spent: readonly Spent[], nowMs: number, tzOffsetMin: number): Load {
  const today = dayOf(nowMs, tzOffsetMin);
  let ms = 0;
  for (const s of spent) {
    const d = dayOf(Date.parse(s.start), tzOffsetMin);
    if (d < today && d >= today - LATELY_DAYS) ms += spentMs(s);
  }
  const latelyMinutes = ms / LATELY_DAYS / MIN;
  return { needMinutes, latelyMinutes, tooMuch: needMinutes > Math.max(LOAD_FLOOR_MIN, latelyMinutes * LOAD_OVER) };
}

/** Of two choices for one book's pace, the one chosen later. */
export function newerPace(a: Pace, b: Pace): Pace {
  return Date.parse(b.chosenAt) > Date.parse(a.chosenAt) ? b : a;
}

/** Paces from here and elsewhere, one a book, the one chosen later standing; taken-off ones kept, so they keep winning. */
export function mergePaces(...lists: readonly (readonly Pace[])[]): Pace[] {
  const by = new Map<string, Pace>();
  for (const list of lists) for (const p of list) by.set(p.bookId, by.has(p.bookId) ? newerPace(by.get(p.bookId)!, p) : p);
  return [...by.values()];
}

/** The paces that are on, soonest finish first. */
export function livePaces(paces: readonly Pace[]): Pace[] {
  return paces.filter((p) => !p.ended).sort((a, b) => a.finishBy.localeCompare(b.finishBy) || a.bookId.localeCompare(b.bookId));
}

/** A pace from outside (a server's answer, a request, a settings file), or null when it isn't one. */
export function asPace(x: unknown): Pace | null {
  if (!x || typeof x !== "object") return null;
  const p = x as Record<string, unknown>;
  if (typeof p.bookId !== "string" || !p.bookId) return null;
  if (typeof p.finishBy !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.finishBy) || Number.isNaN(dayOfDate(p.finishBy))) return null;
  if (typeof p.chosenAt !== "string" || Number.isNaN(Date.parse(p.chosenAt))) return null;
  if (!Array.isArray(p.days)) return null;
  const days = [...new Set(p.days.filter((d): d is number => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 7))].sort((a, b) => a - b);
  if (!days.length) return null;
  // A start day that isn't one is left out, not the pace: it begins on the day it was chosen.
  const startsOn = typeof p.startsOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.startsOn) && !Number.isNaN(dayOfDate(p.startsOn)) ? p.startsOn : null;
  return {
    bookId: p.bookId,
    finishBy: p.finishBy,
    days,
    chosenAt: new Date(p.chosenAt).toISOString(),
    ...(startsOn ? { startsOn } : {}),
    ...(p.ended === true ? { ended: true } : {}),
  };
}

function clamp(f: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(f) ? f : 0));
}
