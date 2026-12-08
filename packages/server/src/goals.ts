import type { DatabaseSync } from "node:sqlite";
import { newerGoal, NO_GOAL, type DailyGoal } from "@ribbon/core/goal";
import { stillHereStands, type StillHere } from "@ribbon/core/still-here";

/** Each person's daily goal (packages/core/src/goal.ts), in the database: the one chosen later stands. */
export class Goals {
  constructor(private readonly db: DatabaseSync) {}

  /** The person's goal; off when they never chose one. */
  of(personId: string): DailyGoal {
    const row = this.db.prepare("SELECT minutes, chosen_at FROM person_goal WHERE person_id = ?").get(personId);
    return row ? { minutes: Number(row.minutes), chosenAt: String(row.chosen_at) } : NO_GOAL;
  }

  /** Keep a goal a device chose, unless the one kept was chosen later. The goal that stands. */
  choose(personId: string, goal: DailyGoal): DailyGoal {
    const kept = this.of(personId);
    const stands = newerGoal(kept, goal);
    if (stands === goal && goal.chosenAt) {
      this.db
        .prepare("INSERT INTO person_goal (person_id, minutes, chosen_at) VALUES (?, ?, ?) ON CONFLICT (person_id) DO UPDATE SET minutes = excluded.minutes, chosen_at = excluded.chosen_at")
        .run(personId, goal.minutes, goal.chosenAt);
    }
    return stands;
  }
}

/**
 * Each person's Still here? (packages/core/src/still-here.ts), in the
 * database: the one chosen later stands, and the server's own default
 * stands for someone who never chose.
 */
export class StillHereChoices {
  constructor(
    private readonly db: DatabaseSync,
    private readonly defaultMinutes: number,
  ) {}

  /** The person's; the server's default, chosen by nobody, when they never chose. */
  of(personId: string): StillHere {
    const row = this.db.prepare("SELECT minutes, chosen_at FROM person_still_here WHERE person_id = ?").get(personId);
    return row ? { minutes: Number(row.minutes), chosenAt: String(row.chosen_at) } : { minutes: this.defaultMinutes, chosenAt: null };
  }

  /** Keep what a device chose, unless the one kept was chosen later. The one that stands. */
  choose(personId: string, chosen: StillHere): StillHere {
    const stands = stillHereStands(this.of(personId), chosen);
    if (stands === chosen && chosen.chosenAt) {
      this.db
        .prepare("INSERT INTO person_still_here (person_id, minutes, chosen_at) VALUES (?, ?, ?) ON CONFLICT (person_id) DO UPDATE SET minutes = excluded.minutes, chosen_at = excluded.chosen_at")
        .run(personId, chosen.minutes, chosen.chosenAt);
    }
    return stands;
  }
}
