import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db.ts";
import { Paces } from "../src/goals.ts";

/** A server from before paces had start days (0.58.0) keeps its paces, and takes start days from then on. */
describe("paces from before start days", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ribbon-paces-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("keep the day they began on, and take start days from then on", () => {
    // The table as 0.58.0 made it, with a pace in it.
    const before = new DatabaseSync(path.join(dir, "ribbon.db"));
    before.exec(
      `CREATE TABLE person_pace (person_id TEXT NOT NULL, book_id TEXT NOT NULL, finish_by TEXT NOT NULL, days TEXT NOT NULL, chosen_at TEXT NOT NULL, ended INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (person_id, book_id))`,
    );
    before.prepare("INSERT INTO person_pace VALUES ('ann', 'slow', '2027-03-14', '1,3,5', '2026-12-20T10:00:00.000Z', 0)").run();
    before.close();

    const db = openDatabase(dir);
    const paces = new Paces(db);
    expect(paces.of("ann")).toEqual([{ bookId: "slow", finishBy: "2027-03-14", days: [1, 3, 5], chosenAt: "2026-12-20T10:00:00.000Z" }]);
    const planned = { bookId: "slow", startsOn: "2027-01-04", finishBy: "2027-03-14", days: [1, 3, 5], chosenAt: "2026-12-21T10:00:00.000Z" };
    expect(paces.choose("ann", planned)).toEqual(planned);
    expect(paces.of("ann")).toEqual([planned]);
    db.close();
    // Opened again, nothing is added twice.
    openDatabase(dir).close();
  });
});
