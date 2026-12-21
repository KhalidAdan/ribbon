import { CalendarDaysIcon, CheckIcon } from "@heroicons/react/16/solid";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { dateOfDay, dayOfDate, EVERY_DAY, finishByFor, startDayOf, type Load, type Pace, type PaceToday } from "@ribbon/core/pace";
import { dayOf } from "@ribbon/core/stats";
import { formatLeft } from "@ribbon/core/speed";
import { onlyRead } from "@ribbon/core/kind";
import { useAppState, useController } from "./store";
import { Button } from "./Button";
import { Cover } from "./Cover";
import { Dialog } from "./Dialog";
import { Group, Row, SectionHeader } from "./kit";

/**
 * Paces on the desktop (core/pace.ts, docs/STUDY.md): a day to finish a
 * book by, and today's share of it. Chosen on a book's page (`PaceDialog`,
 * `PaceOnPage`); every pace that's on is listed on Home under Today
 * (`PacesToday`). Nothing here asks for attention: a share done is a quiet
 * tick, a missed day is nothing at all.
 */

const MIN = 60_000;
const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** The minutes a day to offer in place of a day to finish by. */
const MINUTES_CHOICES = [10, 15, 20, 30, 45, 60, 90] as const;
/** A new pace's day to finish by, before it's changed: four weeks from today. */
const FIRST_WEEKS = 4;

/** Minutes as they're spent: "17 min", "1h 5m". */
export function paceMinutes(minutes: number): string {
  return formatLeft(Math.max(1, Math.round(minutes)) * MIN);
}

/** A day to finish by, as people say it: "14 March", with its year when it isn't this one. */
export function finishDay(date: string, nowMs = Date.now()): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  const sameYear = at.getUTCFullYear() === new Date(nowMs).getFullYear();
  return at.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/** The days that count, in words: "every day", "weekdays", "weekends", or "Mon, Wed, Fri". */
export function countedDaysText(days: readonly number[]): string {
  const key = [...days].sort((a, b) => a - b).join("");
  if (key === "1234567") return "every day";
  if (key === "12345") return "weekdays";
  if (key === "67") return "weekends";
  return days.map((d) => WEEKDAY_NAMES[d - 1]).join(", ");
}

/**
 * Where a pace stands today, without a full stop, for a caller to end:
 * where today's share ends and how long it is ("To the end of Book IV ·
 * 17 min"), or that it's done, a day off, still to begin, finished, or
 * past its day.
 */
export function shareLine(t: PaceToday, pace?: Pace): string {
  switch (t.standing) {
    case "planned": {
      const begins = pace?.startsOn ? `Begins ${finishDay(pace.startsOn)}` : "Not begun yet";
      return t.minutesPerDay != null ? `${begins}; ${paceMinutes(t.minutesPerDay)} a day from then` : begins;
    }
    case "finished":
      return "Finished";
    case "late":
      return "Its day to finish by has passed: choose another";
    case "day-off":
      return t.minutesPerDay != null ? `A day off; ${paceMinutes(t.minutesPerDay)} a day on the days that count` : "A day off";
    case "done":
      return "Done for today";
    default: {
      const to =
        t.endsWith === "the end"
          ? "To the end of the book"
          : t.endsWith
            ? `To the end of ${t.endsWith}`
            : t.endsIn
              ? t.endsIn.minutes != null
                ? `To ${paceMinutes(t.endsIn.minutes)} into ${t.endsIn.title}`
                : `Partway through ${t.endsIn.title}`
              : `To ${Math.round((t.to ?? 0) * 100)}% of the way`;
      return t.minutes != null ? `${to} · ${paceMinutes(t.minutes)}` : to;
    }
  }
}

/** What all your paces ask a day against what you've done lately, when it's too much: said once, plainly, and nothing more. */
export function loadLine(load: Load): string | null {
  if (!load.tooMuch) return null;
  const lately = Math.round(load.latelyMinutes);
  return lately > 0
    ? `Your paces ask ${paceMinutes(load.needMinutes)} a day; lately you've spent about ${paceMinutes(lately)} a day with your books.`
    : `Your paces ask ${paceMinutes(load.needMinutes)} a day, more than you've spent with your books lately.`;
}

/** The busiest day ahead, when it's well over what you've done lately: said once, plainly. */
export function busiestLine(day: number, load: Load): string {
  const lately = Math.round(load.latelyMinutes);
  const when = finishDay(dateOfDay(day));
  return lately > 0
    ? `At their busiest, on ${when}, your paces would ask ${paceMinutes(load.needMinutes)}; lately you've spent about ${paceMinutes(lately)} a day with your books.`
    : `At their busiest, on ${when}, your paces would ask ${paceMinutes(load.needMinutes)}, more than you've spent with your books lately.`;
}

/** How near a planned book's first day must be for Home's Today to show it. */
const SOON_DAYS = 7;

/** Whether a book can keep a pace: anything with a recording or a text. A comic is pages, read as they come. */
export function keepsPace(book: ScannedBook): boolean {
  return !book.book.comic;
}

/**
 * Choosing a pace for a book: the day to finish by (or the minutes a day,
 * which say the day), and the days of the week that count. What it would
 * ask comes up as it's chosen, with what all your paces would ask together
 * against what you've done lately, when that's too much.
 */
export function PaceDialog({ book, open, onClose, startsOn: firstDay }: { book: ScannedBook; open: boolean; onClose: () => void; startsOn?: string | undefined }) {
  const c = useController();
  const kept = useAppState((s) => s.paces.find((p) => p.bookId === book.book.id && !p.ended) ?? null);
  // Redrawn as history comes in, so what it would ask is from where you are.
  useAppState((s) => s.history);
  const now = Date.now();
  const tz = new Date(now).getTimezoneOffset();
  const today = dayOf(now, tz);
  // A pace kept begins where it began; once that day has come, it's begun and stays so.
  const keptStart = kept ? startDayOf(kept, tz) : null;
  const begun = keptStart !== null && keptStart <= today;
  const startOf = () => (keptStart !== null ? dateOfDay(keptStart) : (firstDay ?? dateOfDay(today)));
  const finishOf = (start: string) => kept?.finishBy ?? dateOfDay(Math.max(today, dayOfDate(start)) + FIRST_WEEKS * 7 - 1);
  const [startsOn, setStartsOn] = useState(startOf);
  const [finishBy, setFinishBy] = useState(() => finishOf(startOf()));
  const [days, setDays] = useState<number[]>(kept?.days ?? [...EVERY_DAY]);
  // Opened again, it starts from the pace kept.
  useEffect(() => {
    if (!open) return;
    const start = startOf();
    setStartsOn(start);
    setFinishBy(finishOf(start));
    setDays(kept?.days ?? [...EVERY_DAY]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(dayOfDate(d));
  const startDay = isDate(startsOn) ? dayOfDate(startsOn) : today;
  const draft: Pace = { bookId: book.book.id, finishBy, days, startsOn, chosenAt: new Date(now).toISOString() };
  const valid = days.length > 0 && isDate(finishBy) && isDate(startsOn) && (begun || startDay >= today) && dayOfDate(finishBy) >= Math.max(today, startDay);
  const t = valid ? c.paceTodayOf(draft, book, now, tz) : null;
  const ahead = valid ? c.paceAhead(draft, now) : null;
  // Minutes a day need the book's length: a book only read has one once you've read some of it.
  const lengthMs = c.paceLengthMs(book);
  const left = t ? 1 - t.from : 1;

  const toggle = (d: number) => setDays((was) => (was.includes(d) ? was.filter((x) => x !== d) : [...was, d].sort((a, b) => a - b)));
  const save = () => {
    if (!valid) return;
    void c.setPace(book.book.id, finishBy, days, begun ? undefined : startsOn);
    onClose();
  };

  const count = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const from = t?.standing === "planned" ? `, from ${finishDay(startsOn)}` : "";
  let says: string;
  if (!valid)
    says =
      days.length === 0
        ? "Choose at least one day that counts."
        : !begun && startDay < today
          ? "Choose a first day from today on."
          : `Choose a day to finish by from ${finishDay(dateOfDay(Math.max(today, startDay)))} on.`;
  else if (!t || t.daysLeft === 0) says = "None of the days that count fall before then. Choose a later day, or more days.";
  else if (t.minutesPerDay != null) says = `About ${paceMinutes(t.minutesPerDay)} a day, on ${count(t.daysLeft)}${from}.`;
  else says = `${count(t.daysLeft)} to go${from}. Ribbon will know the minutes once you've read ten minutes of it.`;
  // What the busiest day ahead would ask, all paces together, when that's well over what you're used to.
  const tooMuch = ahead && ahead.load.tooMuch ? (ahead.day === today ? loadLine(ahead.load) : busiestLine(ahead.day, ahead.load)) : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelId="pace-title"
      title={`Finish ${book.book.title} by…`}
      description={
        onlyRead(book.book)
          ? "Ribbon works out each day's share from how much is left, at the pace you read it. Miss a day and the rest is spread over the days left."
          : "Ribbon works out each day's share from how much is left, at the speed you listen to it, ending at a chapter where one is near. Miss a day and the rest is spread over the days left."
      }
      actions={
        <>
          {kept && (
            <Button
              variant="ghost"
              onClick={() => {
                void c.endPace(book.book.id);
                onClose();
              }}
            >
              Take the pace off
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid || !t || t.daysLeft === 0} onClick={save}>
            {kept ? "Save" : "Set the pace"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 px-5 pt-5 pb-6">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          {!begun && (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm/5 font-medium text-ink-2 sm:text-[0.8125rem]/5">Begin on</span>
              <input
                type="date"
                name="begin-on"
                value={startsOn}
                min={dateOfDay(today)}
                onChange={(e) => {
                  const start = e.target.value;
                  setStartsOn(start);
                  // A finish before the new first day moves with it, keeping the weeks it had.
                  if (isDate(start) && isDate(finishBy) && dayOfDate(finishBy) < dayOfDate(start)) setFinishBy(dateOfDay(dayOfDate(finishBy) + (dayOfDate(start) - startDay)));
                }}
                className={CONTROL}
              />
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            <span className="text-sm/5 font-medium text-ink-2 sm:text-[0.8125rem]/5">Finish by</span>
            <input type="date" name="finish-by" value={finishBy} min={dateOfDay(Math.max(today, startDay))} onChange={(e) => setFinishBy(e.target.value)} className={CONTROL} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm/5 font-medium text-ink-2 sm:text-[0.8125rem]/5">Or, minutes a day</span>
            <select
              name="minutes-a-day"
              value=""
              disabled={lengthMs == null}
              onChange={(e) => {
                const m = Number(e.target.value);
                if (m > 0 && lengthMs != null) setFinishBy(finishByFor(m, left, lengthMs, days.length ? days : EVERY_DAY, now, tz, startDay));
              }}
              className={clsx(CONTROL, "disabled:text-ink-3")}
            >
              <option value="">{lengthMs == null ? "Not known yet" : "Choose…"}</option>
              {MINUTES_CHOICES.map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </label>
        </div>
        <fieldset>
          <legend className="text-sm/5 font-medium text-ink-2 sm:text-[0.8125rem]/5">The days that count</legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {WEEKDAY_NAMES.map((name, i) => {
              const on = days.includes(i + 1);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(i + 1)}
                  className={clsx("min-w-11 rounded-md px-2.5 py-1.5 text-base/6 font-medium ring-1 focus-ring sm:py-1 sm:text-sm/6", on ? "bg-ink text-surface ring-ink" : "bg-raised text-ink-2 ring-line hover:text-ink")}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="flex flex-col gap-1 border-l border-line-strong pl-3" aria-live="polite">
          <p className="text-base/6 text-pretty text-ink tabular-nums sm:text-[0.9375rem]/6">{says}</p>
          {t && t.standing === "on" && <p className="text-sm/5 text-pretty text-ink-2 sm:text-[0.8125rem]/5">Today: {lowerFirst(shareLine(t))}.</p>}
          {tooMuch && <p className="text-sm/5 text-pretty text-ink-2 sm:text-[0.8125rem]/5">{tooMuch}</p>}
        </div>
      </div>
    </Dialog>
  );
}

const ORDER: Record<PaceToday["standing"], number> = { on: 0, done: 1, "day-off": 2, planned: 3, late: 4, finished: 5 };

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

const CONTROL = "rounded-md bg-raised px-2.5 py-1.5 text-base/6 text-ink ring-1 ring-line focus:outline-2 focus:-outline-offset-1 focus:outline-place sm:py-1 sm:text-sm/6";

/** A book's pace on its page, under where you are in it: the day to finish by, and today's share. Nothing when it has none. */
export function PaceOnPage({ book, onChange }: { book: ScannedBook; onChange: () => void }) {
  const day = useAppState((s) => s.pacesToday.find((d) => d.pace.bookId === book.book.id) ?? null);
  if (!day) return null;
  const { pace, today } = day;
  const c = useController();
  return (
    <div className="mt-6 flex max-w-xl flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[10px] bg-surface px-4 py-3 ring-1 ring-line" aria-label="Pace">
      <div className="min-w-0">
        <p className="text-base/6 font-medium text-ink sm:text-sm/5">
          {today.standing === "planned" && pace.startsOn ? `From ${finishDay(pace.startsOn)} to ${finishDay(pace.finishBy)}` : `Finishing by ${finishDay(pace.finishBy)}`}, {countedDaysText(pace.days)}
        </p>
        <p className={clsx("mt-0.5 flex items-center gap-1.5 text-sm/5 text-pretty tabular-nums sm:text-[0.8125rem]/5", today.standing === "done" ? "text-place" : "text-ink-2")}>
          {today.standing === "done" && <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />}
          {today.standing === "on" ? `Today: ${lowerFirst(shareLine(today, pace))}` : `${shareLine(today, pace)}.`}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="sm" leading={CalendarDaysIcon} onClick={() => c.openCalendar()}>
          Calendar
        </Button>
        <Button variant="ghost" size="sm" onClick={onChange}>
          Change…
        </Button>
      </div>
    </div>
  );
}

/**
 * Today, on Home: each pace that's on, soonest finish first, with today's
 * share, a quiet tick once it's done, and what they ask together. When
 * that's well over what you've done lately, it says so, once, and leaves it
 * to you. A book planned to begin within the week shows with its first
 * day; one further off waits on the calendar, and Today names the next.
 */
export function PacesToday() {
  const c = useController();
  const { days, books } = useAppState((s) => ({ days: s.pacesToday, books: s.books }));
  const byId = useMemo(() => new Map(books.map((b) => [b.book.id, b])), [books]);
  const load = useMemo(() => (days.length ? c.paceLoad() : null), [c, days]);
  if (days.length === 0) return null;
  const today = dayOf(Date.now(), new Date().getTimezoneOffset());
  const beginsIn = (p: Pace) => (p.startsOn ? dayOfDate(p.startsOn) - today : 0);
  const shown = days.filter((d) => d.today.standing !== "planned" || beginsIn(d.pace) <= SOON_DAYS);
  const next = days.filter((d) => d.today.standing === "planned" && beginsIn(d.pace) > SOON_DAYS).sort((a, b) => beginsIn(a.pace) - beginsIn(b.pace))[0];
  const nextTitle = next ? byId.get(next.pace.bookId)?.book.title : undefined;
  const shares = days.filter((d) => d.today.standing === "on" || d.today.standing === "done");
  const total = shares.reduce((n, d) => n + (d.today.minutes ?? 0), 0);
  const done = shares.filter((d) => d.today.standing === "done").length;
  // What's still to do today first, then what's done, then the rest; each soonest finish first, as they come.
  const ordered = [...shown].sort((a, b) => ORDER[a.today.standing] - ORDER[b.today.standing] || beginsIn(a.pace) - beginsIn(b.pace));
  const description = [
    shares.length === 0 ? "Nothing today." : total > 0 ? `${paceMinutes(total)} in all today${done ? `, ${done} of ${shares.length} done` : ""}.` : `${done} of ${shares.length} done.`,
    load ? loadLine(load) : null,
    next?.pace.startsOn && nextTitle && shown.length === 0 ? `${nextTitle} begins on ${finishDay(next.pace.startsOn)}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <section aria-labelledby="today-title" className="flex flex-col gap-4">
      <SectionHeader
        id="today-title"
        title="Today"
        description={description}
        actions={
          <Button variant="ghost" size="sm" leading={CalendarDaysIcon} onClick={() => c.openCalendar()}>
            Calendar
          </Button>
        }
      />
      {ordered.length > 0 && (
        <Group className="max-w-3xl">
          {ordered.map(({ pace, today }) => {
            const book = byId.get(pace.bookId);
            if (!book) return null;
            const isDone = today.standing === "done";
            return (
              <Row
                key={pace.bookId}
                onClick={() => c.openReader(pace.bookId)}
                leading={<Cover url={c.coverUrl(book)} title={book.book.title} className="w-10" />}
                title={book.book.title}
                description={`${shareLine(today, pace)}. By ${finishDay(pace.finishBy)}.`}
                aside={isDone ? <CheckIcon aria-label="Done for today" className="size-4 fill-place" /> : undefined}
              />
            );
          })}
        </Group>
      )}
    </section>
  );
}
