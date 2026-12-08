import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppController } from "../src/app/controller";
import { wantsToPlay } from "@ribbon/core/playback";
import { FakeMedia } from "./support/fake-media";
import { Holds, proofHost, proofLibrary, proofPlatform, proofWorld, ROOT, settle } from "./support/proof-app";

/**
 * Still here? on the desktop: a book that plays on with nobody touching the
 * computer pauses after the person's minutes, and asks when they're back.
 * The proofs' book is two minutes long, so these choose one minute; the
 * forty-five of the default are core's to count (core/test/still-here.test.ts).
 */
describe("Still here?", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = proofWorld();
  });
  afterEach(() => restore());

  /** Ribbon open on the proofs' library with Paired playing, on a computer whose idle time the test says. */
  async function app(idleMs: (() => number) | null) {
    const host = proofHost(proofLibrary(), new Holds(), idleMs ? { idleMs: async () => idleMs() } : {});
    const c = new AppController(proofPlatform(host, {}, [ROOT]));
    await c.boot();
    await settle();
    const minutes = c.getState().stillHere.minutes;
    await c.setStillHere(1);
    await c.playBook(c.getState().books.find((b) => b.book.title === "Paired")!);
    await settle();
    return { c, minutes, playing: () => wantsToPlay(c.getState().player.status), at: () => c.getState().player.positionMs };
  }

  /** The book plays on for `ms`, a second at a time. */
  async function playFor(ms: number) {
    for (let t = 0; t < ms; t += 1_000) {
      for (const m of FakeMedia.all) m.advance(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
    }
  }

  it("is 45 minutes until chosen; pauses once nobody has touched the computer for them, asks, and goes back to where they were", async () => {
    let touched = Date.now();
    const { c, minutes, playing, at } = await app(() => Date.now() - touched);
    expect(minutes).toBe(45);
    expect(playing()).toBe(true);

    // Someone there for twenty seconds, then nobody: under a minute later it still plays.
    await playFor(20_000);
    touched = Date.now();
    const there = at();
    await playFor(50_000);
    expect(playing()).toBe(true);
    expect(c.getState().stillHereAsked).toBeNull();

    await playFor(30_000);
    expect(playing()).toBe(false);
    const asked = c.getState().stillHereAsked!;
    expect(asked.minutes).toBe(1);
    // Where it was when someone was last there, to within the player's last word on where it is.
    expect(Math.abs(asked.awakeMs! - there)).toBeLessThanOrEqual(2_000);

    await c.answerStillHere("there");
    await settle();
    expect(playing()).toBe(true);
    expect(Math.abs(at() - asked.awakeMs!)).toBeLessThan(1_000);
    expect(c.getState().stillHereAsked).toBeNull();
    c.destroy();
  });

  it("counts from the moment the book began playing, and never pauses when it's off or the computer can't say", async () => {
    // Untouched for hours before it was played from a headset: not paused at once.
    const { c, playing } = await app(() => 5 * 3_600_000);
    await playFor(40_000);
    expect(playing()).toBe(true);
    await playFor(40_000);
    expect(playing()).toBe(false);
    expect(c.getState().stillHereAsked).toMatchObject({ minutes: 1 });
    c.dismissStillHere();
    expect(c.getState().stillHereAsked).toBeNull();
    c.destroy();

    const off = await app(() => 5 * 3_600_000);
    await off.c.setStillHere(0);
    await playFor(90_000);
    expect(off.playing()).toBe(true);
    off.c.destroy();

    const blind = await app(null);
    await playFor(90_000);
    expect(blind.playing()).toBe(true);
    blind.c.destroy();
  });
});
