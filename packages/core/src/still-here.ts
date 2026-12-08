/**
 * Still here?: a book that plays on with nobody there pauses after so many
 * minutes, and coming back asks "Still here?". Nobody there is a phone's
 * screen locked, or a computer nobody has touched; a TV, which has no lock,
 * asks after that long with nothing pressed, as it always has. Off at 0
 * minutes.
 *
 * It's the person's, the same on every device, kept as the daily goal is
 * (goal.ts): on the server and on the machine, the one chosen later
 * standing. Never chosen, a server's own default stands
 * (RIBBON_STILL_HERE_MINUTES), and 45 minutes where there's no server.
 */
export interface StillHere {
  minutes: number;
  /** When it was chosen, ISO; null for the default nobody chose. */
  chosenAt: string | null;
}

/** The minutes when nobody has chosen, and no server says otherwise. */
export const STILL_HERE_MINUTES = 45;

/** The minutes there are to choose from; 0 is off. */
export const STILL_HERE_CHOICES = [0, 15, 30, 45, 60, 90, 120] as const;

/**
 * Which of two stands: the one chosen later. On a tie, `b`: a device
 * passes the server's as `b`, so where neither was chosen the server's
 * default stands; the server passes the one just chosen.
 */
export function stillHereStands(a: StillHere, b: StillHere): StillHere {
  const at = (s: StillHere) => (s.chosenAt ? Date.parse(s.chosenAt) : -Infinity);
  return at(a) > at(b) ? a : b;
}

/**
 * A book playing, watched for nobody being there. Told now and then how
 * long it's been since anyone touched the device, it says when to pause,
 * and where the narration was when someone was last there, which coming
 * back offers to go back to. Time before the book began playing doesn't
 * count: pressing play from a headset is someone there too.
 */
export class StillHereWatch {
  private since: number | null = null;

  /** The book began playing here. */
  started(nowMs = Date.now()): void {
    this.since = nowMs;
  }

  /** It stopped playing: nothing to watch until it plays again. */
  stopped(): void {
    this.since = null;
  }

  /**
   * How long since anyone touched the device, and where the narration is
   * now, at what speed. Null while someone has been there within
   * `minutes`; once nobody has, time to pause, and the moment of the
   * narration when someone last was: that long back, heard at that speed.
   */
  see(idleMs: number, positionMs: number, speed: number, minutes: number, nowMs = Date.now()): number | null {
    if (this.since === null || minutes <= 0) return null;
    const away = Math.min(idleMs, nowMs - this.since);
    if (away < minutes * 60_000) return null;
    return Math.max(0, Math.round(positionMs - away * speed));
  }
}
