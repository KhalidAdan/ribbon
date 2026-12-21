import { describe, expect, it } from "vitest";
import { dateOfDay, dayOfDate, EVERY_DAY, paceToday, recordingForPace, type Pace, type PaceToday, type Stretch } from "@ribbon/core/pace";
import { addMonths, askedByDay, barOf, busiestDay, calendarSpan, draggedBar, monthsBetween, monthStart, movedPace, spentByDay, type PaceBar } from "@ribbon/core/pace-calendar";
import { ribbonClaim, textClaim, type ReadingRecord, type SessionRecord } from "@ribbon/core/poslog";

const MIN = 60_000;
const HOUR = 60 * MIN;
// Monday 21 December 2026, at noon, in UTC (time zone offset 0).
const MONDAY = Date.parse("2026-12-21T12:00:00.000Z");
const TODAY = dayOfDate("2026-12-21");
const WEEKDAYS = [1, 2, 3, 4, 5];
const tenHours = recordingForPace(10 * HOUR, 1, []);

const pace = (startsOn: string, finishBy: string, days: readonly number[] = EVERY_DAY): Pace => ({ bookId: "b", startsOn, finishBy, days: [...days], chosenAt: "2026-12-16T09:00:00.000Z" });
const stretch = (date: string, from: number, to: number): Stretch => ({ startMs: Date.parse(`${date}T08:00:00.000Z`), from, to });
const todayOf = (p: Pace, atDayStart: number, now = atDayStart, finished = false) => paceToday(p, tenHours, { atDayStart, now, finished }, MONDAY, 0);

describe("a pace's days gone", () => {
  it("marks each day done when that day's share was reached, from where the day began, and some of the way when it fell short", () => {
    // Ten days, Thursday 17 to Saturday 26: 10% of the book a day to begin with.
    const p = pace("2026-12-17", "2026-12-26");
    const stretches = [
      stretch("2026-12-17", 0, 0.1), // its share, 10%: done
      // Friday, nothing: missed
      stretch("2026-12-19", 0.1, 0.15), // 90% over 8 days asks 11.25%, to 21.25%: some of the way
      stretch("2026-12-20", 0.15, 0.3), // 85% over 7 asks 12.1%, to 27.1%: done
    ];
    const bar = barOf(p, tenHours, stretches, todayOf(p, 0.3), MONDAY, 0, null);
    expect(bar).toMatchObject({ start: dayOfDate("2026-12-17"), last: dayOfDate("2026-12-26"), begun: true, finishedOn: null });
    // Today isn't marked until its share is reached.
    expect(bar.marks).toEqual(["done", "missed", "some", "done"]);
  });

  it("marks today once its share is reached", () => {
    const p = pace("2026-12-20", "2026-12-29");
    const bar = barOf(p, tenHours, [stretch("2026-12-20", 0, 0.1), stretch("2026-12-21", 0.1, 0.2)], todayOf(p, 0.1, 0.2), MONDAY, 0, null);
    expect(bar.marks).toEqual(["done", "done"]);
  });

  it("marks the days that don't count as days off", () => {
    // Weekdays from Friday 18: Saturday and Sunday are off.
    const p = pace("2026-12-18", "2027-01-15", WEEKDAYS);
    const bar = barOf(p, tenHours, [stretch("2026-12-18", 0, 0.05)], todayOf(p, 0.05), MONDAY, 0, null);
    expect(bar.marks).toEqual(["done", "off", "off"]);
  });

  it("begins from where the book stood before its first day", () => {
    // Half the book heard before the pace began; ten days for the other half asks 5% a day.
    const p = pace("2026-12-20", "2026-12-29");
    const bar = barOf(p, tenHours, [stretch("2026-12-10", 0, 0.5), stretch("2026-12-20", 0.5, 0.56)], todayOf(p, 0.56), MONDAY, 0, null);
    expect(bar.marks).toEqual(["done"]);
  });

  it("ends on the day the book was finished, marked done", () => {
    const p = pace("2026-12-17", "2027-01-10");
    const finishedAt = Date.parse("2026-12-19T21:00:00.000Z");
    const bar = barOf(p, tenHours, [stretch("2026-12-17", 0.7, 0.8), stretch("2026-12-19", 0.8, 1)], todayOf(p, 1, 1, true), MONDAY, 0, finishedAt);
    expect(bar.finishedOn).toBe(dayOfDate("2026-12-19"));
    expect(bar.marks).toEqual(["done", "missed", "done"]);
  });

  it("counts a day that only went back as missed, not some of the way", () => {
    // Saturday's reading ended further back than it began.
    const p = pace("2026-12-18", "2026-12-27");
    const bar = barOf(p, tenHours, [stretch("2026-12-18", 0, 0.1), stretch("2026-12-19", 0.1, 0.06)], todayOf(p, 0.06), MONDAY, 0, null);
    expect(bar.marks).toEqual(["done", "missed", "missed"]);
  });

  it("has no days gone before its first day", () => {
    const p = pace("2027-01-04", "2027-02-01");
    const bar = barOf(p, tenHours, [], todayOf(p, 0), MONDAY, 0, null);
    expect(bar).toMatchObject({ begun: false, marks: [] });
    expect(bar.today.standing).toBe("planned");
  });
});

const bar = (start: number, last: number, minutesPerDay: number | null, standing: PaceToday["standing"] = "on", days: readonly number[] = EVERY_DAY): PaceBar => ({
  bookId: `book-${start}`,
  start,
  last,
  days,
  begun: start <= TODAY,
  finishedOn: null,
  marks: [],
  today: { standing, from: 0, to: null, endsWith: null, endsIn: null, minutes: null, daysLeft: 1, minutesPerDay },
});

describe("what the days ask", () => {
  it("adds up each pace's minutes a day on its days that count, from today on", () => {
    const bars = [bar(TODAY - 5, TODAY + 2, 60), bar(TODAY + 1, TODAY + 3, 30, "planned", WEEKDAYS), bar(TODAY - 9, TODAY - 2, 45, "late"), bar(TODAY - 9, TODAY + 9, 45, "finished")];
    // Sunday 20 to Friday 25.
    expect(askedByDay(bars, TODAY - 1, TODAY + 4, TODAY)).toEqual([0, 60, 90, 90, 30, 0]);
  });

  it("finds the busiest day ahead", () => {
    expect(busiestDay([0, 60, 90, 90, 30], TODAY)).toEqual({ day: TODAY + 2, minutes: 90 });
    expect(busiestDay([0, 0], TODAY)).toBeNull();
  });

  it("counts what was spent each day, listening and reading, on the day it began", () => {
    const session = (start: string, ms: number): SessionRecord => ({
      v: 1,
      k: "session",
      dev: "d",
      seq: 1,
      t: start,
      book: { ids: [ribbonClaim("b")] },
      start,
      end: start,
      from_ms: 0,
      to_ms: ms,
      listened_ms: ms,
    });
    const reading = (start: string, ms: number): ReadingRecord => ({
      v: 1,
      k: "reading",
      dev: "d",
      seq: 1,
      t: start,
      book: { ids: [textClaim("c")] },
      start,
      end: start,
      read_ms: ms,
      from: 0,
      to: 0.1,
    });
    const spent = [
      session("2026-12-19T23:30:00.000Z", 40 * MIN),
      session("2026-12-20T08:00:00.000Z", 20 * MIN),
      reading("2026-12-20T21:00:00.000Z", 15 * MIN),
      session("2026-12-01T08:00:00.000Z", HOUR),
    ];
    expect(spentByDay(spent, TODAY - 2, TODAY, 0)).toEqual([40, 35, 0]);
    // Five hours west, half past eleven at night on the 19th is still the 19th, and 8am on the 20th is 3am on the 20th.
    expect(spentByDay(spent, TODAY - 2, TODAY, 300)).toEqual([40, 35, 0]);
  });
});

describe("dragging a bar", () => {
  const planned = { start: TODAY + 7, last: TODAY + 20, begun: false };
  const begun = { start: TODAY - 7, last: TODAY + 20, begun: true };

  it("moves its last day, never to before today or its first day", () => {
    expect(draggedBar(begun, "end", 3, TODAY, EVERY_DAY)).toEqual({ start: TODAY - 7, last: TODAY + 23 });
    expect(draggedBar(begun, "end", -100, TODAY, EVERY_DAY)).toEqual({ start: TODAY - 7, last: TODAY });
    expect(draggedBar(planned, "end", -100, TODAY, EVERY_DAY)).toEqual({ start: TODAY + 7, last: TODAY + 7 });
  });

  it("keeps a day that counts in it", () => {
    // Saturday 26 is today here; weekdays only, so the earliest it can end is Monday 28.
    const saturday = dayOfDate("2026-12-26");
    expect(draggedBar({ start: saturday - 12, last: saturday + 10, begun: true }, "end", -100, saturday, WEEKDAYS)).toEqual({ start: saturday - 12, last: saturday + 2 });
  });

  it("puts a pace past its day right by dragging its end on", () => {
    const late = { start: TODAY - 20, last: TODAY - 3, begun: true };
    expect(draggedBar(late, "end", 10, TODAY, EVERY_DAY)).toEqual({ start: TODAY - 20, last: TODAY + 7 });
    expect(draggedBar(late, "end", 1, TODAY, EVERY_DAY)).toEqual({ start: TODAY - 20, last: TODAY });
  });

  it("moves the whole of a pace not begun, never to before today", () => {
    expect(draggedBar(planned, "whole", 30, TODAY, EVERY_DAY)).toEqual({ start: TODAY + 37, last: TODAY + 50 });
    expect(draggedBar(planned, "whole", -100, TODAY, EVERY_DAY)).toEqual({ start: TODAY, last: TODAY + 13 });
  });

  it("moves the first day of a pace not begun, between today and its last day", () => {
    expect(draggedBar(planned, "start", -3, TODAY, EVERY_DAY)).toEqual({ start: TODAY + 4, last: TODAY + 20 });
    expect(draggedBar(planned, "start", -100, TODAY, EVERY_DAY)).toEqual({ start: TODAY, last: TODAY + 20 });
    expect(draggedBar(planned, "start", 100, TODAY, EVERY_DAY)).toEqual({ start: TODAY + 20, last: TODAY + 20 });
  });

  it("leaves a pace begun where it began", () => {
    expect(draggedBar(begun, "whole", 5, TODAY, EVERY_DAY)).toEqual({ start: TODAY - 7, last: TODAY + 20 });
    expect(draggedBar(begun, "start", 5, TODAY, EVERY_DAY)).toEqual({ start: TODAY - 7, last: TODAY + 20 });
  });

  it("keeps the first day on a day that counts before the last", () => {
    // Weekdays, ending Sunday 10 January: its first day can come no later than Friday 8.
    const p = { start: dayOfDate("2026-12-28"), last: dayOfDate("2027-01-10"), begun: false };
    expect(dateOfDay(draggedBar(p, "start", 100, TODAY, WEEKDAYS).start)).toBe("2027-01-08");
  });

  it("is a pace with new days, chosen now", () => {
    const p: Pace = { bookId: "b", finishBy: "2027-01-31", days: [1], chosenAt: "2026-12-16T09:00:00.000Z" };
    expect(movedPace(p, { start: TODAY + 1, last: TODAY + 30 }, MONDAY)).toEqual({ ...p, startsOn: "2026-12-22", finishBy: "2027-01-20", chosenAt: "2026-12-21T12:00:00.000Z" });
  });
});

describe("the months it shows", () => {
  it("knows where months begin", () => {
    expect(dateOfDay(monthStart(TODAY))).toBe("2026-12-01");
    expect(dateOfDay(addMonths(TODAY, 1))).toBe("2027-01-01");
    expect(dateOfDay(addMonths(TODAY, -12))).toBe("2025-12-01");
    expect(monthsBetween(dayOfDate("2026-11-20"), dayOfDate("2027-02-01")).map(dateOfDay)).toEqual(["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
  });

  it("shows a month before today, a year ahead, and room past every bar", () => {
    const none = calendarSpan([], TODAY);
    expect([dateOfDay(none.from), dateOfDay(none.to)]).toEqual(["2026-11-01", "2027-12-31"]);
    const far = calendarSpan([{ start: dayOfDate("2026-09-10"), last: dayOfDate("2028-03-01") }], TODAY);
    expect([dateOfDay(far.from), dateOfDay(far.to)]).toEqual(["2026-08-01", "2028-05-31"]);
  });
});
