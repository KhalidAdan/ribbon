import { dayOf, spentMs, type Spent } from "./stats";
import { countedDays, dateOfDay, dayOfDate, paceToday, startDayOf, weekdayOf, type Pace, type PaceBook, type PaceToday, type Stretch } from "./pace";

/**
 * The calendar of paces (docs/STUDY.md, section 2; ui/Calendar.tsx): each
 * pace a bar from its first day to its last, how each of its days gone
 * went, what the days ahead ask of you all together, and where a bar may
 * be dragged to.
 *
 * Days are day numbers on the person's own calendar, as `dayOf` counts
 * them, so a day is the same day here as on Today and in Stats.
 */

const DAY = 86_400_000;
const MIN = 60_000;
/** How far through a book a day must move the place to count as some of the way: past rounding, not a skip back. */
const MOVED = 1e-6;

/**
 * How a day of a pace went: its share reached; some of the way, the place
 * moved on but short of the share; nothing that day; or not a day that
 * counts.
 */
export type DayMark = "done" | "some" | "missed" | "off";

export interface PaceBar {
  bookId: string;
  /** Its first and last days. */
  start: number;
  last: number;
  /** The days of the week that count, 1 Monday to 7 Sunday. */
  days: readonly number[];
  /** Whether its first day has come: a bar begun keeps its first day, and only its last can move. */
  begun: boolean;
  /** The day the book was finished, when that was on or after the pace's first day. */
  finishedOn: number | null;
  /**
   * How each day went, from its first day on, in order: up to yesterday, or
   * the day the book was finished, or its last day, whichever comes first.
   * Today is in once its share is reached, or when it doesn't count.
   */
  marks: DayMark[];
  /** Where it stands today, as Today on Home has it. */
  today: PaceToday;
}

/**
 * A pace as a bar. `stretches` are the book's listening or reading
 * (`paceStretchesOf`), with what's going on now; `today` where it stands
 * today (`paceToday`); `finishedAtMs` when the book was last finished, if
 * it was.
 *
 * Each day gone is judged by the rule Today uses, from where that day
 * began: its share is what was left that morning spread over the days that
 * counted from then, and it was done if that day's listening or reading
 * reached it, and some of the way if it moved the place on but not as far.
 * Judged by the pace as it stands now, so moving the day to finish by
 * changes how the days before it look; a missed day is only blank, never
 * held against you.
 */
export function barOf(pace: Pace, book: PaceBook, stretches: readonly Stretch[], today: PaceToday, nowMs: number, tzOffsetMin: number, finishedAtMs: number | null): PaceBar {
  const start = startDayOf(pace, tzOffsetMin);
  const last = dayOfDate(pace.finishBy);
  const todayDay = dayOf(nowMs, tzOffsetMin);
  const finishedDay = finishedAtMs == null ? null : dayOf(finishedAtMs, tzOffsetMin);
  const finishedOn = finishedDay != null && finishedDay >= start && today.standing === "finished" ? finishedDay : null;
  const through = Math.min(last, todayDay, finishedOn ?? Infinity);

  const sorted = [...stretches].sort((a, b) => a.startMs - b.startMs);
  let i = 0;
  // Where the book stood the morning of its first day: where the last stretch before it ended, or where the first after it began.
  let carried = sorted.find((s) => dayOf(s.startMs, tzOffsetMin) >= start)?.from ?? today.from;
  for (; i < sorted.length && dayOf(sorted[i]!.startMs, tzOffsetMin) < start; i++) carried = sorted[i]!.to;

  const marks: DayMark[] = [];
  for (let d = start; d <= through; d++) {
    let first: Stretch | null = null;
    let end: Stretch | null = null;
    for (; i < sorted.length && dayOf(sorted[i]!.startMs, tzOffsetMin) === d; i++) {
      first ??= sorted[i]!;
      end = sorted[i]!;
    }
    const atDayStart = first ? first.from : carried;
    carried = end ? end.to : carried;
    if (d === finishedOn) marks.push("done");
    else if (!pace.days.includes(weekdayOf(d))) marks.push("off");
    else if (d === todayDay) {
      if (today.standing === "done") marks.push("done");
    } else {
      const then = paceToday(pace, book, { atDayStart, now: carried, finished: false }, middayOf(d, tzOffsetMin), tzOffsetMin);
      marks.push(then.standing === "done" ? "done" : carried > atDayStart + MOVED ? "some" : "missed");
    }
  }
  return { bookId: pace.bookId, start, last, days: pace.days, begun: todayDay >= start, finishedOn, marks, today };
}

/** Noon of a day, as a time: the day it is wherever the person is. */
function middayOf(day: number, tzOffsetMin: number): number {
  return day * DAY + tzOffsetMin * MIN + DAY / 2;
}

/** Whether a bar still asks anything of the days ahead: not finished, not past its day, with minutes known. */
function asks(bar: PaceBar): boolean {
  const s = bar.today.standing;
  return s !== "finished" && s !== "late" && bar.today.minutesPerDay != null;
}

/**
 * What each day from `from` to `to` asks of you, all paces together, in
 * minutes: each pace's minutes a day, on its days that count, from the
 * first of its days still to come to its last. Days gone ask nothing.
 */
export function askedByDay(bars: readonly PaceBar[], from: number, to: number, todayDay: number): number[] {
  const out = new Array<number>(Math.max(0, to - from + 1)).fill(0);
  for (const bar of bars) {
    if (!asks(bar)) continue;
    const perDay = bar.today.minutesPerDay!;
    for (let d = Math.max(from, bar.start, todayDay); d <= Math.min(to, bar.last); d++) if (bar.days.includes(weekdayOf(d))) out[d - from]! += perDay;
  }
  return out;
}

/** The minutes spent with your books each day from `from` to `to`, listening and reading, each stretch on the day it began. */
export function spentByDay(spent: readonly Spent[], from: number, to: number, tzOffsetMin: number): number[] {
  const out = new Array<number>(Math.max(0, to - from + 1)).fill(0);
  for (const s of spent) {
    const d = dayOf(Date.parse(s.start), tzOffsetMin);
    if (d >= from && d <= to) out[d - from]! += spentMs(s) / MIN;
  }
  return out;
}

/** The day that asks the most, and how much, of the days given from `from`; null when none asks anything. */
export function busiestDay(asked: readonly number[], from: number): { day: number; minutes: number } | null {
  let best: { day: number; minutes: number } | null = null;
  asked.forEach((minutes, i) => {
    if (minutes > 0 && (!best || minutes > best.minutes + 1e-9)) best = { day: from + i, minutes };
  });
  return best;
}

/** What part of a bar is dragged: its first day, its last, or the whole of it. */
export type BarPart = "start" | "end" | "whole";

/**
 * Where a bar goes when a part of it is dragged `by` days. Never to before
 * today, never ending before it begins, and always with a day that counts
 * in it. A bar begun keeps its first day: only its last moves, so a pace
 * past its day is put right by dragging its end on.
 */
export function draggedBar(bar: { start: number; last: number; begun: boolean }, part: BarPart, by: number, todayDay: number, days: readonly number[]): { start: number; last: number } {
  const counts = (d: number) => days.includes(weekdayOf(d));
  const firstCounted = (from: number) => {
    for (let d = from; d < from + 7; d++) if (counts(d)) return d;
    return from;
  };
  if (part === "end") {
    const earliest = firstCounted(Math.max(todayDay, bar.start));
    return { start: bar.start, last: Math.max(bar.last + by, earliest) };
  }
  if (bar.begun) return { start: bar.start, last: bar.last };
  if (part === "whole") {
    const shift = Math.max(by, todayDay - bar.start);
    const start = bar.start + shift;
    const last = bar.last + shift;
    return { start, last: countedDays(start, last, days) > 0 ? last : firstCounted(last) };
  }
  // Its first day, no earlier than today and no later than the last day that counts before its end.
  let start = Math.min(Math.max(bar.start + by, todayDay), bar.last);
  while (start > todayDay && !countedDays(start, bar.last, days)) start--;
  return countedDays(start, bar.last, days) > 0 ? { start, last: bar.last } : { start: bar.start, last: bar.last };
}

/** A pace moved to new first and last days, chosen now. */
export function movedPace(pace: Pace, span: { start: number; last: number }, nowMs: number): Pace {
  return { ...pace, startsOn: dateOfDay(span.start), finishBy: dateOfDay(span.last), chosenAt: new Date(nowMs).toISOString() };
}

/** The first day of the month a day falls in. */
export function monthStart(day: number): number {
  const [y, m] = dateOfDay(day).split("-").map(Number);
  return Math.floor(Date.UTC(y!, m! - 1, 1) / DAY);
}

/** The first day of the month `n` months after the one `day` falls in (before it, for a negative `n`). */
export function addMonths(day: number, n: number): number {
  const [y, m] = dateOfDay(day).split("-").map(Number);
  return Math.floor(Date.UTC(y!, m! - 1 + n, 1) / DAY);
}

/** The first day of each month from the one `from` falls in to the one `to` falls in. */
export function monthsBetween(from: number, to: number): number[] {
  const out: number[] = [];
  for (let d = monthStart(from); d <= to; d = addMonths(d, 1)) out.push(d);
  return out;
}

/**
 * The days the calendar shows: from the start of the month before the
 * earliest bar or today, whichever is sooner, to the end of the month a
 * year on from today, or two past the last bar when that's later. Room
 * either side to drag into.
 */
export function calendarSpan(bars: readonly { start: number; last: number }[], todayDay: number): { from: number; to: number } {
  const earliest = Math.min(todayDay, ...bars.map((b) => b.start));
  const latest = Math.max(addMonths(todayDay, 12), ...bars.map((b) => addMonths(b.last, 2)));
  return { from: addMonths(earliest, -1), to: addMonths(latest, 1) - 1 };
}
