import { describe, expect, it } from "vitest";
import {
  asPace,
  countedDays,
  dateOfDay,
  dayOfDate,
  dayStartPlace,
  EVERY_DAY,
  finishByFor,
  livePaces,
  loadOf,
  mergePaces,
  paceToday,
  recordingForPace,
  startDayOf,
  paceStretchesOf,
  textForPace,
  weekdayOf,
  type Pace,
} from "@ribbon/core/pace";
import { ribbonClaim, textClaim, type ReadingRecord, type SessionRecord } from "@ribbon/core/poslog";

const MIN = 60_000;
const HOUR = 60 * MIN;
// Monday 21 December 2026, at noon, in UTC (time zone offset 0).
const MONDAY = Date.parse("2026-12-21T12:00:00.000Z");
const WEEKDAYS = [1, 2, 3, 4, 5];

const pace = (finishBy: string, days: readonly number[] = EVERY_DAY): Pace => ({ bookId: "b", finishBy, days: [...days], chosenAt: "2026-12-20T09:00:00.000Z" });
const tenHours = recordingForPace(10 * HOUR, 1, []);
const at = (atDayStart: number, now = atDayStart, finished = false) => ({ atDayStart, now, finished });

const session = (start: string, fromMs: number, toMs: number, book = "b"): SessionRecord => ({
  v: 1, k: "session", dev: "d", seq: 1, t: start, book: { ids: [ribbonClaim(book)] }, start, end: start, from_ms: fromMs, to_ms: toMs, listened_ms: toMs - fromMs,
});
const reading = (start: string, readMs: number, from: number, to: number, book = "b"): ReadingRecord => ({
  v: 1, k: "reading", dev: "d", seq: 1, t: start, book: { ids: [textClaim(book)] }, start, end: start, read_ms: readMs, from, to,
});

describe("days on the person's own calendar", () => {
  it("turns dates into day numbers and back, and knows the day of the week", () => {
    expect(dateOfDay(dayOfDate("2026-12-21"))).toBe("2026-12-21");
    expect(weekdayOf(dayOfDate("2026-12-21"))).toBe(1);
    expect(weekdayOf(dayOfDate("2026-12-27"))).toBe(7);
  });

  it("counts only the days that count", () => {
    const mon = dayOfDate("2026-12-21");
    expect(countedDays(mon, mon + 6, EVERY_DAY)).toBe(7);
    expect(countedDays(mon, mon + 6, WEEKDAYS)).toBe(5);
    expect(countedDays(mon + 5, mon + 6, WEEKDAYS)).toBe(0);
  });
});

describe("today's share", () => {
  it("spreads what's left evenly over the days that count, today first", () => {
    // Ten days, today to the 30th: an hour a day of a ten-hour book.
    const t = paceToday(pace("2026-12-30"), tenHours, at(0), MONDAY, 0);
    expect(t).toMatchObject({ standing: "on", from: 0, endsWith: null, daysLeft: 10 });
    expect(t.to).toBeCloseTo(0.1);
    expect(t.minutes).toBeCloseTo(60);
    expect(t.minutesPerDay).toBeCloseTo(60);
  });

  it("is in minutes of your time, at the speed you hear the book at", () => {
    const t = paceToday(pace("2026-12-30"), recordingForPace(10 * HOUR, 1.25, []), at(0), MONDAY, 0);
    expect(t.minutes).toBeCloseTo(48);
  });

  it("ends at the close of a chapter when one ends near the even place", () => {
    const book = recordingForPace(10 * HOUR, 1, [
      { endMs: 0.4 * HOUR, title: "Book I" },
      { endMs: 0.9 * HOUR, title: "Book II" },
      { endMs: 2 * HOUR, title: "Book III" },
    ]);
    const t = paceToday(pace("2026-12-30"), book, at(0), MONDAY, 0);
    expect(t.to).toBeCloseTo(0.09);
    expect(t.endsWith).toBe("Book II");
    expect(t.minutes).toBeCloseTo(54);
    // A chapter further than a quarter of a share away is no stopping place: the share ends partway through it.
    const far = recordingForPace(10 * HOUR, 1, [{ endMs: 1.3 * HOUR, title: "Long" }]);
    const partway = paceToday(pace("2026-12-30"), far, at(0), MONDAY, 0);
    expect(partway).toMatchObject({ endsWith: null, endsIn: { title: "Long" } });
    expect(partway.endsIn!.minutes).toBeCloseTo(60);
  });

  it("is done once you reach its end, give or take thirty seconds", () => {
    const share = paceToday(pace("2026-12-30"), tenHours, at(0, 0.05), MONDAY, 0);
    expect(share.standing).toBe("on");
    const end = share.to!;
    expect(paceToday(pace("2026-12-30"), tenHours, at(0, end - 20_000 / (10 * HOUR)), MONDAY, 0).standing).toBe("done");
    expect(paceToday(pace("2026-12-30"), tenHours, at(0, 0.3), MONDAY, 0)).toMatchObject({ standing: "done", to: end });
  });

  it("asks a little more of each day left after days are missed", () => {
    // A tenth done, five days left: each asks 18% of the book.
    const t = paceToday(pace("2026-12-25"), tenHours, at(0.1), MONDAY, 0);
    expect(t.daysLeft).toBe(5);
    expect(t.to).toBeCloseTo(0.28);
    expect(t.minutesPerDay).toBeCloseTo(108);
  });

  it("asks for the rest on the last day", () => {
    expect(paceToday(pace("2026-12-21"), tenHours, at(0.95), MONDAY, 0)).toMatchObject({ to: 1, endsWith: "the end", daysLeft: 1 });
  });

  it("has nothing on a day that doesn't count, and spreads the rest over the days that do", () => {
    const sunday = MONDAY + 6 * 24 * HOUR;
    const t = paceToday(pace("2027-01-01", WEEKDAYS), tenHours, at(0.5), sunday, 0);
    expect(t).toMatchObject({ standing: "day-off", to: null, daysLeft: 5 });
    expect(t.minutesPerDay).toBeCloseTo(60);
  });

  it("is late once the day to finish by has passed, and over once the book is finished", () => {
    expect(paceToday(pace("2026-12-20"), tenHours, at(0.5), MONDAY, 0)).toMatchObject({ standing: "late", to: null, daysLeft: 0 });
    expect(paceToday(pace("2026-12-30"), tenHours, at(1, 1, true), MONDAY, 0)).toMatchObject({ standing: "finished", to: null });
  });

  it("has no minutes for a book whose length isn't known yet, but still a place to reach", () => {
    const t = paceToday(pace("2026-12-30"), textForPace([]), at(0.2), MONDAY, 0);
    expect(t.minutes).toBeNull();
    expect(t.to).toBeCloseTo(0.28);
  });
});

describe("a pace planned before it's begun", () => {
  const planned = (startsOn: string, finishBy: string, days: readonly number[] = EVERY_DAY): Pace => ({ ...pace(finishBy, days), startsOn });

  it("begins on its start day, or on the day it was chosen when it has none", () => {
    expect(startDayOf(planned("2027-01-04", "2027-01-31"), 0)).toBe(dayOfDate("2027-01-04"));
    expect(startDayOf(pace("2027-01-31"), 0)).toBe(dayOfDate("2026-12-20"));
    // Chosen at 9am UTC on the 20th is still the 20th five hours west, and the 20th is the day it began there too.
    expect(startDayOf(pace("2027-01-31"), 300)).toBe(dayOfDate("2026-12-20"));
  });

  it("asks nothing before its first day, and spreads the book over its own days", () => {
    // Ten days from Monday 4 January: an hour a day of a ten-hour book, from then.
    const t = paceToday(planned("2027-01-04", "2027-01-13"), tenHours, at(0), MONDAY, 0);
    expect(t).toMatchObject({ standing: "planned", to: null, minutes: null, daysLeft: 10 });
    expect(t.minutesPerDay).toBeCloseTo(60);
  });

  it("is on from its first day", () => {
    const t = paceToday(planned("2026-12-21", "2026-12-30"), tenHours, at(0), MONDAY, 0);
    expect(t).toMatchObject({ standing: "on", daysLeft: 10 });
    expect(t.minutes).toBeCloseTo(60);
  });

  it("counts minutes a day from its first day", () => {
    // Sixty minutes a day of ten hours is ten days: from Monday 4 January, the 13th.
    expect(finishByFor(60, 1, 10 * HOUR, EVERY_DAY, MONDAY, 0, dayOfDate("2027-01-04"))).toBe("2027-01-13");
    // A start day already gone counts from today.
    expect(finishByFor(60, 1, 10 * HOUR, EVERY_DAY, MONDAY, 0, dayOfDate("2026-12-01"))).toBe("2026-12-30");
  });

  it("is late when none of its days that count fall between its first and its last", () => {
    expect(paceToday(planned("2027-01-09", "2027-01-10", WEEKDAYS), tenHours, at(0), MONDAY, 0).standing).toBe("late");
  });

  it("keeps a start day from outside only when it is one", () => {
    const from = { bookId: "b", finishBy: "2027-01-31", days: [1], chosenAt: "2026-12-21T09:00:00Z" };
    expect(asPace({ ...from, startsOn: "2027-01-04" })?.startsOn).toBe("2027-01-04");
    expect(asPace({ ...from, startsOn: "soon" })).toEqual({ ...from, chosenAt: "2026-12-21T09:00:00.000Z" });
  });
});

describe("where today began", () => {
  it("is where the day's first listening or reading started, or where you are before any", () => {
    const stretches = [
      { startMs: Date.parse("2026-12-20T21:00:00.000Z"), from: 0.1 },
      { startMs: Date.parse("2026-12-21T10:00:00.000Z"), from: 0.25 },
      { startMs: Date.parse("2026-12-21T08:00:00.000Z"), from: 0.2 },
    ];
    expect(dayStartPlace(stretches, 0.3, MONDAY, 0)).toBe(0.2);
    expect(dayStartPlace(stretches.slice(0, 1), 0.3, MONDAY, 0)).toBe(0.3);
  });

  it("is on the person's own day", () => {
    // Listening began at 23:00 UTC on Monday; it's 02:00 UTC on Tuesday.
    // Five hours west both are Monday evening; in UTC they're two days.
    const stretch = [{ startMs: Date.parse("2026-12-21T23:00:00.000Z"), from: 0.4 }];
    const tuesday2am = Date.parse("2026-12-22T02:00:00.000Z");
    expect(dayStartPlace(stretch, 0.5, tuesday2am, 300)).toBe(0.4);
    expect(dayStartPlace(stretch, 0.5, tuesday2am, 0)).toBe(0.5);
  });

  it("comes from a recording's sessions, or a text's readings when it's only read", () => {
    const spent = [session("2026-12-21T08:00:00.000Z", 1 * HOUR, 2 * HOUR), session("2026-12-21T08:00:00.000Z", 0, HOUR, "other"), reading("2026-12-21T07:00:00.000Z", 10 * MIN, 0.3, 0.32)];
    expect(paceStretchesOf(spent, "b", 10 * HOUR)).toEqual([{ startMs: Date.parse("2026-12-21T08:00:00.000Z"), from: 0.1, to: 0.2 }]);
    expect(paceStretchesOf(spent, "b", 0)).toEqual([{ startMs: Date.parse("2026-12-21T07:00:00.000Z"), from: 0.3, to: 0.32 }]);
  });
});

describe("a book that is only read", () => {
  it("knows how long it takes you once you've read ten minutes of it", () => {
    expect(textForPace([reading("2026-12-20T07:00:00.000Z", 5 * MIN, 0, 0.01)]).lengthMs).toBeNull();
    // Twenty minutes took you 4% of the way: the whole is 500 minutes.
    const book = textForPace([reading("2026-12-20T07:00:00.000Z", 12 * MIN, 0, 0.02), reading("2026-12-20T09:00:00.000Z", 8 * MIN, 0.02, 0.04)]);
    expect(book.lengthMs! / MIN).toBeCloseTo(500);
  });
});

describe("choosing minutes a day instead of a day", () => {
  it("finds the day that many minutes a day finishes on", () => {
    // Ten hours at an hour a day: ten days, today the first.
    expect(finishByFor(60, 1, 10 * HOUR, EVERY_DAY, MONDAY, 0)).toBe("2026-12-30");
    // Weekdays only: two weeks of five.
    expect(finishByFor(60, 1, 10 * HOUR, WEEKDAYS, MONDAY, 0)).toBe("2027-01-01");
    // Half left at twenty-five minutes a day: twelve days.
    expect(finishByFor(25, 0.5, 10 * HOUR, EVERY_DAY, MONDAY, 0)).toBe("2027-01-01");
  });
});

describe("what your paces ask against what you've done lately", () => {
  // Twenty minutes a day for the last four weeks.
  const lately = Array.from({ length: 28 }, (_, i) => session(new Date(MONDAY - (i + 1) * 24 * HOUR).toISOString(), 0, 20 * MIN));

  it("is too much well over your own last four weeks", () => {
    expect(loadOf(25, lately, MONDAY, 0)).toEqual({ needMinutes: 25, latelyMinutes: 20, tooMuch: false });
    expect(loadOf(45, lately, MONDAY, 0).tooMuch).toBe(true);
  });

  it("never minds half an hour, even with nothing done lately, and doesn't count today", () => {
    const today = [session("2026-12-21T08:00:00.000Z", 0, 3 * HOUR)];
    expect(loadOf(30, today, MONDAY, 0)).toMatchObject({ latelyMinutes: 0, tooMuch: false });
    expect(loadOf(35, today, MONDAY, 0).tooMuch).toBe(true);
  });
});

describe("keeping paces on every device", () => {
  const here = pace("2027-01-31");
  const later = { ...pace("2027-02-14"), chosenAt: "2026-12-21T09:00:00.000Z" };
  const takenOff = { ...pace("2027-01-31"), chosenAt: "2026-12-22T09:00:00.000Z", ended: true };

  it("keeps the one chosen later for each book", () => {
    expect(mergePaces([here], [later])).toEqual([later]);
    expect(mergePaces([later], [here])).toEqual([later]);
    expect(mergePaces([here], [{ ...later, bookId: "c" }])).toHaveLength(2);
  });

  it("lets taking a pace off win over an older choice, and leaves it out of the ones on", () => {
    const merged = mergePaces([later], [takenOff]);
    expect(merged).toEqual([takenOff]);
    expect(livePaces(merged)).toEqual([]);
  });

  it("puts the soonest finish first", () => {
    expect(livePaces([later, { ...here, bookId: "c" }]).map((p) => p.finishBy)).toEqual(["2027-01-31", "2027-02-14"]);
  });

  it("takes only what is a pace from outside", () => {
    expect(asPace({ bookId: "b", finishBy: "2027-01-31", days: [5, 1, 1, 9], chosenAt: "2026-12-21T09:00:00Z" })).toEqual({ bookId: "b", finishBy: "2027-01-31", days: [1, 5], chosenAt: "2026-12-21T09:00:00.000Z" });
    expect(asPace({ bookId: "b", finishBy: "31/01/2027", days: [1], chosenAt: "2026-12-21T09:00:00Z" })).toBeNull();
    expect(asPace({ bookId: "b", finishBy: "2027-01-31", days: [], chosenAt: "2026-12-21T09:00:00Z" })).toBeNull();
    expect(asPace({ bookId: "b", finishBy: "2027-01-31", days: [1], chosenAt: "yesterday" })).toBeNull();
    expect(asPace(null)).toBeNull();
  });
});
