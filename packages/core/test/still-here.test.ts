import { describe, expect, it } from "vitest";
import { stillHereStands, StillHereWatch, type StillHere } from "../src/still-here";

const MIN = 60_000;

describe("which Still here? stands", () => {
  const serverDefault: StillHere = { minutes: 60, chosenAt: null };
  const chosen = (minutes: number, at: string): StillHere => ({ minutes, chosenAt: at });

  it("is the one chosen later, and the server's default where nobody chose", () => {
    expect(stillHereStands({ minutes: 45, chosenAt: null }, serverDefault)).toBe(serverDefault);
    const here = chosen(30, "2026-12-08T10:00:00.000Z");
    expect(stillHereStands(here, serverDefault)).toBe(here);
    const later = chosen(0, "2026-12-08T11:00:00.000Z");
    expect(stillHereStands(here, later)).toBe(later);
    expect(stillHereStands(later, here)).toBe(later);
  });
});

describe("watching a book play for nobody being there", () => {
  it("pauses once nobody has touched anything for the minutes chosen, back to where they were last there", () => {
    const w = new StillHereWatch();
    const t0 = Date.parse("2026-12-08T22:00:00.000Z");
    w.started(t0);
    // Touched a moment ago: there.
    expect(w.see(5_000, 31_000, 1, 45, t0 + 30_000)).toBeNull();
    // Then nobody, for 44 minutes: not yet.
    expect(w.see(44 * MIN, 31_000 + 44 * MIN, 1, 45, t0 + 45 * MIN)).toBeNull();
    // 45: pause, and they were last there 45 minutes of narration back.
    expect(w.see(45 * MIN, 31_000 + 45 * MIN, 1, 45, t0 + 46 * MIN)).toBe(31_000);
    // At 1.5x, 45 minutes heard is more of the book.
    expect(w.see(45 * MIN, 31_000 + 1.5 * 45 * MIN, 1.5, 45, t0 + 46 * MIN)).toBe(31_000);
  });

  it("doesn't count the time before the book began playing, and never pauses when it's off or nothing plays", () => {
    const w = new StillHereWatch();
    const t0 = Date.parse("2026-12-08T22:00:00.000Z");
    // Nothing plays: nothing to say.
    expect(w.see(3 * 60 * MIN, 0, 1, 45, t0)).toBeNull();
    // Played from a headset, with the keyboard untouched for hours: counted from the play, and back to where it began.
    w.started(t0);
    expect(w.see(3 * 60 * MIN, 10 * MIN, 1, 45, t0 + 10 * MIN)).toBeNull();
    expect(w.see(4 * 60 * MIN, 45 * MIN, 1, 45, t0 + 45 * MIN)).toBe(0);
    // Off.
    expect(w.see(4 * 60 * MIN, 45 * MIN, 1, 0, t0 + 45 * MIN)).toBeNull();
    w.stopped();
    expect(w.see(4 * 60 * MIN, 45 * MIN, 1, 45, t0 + 50 * MIN)).toBeNull();
  });
});
