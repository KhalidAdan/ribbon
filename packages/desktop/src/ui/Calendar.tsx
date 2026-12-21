import { CalendarDaysIcon, CheckIcon, PlusIcon } from "@heroicons/react/16/solid";
import clsx from "clsx";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { dateOfDay, LOAD_FLOOR_MIN, LOAD_OVER, loadOf, weekdayOf } from "@ribbon/core/pace";
import { askedByDay, calendarSpan, draggedBar, monthsBetween, movedPace, spentByDay, type BarPart, type DayMark, type PaceBar } from "@ribbon/core/pace-calendar";
import { dayOf } from "@ribbon/core/stats";
import type { AppController } from "../app/controller";
import { useAppState, useController, useCovers } from "./store";
import { Button } from "./Button";
import { Cover } from "./Cover";
import { EmptyState } from "./kit";
import { PaceDialog, paceMinutes } from "./Pace";
import { PlanBook } from "./PlanBook";

/**
 * The calendar (docs/STUDY.md, section 2): every pace a bar across the
 * months, from its first day to its last, so a year of slow books can be
 * seen and planned as you'll spend it.
 *
 * - Days gone fill in on each bar (core/pace-calendar.ts, `barOf`): amber
 *   where that day's share was reached, fainter where the place moved on but
 *   fell short; a missed day stays blank.
 * - A bar's end drags to change the day to finish by, and so does its
 *   slider with the arrow keys; a book not begun yet drags whole, or by its
 *   first day. What it would ask comes up as it moves, and the band beneath
 *   shows what every day asks, all paces together, against what you've
 *   spent lately. Let go, it's kept, with Undo in a note.
 * - Weeks, Months and Year zoom about the middle of what's showing.
 *
 * Nothing moves on the way here: the page opens as it is. What moves is
 * what you move, a bar coming or going, and the zoom.
 */

const DAY = 86_400_000;

type Scale = "weeks" | "months" | "year";
const SCALES: readonly { key: Scale; label: string }[] = [
  { key: "weeks", label: "Weeks" },
  { key: "months", label: "Months" },
  { key: "year", label: "Year" },
];
/** Pixels a day; the year is twelve months across whatever room there is. */
const PX_PER_DAY: Record<Exclude<Scale, "year">, number> = { weeks: 28, months: 7 };
const YEAR_DAYS = 366;
/** How long a zoom takes, and how long a slider waits after its last key before what it moved is kept. */
const ZOOM_MS = 220;
const KEYS_SETTLE_MS = 700;
/** How far a press must move before it's a drag, not a click. */
const DRAG_SLOP_PX = 4;
/** How near the edge a drag scrolls the calendar along. */
const EDGE_PX = 56;

/** How near a day is for its year to go without saying. */
const NEAR_DAYS = 300;

/** The scale last chosen, kept while Ribbon is open. */
let lastScale: Scale = "months";

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The formatters dates are said with, made once each: making one costs far more than using it. */
const formats = new Map<string, Intl.DateTimeFormat>();

/** A day as people say it, in a style of the caller's. */
function dayText(day: number, options: Intl.DateTimeFormatOptions): string {
  const key = JSON.stringify(options);
  let format = formats.get(key);
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" })));
  return format.format(new Date(day * DAY));
}

/** "14 Mar", with its year only when it's far enough off, or long enough ago, to be in doubt. */
function shortDay(day: number, today: number): string {
  const near = Math.abs(day - today) < NEAR_DAYS;
  return dayText(day, { day: "numeric", month: "short", ...(near ? {} : { year: "numeric" }) });
}

/** "Mon 1 Feb". */
function weekDay(day: number): string {
  return dayText(day, { weekday: "short", day: "numeric", month: "short" });
}

/** "Saturday 14 March 2027", for a screen reader. */
function longDay(day: number): string {
  return dayText(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** A bar being moved: by the pointer or by keys, which part, and where it would go. */
interface Draft {
  bookId: string;
  part: BarPart;
  start: number;
  last: number;
  via: "pointer" | "keys";
  /** A bar begun, dragged by its middle: it stays, and says how it can change. */
  stays?: boolean;
}

export function CalendarPage() {
  const c = useController();
  const { paces, pacesToday, history, books } = useAppState((s) => ({ paces: s.paces, pacesToday: s.pacesToday, history: s.history, books: s.books }));
  useCovers();
  const now = Date.now();
  const tz = new Date(now).getTimezoneOffset();
  const today = dayOf(now, tz);

  // Every pace that's on as a bar, earliest first: a year reads top left to bottom right.
  const bars = useMemo(
    () => c.paceBars(undefined, Date.now()).sort((a, b) => a.start - b.start || a.last - b.last || a.bookId.localeCompare(b.bookId)),
    // pacesToday changes as a day's share is reached and as the day turns over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [c, paces, pacesToday, history, books],
  );
  const byId = useMemo(() => new Map(books.map((b) => [b.book.id, b])), [books]);
  const span = useMemo(() => calendarSpan(bars, today), [bars, today]);
  const days = span.to - span.from + 1;

  const [scale, setScaleState] = useState<Scale>(lastScale);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const setDraft = (d: Draft | null) => {
    draftRef.current = d;
    setDraftState(d);
  };
  const [pacing, setPacing] = useState<{ book: ScannedBook; startsOn?: string } | null>(null);
  const openPace = useCallback((book: ScannedBook) => setPacing({ book }), []);
  const [planning, setPlanning] = useState(false);

  // The bar being moved, as it would be: its days, and what it would ask from them.
  const shown = useMemo(() => {
    if (!draft) return bars;
    return bars.map((bar) => {
      if (bar.bookId !== draft.bookId) return bar;
      const pace = paces.find((p) => p.bookId === bar.bookId && !p.ended);
      const book = byId.get(bar.bookId);
      if (!pace || !book) return bar;
      return { ...bar, start: draft.start, last: draft.last, today: c.paceTodayOf(movedPace(pace, draft, now), book, now, tz) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, draft, paces, byId, c]);

  // What each day asks ahead, all paces together, and what you spent each day gone.
  const spent = useMemo(() => [...history.sessions, ...history.readings], [history]);
  const asked = useMemo(() => askedByDay(shown, span.from, span.to, today), [shown, span, today]);
  const spentDays = useMemo(() => spentByDay(spent, span.from, today - 1, tz), [spent, span.from, today, tz]);
  const lately = useMemo(() => loadOf(0, spent, now, tz).latelyMinutes, [spent, today]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kept: what a drag or the keys moved, with Undo.
  const keep = (d: Draft) => {
    setDraft(null);
    if (d.stays) return;
    const bar = bars.find((b) => b.bookId === d.bookId);
    const pace = paces.find((p) => p.bookId === d.bookId && !p.ended);
    const book = byId.get(d.bookId);
    if (!bar || !pace || !book || (bar.start === d.start && bar.last === d.last)) return;
    const moved = movedPace(pace, d, Date.now());
    const t = c.paceTodayOf(moved, book);
    void c.setPace(d.bookId, moved.finishBy, moved.days, moved.startsOn);
    const minutes = t.minutesPerDay != null ? `, about ${paceMinutes(t.minutesPerDay)} a day` : "";
    const line = d.start !== bar.start ? `From ${shortDay(d.start, today)} to ${shortDay(d.last, today)}${minutes}.` : `By ${shortDay(d.last, today)}${minutes}.`;
    c.notePaceChanged(book.book.title, line, pace);
  };

  const empty = bars.length === 0;
  const busiest = useMemo(() => {
    let best: { day: number; minutes: number } | null = null;
    asked.forEach((m, i) => {
      if (m > 0 && (!best || m > best.minutes + 1e-9)) best = { day: span.from + i, minutes: m };
    });
    return best as { day: number; minutes: number } | null;
  }, [asked, span.from]);

  return (
    <section aria-labelledby="calendar-title" className="@container flex h-full flex-col">
      <div className="mx-auto flex w-full max-w-7xl shrink-0 flex-wrap items-end justify-between gap-x-6 gap-y-4 px-4 pt-6 pb-4 sm:px-8">
        <Heading bars={bars} today={today} busiest={busiest} lately={lately} />
        {!empty && (
          <div className="flex flex-wrap items-center gap-2">
            <ScaleSwitch
              scale={scale}
              onChange={(s) => {
                lastScale = s;
                setScaleState(s);
              }}
            />
            <Button variant="primary" leading={PlusIcon} onClick={() => setPlanning(true)}>
              Plan a book…
            </Button>
          </div>
        )}
      </div>
      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col px-4 pb-6 sm:px-8">
        {empty ? (
          <div className="pt-10">
            <EmptyState
              icon={CalendarDaysIcon}
              title="Nothing planned yet"
              action={
                <Button variant="primary" leading={PlusIcon} onClick={() => setPlanning(true)}>
                  Plan a book…
                </Button>
              }
            >
              Give a slow book a day to finish by, and see the months ahead as you’ll spend them.
            </EmptyState>
          </div>
        ) : (
          <Timeline
            c={c}
            bars={shown}
            byId={byId}
            span={span}
            days={days}
            today={today}
            scale={scale}
            draft={draft}
            setDraft={setDraft}
            draftRef={draftRef}
            keep={keep}
            asked={asked}
            spentDays={spentDays}
            lately={lately}
            onOpenPace={openPace}
          />
        )}
      </div>
      <PlanBook
        open={planning}
        onClose={() => setPlanning(false)}
        onPick={(book) => {
          setPlanning(false);
          setPacing({ book, startsOn: dateOfDay(today) });
        }}
      />
      {pacing && <PaceDialog book={pacing.book} startsOn={pacing.startsOn} open onClose={() => setPacing(null)} />}
    </section>
  );
}

/** The page's title, as a sentence of how things stand, and one line about what the days ahead ask. */
function Heading({ bars, today, busiest, lately }: { bars: readonly PaceBar[]; today: number; busiest: { day: number; minutes: number } | null; lately: number }) {
  const going = bars.filter((b) => b.today.standing !== "finished");
  const lastDay = going.length ? Math.max(...going.map((b) => b.last)) : null;
  const title =
    going.length === 0
      ? bars.length
        ? "Every book you planned is finished."
        : "Your calendar of slow books."
      : `${going.length === 1 ? "One book" : `${going.length} books`} with a pace, the last finishing by ${shortDay(lastDay!, today)}.`;
  const used = Math.round(lately) > 0 ? `the ${paceMinutes(lately)} a day you’ve spent lately` : "what you’ve spent with your books lately";
  const over = busiest && busiest.minutes > Math.max(LOAD_FLOOR_MIN, lately * LOAD_OVER);
  const line = busiest
    ? over
      ? `The busiest day ahead, ${weekDay(busiest.day)}, asks ${paceMinutes(busiest.minutes)}: well over ${used}.`
      : `No day ahead asks more than ${paceMinutes(busiest.minutes)}${Math.round(lately) > 0 ? `; lately you’ve spent ${paceMinutes(lately)} a day` : ""}.`
    : bars.length
      ? "Nothing ahead asks anything of you."
      : "Plan a book and its days show here, with what each day asks.";
  return (
    <div className="min-w-[min(100%,24rem)] flex-1">
      <h1 id="calendar-title" className="border-l border-line-strong pl-3 text-xl font-semibold text-balance text-ink">
        {title}
      </h1>
      <p className="mt-1 max-w-[70ch] pl-3 text-base/6 text-pretty text-ink-2 tabular-nums sm:text-sm/6">{line}</p>
    </div>
  );
}

/** Weeks, Months, Year: a row of three, the chosen one lifted, the lift sliding to what's chosen. */
function ScaleSwitch({ scale, onChange }: { scale: Scale; onChange: (s: Scale) => void }) {
  const index = SCALES.findIndex((s) => s.key === scale);
  return (
    <div role="radiogroup" aria-label="How much to show" className="relative grid grid-cols-3 rounded-md bg-raised p-0.5 ring-1 ring-line">
      <span
        aria-hidden="true"
        style={{ "--at": index } as CSSProperties}
        className="absolute inset-y-0.5 left-0.5 w-[calc((100%-0.25rem)/3)] translate-x-[calc(var(--at)*100%)] rounded-[4px] bg-surface ring-1 ring-line-strong transition-transform duration-200 ease-out motion-reduce:transition-none dark:bg-line-strong dark:ring-0"
      />
      {SCALES.map((s) => (
        <button
          key={s.key}
          type="button"
          role="radio"
          aria-checked={s.key === scale}
          onClick={() => onChange(s.key)}
          className={clsx(
            "relative min-w-16 rounded-[4px] px-3 py-1 text-base/6 font-medium select-none focus-ring sm:py-0.5 sm:text-sm/6",
            s.key === scale ? "text-ink" : "text-ink-2 hover:text-ink",
          )}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

interface TimelineProps {
  c: AppController;
  /** The bars as drawn, the one being moved where it would go. */
  bars: readonly PaceBar[];
  byId: ReadonlyMap<string, ScannedBook>;
  span: { from: number; to: number };
  days: number;
  today: number;
  scale: Scale;
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  draftRef: { current: Draft | null };
  keep: (d: Draft) => void;
  asked: readonly number[];
  spentDays: readonly number[];
  lately: number;
  onOpenPace: (book: ScannedBook) => void;
}

/**
 * The months across, a row a pace, and the band of what each day asks at
 * the foot: one scrolling area, the titles held at the left, the months at
 * the top and the band at the foot as it scrolls. Every position is a day
 * times `--ppd`, pixels a day, set here and not by React, so a zoom moves
 * it frame by frame without drawing anything again.
 */
function Timeline({ c, bars, byId, span, days, today, scale, draft, setDraft, draftRef, keep, asked, spentDays, lately, onOpenPace }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const corner = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const ppdRef = useRef(PX_PER_DAY.months);
  const zooming = useRef(false);
  const setZooming = (on: boolean) => {
    zooming.current = on;
    if (on) scroller.current?.setAttribute("data-zooming", "");
    else scroller.current?.removeAttribute("data-zooming");
  };
  const [ready, setReady] = useState(false);

  const labelWidth = () => corner.current?.offsetWidth ?? 0;
  const ppdFor = (s: Scale, width = trackWidth) => (s === "year" ? Math.max(1.5, width / YEAR_DAYS) : PX_PER_DAY[s]);
  const setPpd = (ppd: number) => {
    ppdRef.current = ppd;
    canvas.current?.style.setProperty("--ppd", String(ppd));
  };

  // The room for the months, as the window changes.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setTrackWidth(Math.max(0, el.clientWidth - labelWidth()));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Opened, today a fifth of the way across; nothing moves to get there.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || placed.current || trackWidth === 0) return;
    placed.current = true;
    setPpd(ppdFor(scale));
    el.scrollLeft = Math.max(0, (today - span.from) * ppdRef.current - trackWidth * 0.2);
    // From the next frame on, what's added or taken away comes and goes; what was here when the page opened just is.
    requestAnimationFrame(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackWidth]);

  // A year across follows the window's width, without moving.
  useLayoutEffect(() => {
    if (!placed.current || scale !== "year" || zooming.current) return;
    setPpd(ppdFor("year"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackWidth]);

  // Zoom about today, where it is, when it's showing, or else about the middle: a fifth of a second, easing out.
  const shownScale = useRef(scale);
  useEffect(() => {
    if (shownScale.current === scale || !placed.current) return;
    shownScale.current = scale;
    const el = scroller.current;
    if (!el) return;
    const from = ppdRef.current;
    const to = ppdFor(scale);
    const todayAt = (today - span.from + 0.5) * from - el.scrollLeft;
    const anchorX = todayAt >= 0 && todayAt <= trackWidth ? todayAt : trackWidth / 2;
    const anchorDay = (el.scrollLeft + anchorX) / from;
    const place = (ppd: number) => {
      setPpd(ppd);
      el.scrollLeft = anchorDay * ppd - anchorX;
    };
    if (reduceMotion()) return place(to);
    setZooming(true);
    const began = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - began) / ZOOM_MS);
      const eased = 1 - (1 - k) ** 3;
      // Zooming is even in how big things look, so it's eased between the two on a log scale.
      place(Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * eased));
      if (k < 1) frame = requestAnimationFrame(step);
      else setZooming(false);
    };
    frame = requestAnimationFrame(step);
    // A hidden window runs no frames: it lands where it's going anyway.
    const fallback = setTimeout(() => {
      cancelAnimationFrame(frame);
      place(to);
      setZooming(false);
    }, ZOOM_MS + 250);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(fallback);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  // The calendar may grow at its start (it never does by dragging, but a pace from another device may begin earlier): what shows stays put.
  const shownFrom = useRef(span.from);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && shownFrom.current !== span.from) el.scrollLeft += (shownFrom.current - span.from) * ppdRef.current;
    shownFrom.current = span.from;
  }, [span.from]);

  const toToday = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ left: Math.max(0, (today - span.from) * ppdRef.current - trackWidth * 0.2), behavior: reduceMotion() ? "auto" : "smooth" });
  }, [today, span.from, trackWidth]);

  const months = useMemo(() => monthsBetween(span.from, span.to), [span]);
  // The first Monday on or before the calendar's first day, for the weeks' lines.
  const mondayBefore = span.from - (weekdayOf(span.from) - 1);
  const drag = useDrag({ scroller, ppdRef, labelWidth, span, today, draftRef, setDraft, keep, onOpenPace: (id) => byId.get(id) && onOpenPace(byId.get(id)!) });
  const going = bars.filter((b) => b.today.standing !== "finished").length;
  const rows = useFlip(bars.map((b) => b.bookId));
  const items = usePresence(bars);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] bg-surface ring-1 ring-line">
      <div
        ref={scroller}
        role="region"
        aria-label="Calendar of paces"
        data-ready={ready || undefined}
        data-scale={scale}
        className="group/cal relative min-h-0 flex-1 overflow-auto overscroll-contain quiet-scroll [--label-w:4rem] @3xl:[--label-w:15rem]"
      >
        <div
          ref={canvas}
          style={{ "--days": days } as CSSProperties}
          className="relative flex min-h-full w-[calc(var(--label-w)+var(--days)*var(--ppd)*1px)] flex-col [--ppd:7] [--weekend:color-mix(in_srgb,var(--ink)_3%,transparent)]"
        >
          {/* The grid: weekends, weeks, months and today, behind everything, from top to foot. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 left-(--label-w) overflow-clip">
            <div
              style={{ "--monday": mondayBefore - span.from } as CSSProperties}
              className="absolute inset-y-0 right-0 left-[calc(var(--monday)*var(--ppd)*1px)] group-data-[scale=year]/cal:hidden [background-image:repeating-linear-gradient(to_right,var(--line)_0_1px,transparent_1px_calc(7*var(--ppd)*1px))] group-data-[scale=weeks]/cal:[background-image:repeating-linear-gradient(to_right,var(--line)_0_1px,transparent_1px_calc(7*var(--ppd)*1px)),repeating-linear-gradient(to_right,transparent_0_calc(5*var(--ppd)*1px),var(--weekend)_calc(5*var(--ppd)*1px)_calc(7*var(--ppd)*1px))]"
            />
            {months.map((m) => (
              <div key={m} style={{ "--at": m - span.from } as CSSProperties} className="absolute inset-y-0 left-[calc(var(--at)*var(--ppd)*1px)] w-px bg-line-strong" />
            ))}
            <div style={{ "--at": today - span.from } as CSSProperties} className="absolute inset-y-0 left-[calc((var(--at)+0.5)*var(--ppd)*1px)] w-px -translate-x-1/2 bg-ink-2" />
          </div>

          <Months months={months} span={span} today={today} corner={corner} count={going} onToday={toToday} />

          <div aria-hidden="true" className="sticky left-0 z-10 h-2 w-(--label-w) shrink-0 border-r border-line bg-surface" />
          <div ref={rows} className="relative" role="list" aria-label="Paces">
            {items.map(({ bar, leaving }) => {
              const book = byId.get(bar.bookId);
              if (!book) return null;
              return (
                <Row
                  key={bar.bookId}
                  c={c}
                  bar={bar}
                  book={book}
                  today={today}
                  span={span}
                  draft={!leaving && draft?.bookId === bar.bookId ? draft : null}
                  drag={drag}
                  onOpenPace={onOpenPace}
                  leaving={leaving}
                />
              );
            })}
          </div>
          <div aria-hidden="true" className="sticky left-0 z-10 min-h-2 w-(--label-w) flex-1 border-r border-line bg-surface" />
          {draft &&
            (() => {
              const row = items.findIndex((x) => !x.leaving && x.bar.bookId === draft.bookId);
              return row >= 0 ? <Bubble bar={items[row]!.bar} draft={draft} row={row} from={span.from} today={today} /> : null;
            })()}

          <Band asked={asked} spentDays={spentDays} lately={lately} span={span} today={today} bars={bars} byId={byId} />
        </div>
      </div>
    </div>
  );
}

/** The months along the top, the weeks or days under them, and Today. */
const Months = memo(function Months({
  months,
  span,
  today,
  corner,
  count,
  onToday,
}: {
  months: readonly number[];
  span: { from: number; to: number };
  today: number;
  corner: { current: HTMLDivElement | null };
  count: number;
  onToday: () => void;
}) {
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let d = span.from; d <= span.to; d++) out.push(d);
    return out;
  }, [span]);
  // The calendar's first day, then each first of January after it.
  const years = useMemo(() => [span.from, ...months.filter((m) => m > span.from && dateOfDay(m).endsWith("-01-01"))], [months, span.from]);
  return (
    <div className="sticky top-0 z-20 flex h-14 shrink-0 border-b border-line bg-surface">
      <div ref={corner} className="sticky left-0 z-30 flex w-(--label-w) shrink-0 items-end border-r border-line bg-surface px-3 pb-2">
        <p className="truncate text-sm/5 text-ink-3 tabular-nums @max-3xl:sr-only sm:text-[0.8125rem]/5">{count === 1 ? "One book" : `${count} books`}</p>
      </div>
      <div className="relative min-w-0 flex-1 overflow-clip">
        {months.map((m, i) => {
          const next = months[i + 1] ?? span.to + 1;
          const year = i === 0 || dateOfDay(m).endsWith("-01-01") ? { year: "numeric" as const } : {};
          return (
            <p
              key={m}
              style={{ "--at": Math.max(0, m - span.from), "--length": next - Math.max(m, span.from) } as CSSProperties}
              className="absolute top-2 left-[calc(var(--at)*var(--ppd)*1px)] w-[calc(var(--length)*var(--ppd)*1px)] text-sm/5 font-medium whitespace-nowrap text-ink sm:text-[0.8125rem]/5"
            >
              <span className="sticky left-(--label-w) inline-block px-2">
                <span className="group-data-[scale=year]/cal:hidden">{dayText(m, { month: "long", ...year })}</span>
                <span className="not-group-data-[scale=year]/cal:hidden">{dayText(m, { month: "short" })}</span>
              </span>
            </p>
          );
        })}
        {/* At Year, the years under the months, each held at the left while any of it shows. */}
        <div aria-hidden="true" className="absolute inset-x-0 bottom-1.5 h-4 not-group-data-[scale=year]/cal:hidden">
          {years.map((y, i) => (
            <p
              key={y}
              style={{ "--at": y - span.from, "--length": (years[i + 1] ?? span.to + 1) - y } as CSSProperties}
              className="absolute inset-y-0 left-[calc(var(--at)*var(--ppd)*1px)] w-[calc(var(--length)*var(--ppd)*1px)] text-[0.6875rem]/4 whitespace-nowrap text-ink-3 tabular-nums"
            >
              <span className="sticky left-(--label-w) inline-block px-2">{dateOfDay(y).slice(0, 4)}</span>
            </p>
          ))}
        </div>
        {/* Days at Weeks, Mondays at Months, nothing at Year; none while zooming, when they'd crowd or spread, and cost a layout each frame. */}
        <div aria-hidden="true" className="absolute inset-x-0 bottom-1.5 h-4 group-data-zooming/cal:hidden group-data-[scale=year]/cal:hidden">
          {ticks.map((d) => {
            const monday = weekdayOf(d) === 1;
            const nearToday = Math.abs(d - today);
            return (
              <span
                key={d}
                style={{ "--at": d - span.from } as CSSProperties}
                className={clsx(
                  "absolute left-[calc(var(--at)*var(--ppd)*1px)] w-[calc(var(--ppd)*1px)] text-center text-[0.6875rem]/4 text-ink-3 tabular-nums",
                  !monday && "group-data-[scale=months]/cal:hidden",
                  monday && "group-data-[scale=months]/cal:w-auto group-data-[scale=months]/cal:pl-1 group-data-[scale=months]/cal:text-left",
                  nearToday <= 1 && "invisible",
                  nearToday <= 4 && "group-data-[scale=months]/cal:invisible",
                )}
              >
                {new Date(d * DAY).getUTCDate()}
              </span>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onToday}
          style={{ "--at": today - span.from } as CSSProperties}
          className="absolute bottom-1 left-[calc((var(--at)+0.5)*var(--ppd)*1px)] z-10 -translate-x-1/2 rounded-[4px] bg-surface px-1.5 text-xs/5 font-medium text-ink ring-1 ring-line-strong select-none focus-ring hover:bg-raised"
          title="Scroll back to today"
        >
          Today
        </button>
      </div>
    </div>
  );
});

/** Runs of the same mark in a row, as stretches of days, for drawing a few blocks rather than a block a day. */
function runsOf(bar: PaceBar): { mark: DayMark; from: number; length: number }[] {
  const out: { mark: DayMark; from: number; length: number }[] = [];
  bar.marks.forEach((mark, i) => {
    const day = bar.start + i;
    const last = out[out.length - 1];
    if (last && last.mark === mark && last.from + last.length === day) last.length++;
    else out.push({ mark, from: day, length: 1 });
  });
  return out;
}

/** What a bar says on itself: its minutes a day, or how it stands. */
function barWords(bar: PaceBar): string {
  const t = bar.today;
  if (t.standing === "finished") return "Finished";
  if (t.standing === "late") return "Past its day";
  return t.minutesPerDay != null ? `${paceMinutes(t.minutesPerDay)} a day` : "Minutes not known yet";
}

/** The line under a title on the left: its days, and how it stands. */
function rowWords(bar: PaceBar, today: number): string {
  const t = bar.today;
  switch (t.standing) {
    case "finished":
      return `Finished ${shortDay(bar.finishedOn ?? bar.last, today)}`;
    case "late":
      return `Was due ${shortDay(bar.last, today)}`;
    case "planned":
      return `${shortDay(bar.start, today)} – ${shortDay(bar.last, today)}`;
    case "done":
      return `By ${shortDay(bar.last, today)} · done today`;
    default:
      return `By ${shortDay(bar.last, today)}`;
  }
}

const Row = memo(function Row({
  c,
  bar,
  book,
  today,
  span,
  draft,
  drag,
  onOpenPace,
  leaving = false,
}: {
  c: AppController;
  bar: PaceBar;
  book: ScannedBook;
  today: number;
  span: { from: number; to: number };
  draft: Draft | null;
  drag: Drag;
  onOpenPace: (book: ScannedBook) => void;
  leaving?: boolean;
}) {
  const finished = bar.today.standing === "finished";
  const late = bar.today.standing === "late";
  const end = finished && bar.finishedOn != null ? Math.min(bar.finishedOn, bar.last) : bar.last;
  const runs = useMemo(() => runsOf(bar), [bar]);
  const moving = draft !== null;
  const title = book.book.title;
  const words = barWords(bar);
  const sliderText = (day: number) => `${longDay(day)}${bar.today.minutesPerDay != null && !finished ? `, about ${paceMinutes(bar.today.minutesPerDay)} a day` : ""}`;
  return (
    <div
      role="listitem"
      data-key={bar.bookId}
      data-leaving={leaving || undefined}
      aria-hidden={leaving || undefined}
      className={clsx(
        "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-[opacity]",
        leaving
          ? "pointer-events-none grid-rows-[0fr] opacity-0 starting:grid-rows-[1fr] starting:opacity-100"
          : "grid-rows-[1fr] group-data-ready/cal:starting:grid-rows-[0fr] group-data-ready/cal:starting:opacity-0",
      )}
    >
      <div className="flex min-h-0 overflow-clip">
        <div className="sticky left-0 z-10 flex w-(--label-w) shrink-0 items-center border-r border-line bg-surface">
          <button
            type="button"
            onClick={() => c.openReader(bar.bookId)}
            aria-label={`${title}: ${rowWords(bar, today)}`}
            className="flex h-14 w-full min-w-0 items-center gap-3 px-3 text-left focus-ring hover:bg-raised"
          >
            <Cover url={c.coverUrl(book)} title={title} className="w-9 @3xl:w-8" />
            <span className="min-w-0 flex-1 @max-3xl:hidden">
              <span className="block truncate text-sm/5 font-medium text-ink">{title}</span>
              <span className={clsx("block truncate text-[0.8125rem]/5 tabular-nums", bar.today.standing === "done" ? "text-place" : "text-ink-2")}>{rowWords(bar, today)}</span>
            </span>
          </button>
        </div>
        <div className="relative h-14 min-w-0 flex-1">
          <div
            data-moving={moving || undefined}
            style={{ "--start": bar.start - span.from, "--length": end - bar.start + 1 } as CSSProperties}
            className={clsx(
              "group/bar @container/bar absolute top-3.5 bottom-3.5 left-[calc(var(--start)*var(--ppd)*1px)] w-[max(calc(var(--length)*var(--ppd)*1px),--spacing(2))]",
              "origin-left transition-[left,width,scale,opacity] duration-200 ease-out group-data-zooming/cal:transition-none data-moving:z-10 data-moving:duration-75 motion-reduce:transition-none",
              "group-data-ready/cal:starting:scale-x-0 group-data-ready/cal:starting:opacity-0",
            )}
          >
            <button
              type="button"
              aria-label={`${title}: ${bar.today.standing === "planned" ? "from" : "began"} ${longDay(bar.start)}, ${finished ? `finished ${longDay(end)}. Open the book` : `finishing by ${longDay(bar.last)}. ${words}. Change the pace…`}`}
              onPointerDown={(e) => {
                if (!finished) drag.down(e, bar, "whole");
              }}
              onClick={(e) => {
                if (finished) c.openReader(bar.bookId);
                // The pointer's presses are the drag's to judge: only the keyboard's Enter and Space come here.
                else if (e.detail === 0) onOpenPace(book);
              }}
              className={clsx(
                "relative flex size-full items-center overflow-clip rounded-md text-left select-none focus-ring",
                late ? "bg-transparent outline-1 -outline-offset-1 outline-ink-3 outline-dashed" : "bg-raised ring-1 ring-line-strong",
                !late && "hover:ring-ink-3",
                moving && "ring-ink-2",
                bar.begun || finished ? "cursor-pointer" : "cursor-grab active:cursor-grabbing",
                "touch-none",
              )}
            >
              {runs.map((r) =>
                r.mark === "missed" ? null : (
                  <span
                    key={r.from}
                    aria-hidden="true"
                    style={{ "--from": r.from - bar.start, "--length": r.length } as CSSProperties}
                    className={clsx(
                      "absolute inset-y-0 left-[calc(var(--from)*var(--ppd)*1px)] w-[calc(var(--length)*var(--ppd)*1px)]",
                      r.mark === "done"
                        ? "bg-place/20 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-place"
                        : r.mark === "some"
                          ? "bg-place/10"
                          : "group-data-[scale=year]/cal:hidden [background-image:repeating-linear-gradient(135deg,var(--line-strong)_0_1px,transparent_1px_5px)]",
                    )}
                  />
                ),
              )}
              <span className="sticky left-[calc(var(--label-w)+--spacing(2))] flex min-w-0 items-center gap-1 truncate px-2 text-xs/5 font-medium text-ink-2 tabular-nums @max-[7.5rem]/bar:hidden">
                {finished && <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 fill-place" />}
                {words}
              </span>
            </button>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-full flex items-center gap-1 pl-2 text-xs/5 font-medium whitespace-nowrap text-ink-3 tabular-nums @min-[7.5rem]/bar:hidden"
            >
              {finished && <CheckIcon className="size-3.5 shrink-0 fill-place" />}
              {words}
            </span>
            {!finished && !bar.begun && <Handle side="start" bar={bar} drag={drag} label={`${title}: first day`} valueText={sliderText(bar.start)} min={today} max={bar.last} />}
            {!finished && <Handle side="end" bar={bar} drag={drag} label={`${title}: finish by`} valueText={sliderText(bar.last)} min={Math.max(today, bar.start)} max={span.to} />}
          </div>
        </div>
      </div>
    </div>
  );
});

/** One end of a bar: a grip to drag, and a slider for the keys. */
function Handle({ side, bar, drag, label, valueText, min, max }: { side: "start" | "end"; bar: PaceBar; drag: Drag; label: string; valueText: string; min: number; max: number }) {
  const part: BarPart = side;
  const value = side === "start" ? bar.start : bar.last;
  return (
    <span
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-valuemin={Math.min(min, value)}
      aria-valuemax={Math.max(max, value)}
      aria-orientation="horizontal"
      onPointerDown={(e) => drag.down(e, bar, part)}
      onKeyDown={(e) => drag.key(e, bar, part)}
      onBlur={() => drag.settle(bar.bookId)}
      className={clsx(
        "group/handle absolute inset-y-[-4px] z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center rounded-sm outline-none select-none focus-visible:outline-2 focus-visible:outline-place",
        side === "start" ? "-left-1.5" : "-right-1.5",
      )}
    >
      <span
        aria-hidden="true"
        className={clsx(
          "h-3.5 w-1 rounded-full bg-ink-2 transition-opacity duration-150",
          "opacity-0 group-hover/bar:opacity-100 group-focus-visible/handle:opacity-100 group-data-moving/bar:opacity-100 pointer-coarse:opacity-60",
        )}
      />
    </span>
  );
}

/**
 * While a bar moves: where it would go, and what it would ask, just above
 * it. Drawn over the rows rather than in its own, which hold to their
 * height, so it's never cut off: placed by the row it's in and the days
 * it covers, the words over the end being moved, or held in sight at the
 * left while the bar moves whole.
 */
function Bubble({ bar, draft, row, from, today }: { bar: PaceBar; draft: Draft; row: number; from: number; today: number }) {
  const m = bar.today.minutesPerDay;
  const minutes = m != null ? ` · ${paceMinutes(m)} a day` : "";
  const words = draft.stays
    ? `Begun ${shortDay(bar.start, today)}: drag its end to change it`
    : draft.part === "end"
      ? `Finish by ${weekDay(draft.last)}${minutes}`
      : draft.part === "start"
        ? `Begin ${weekDay(draft.start)}${minutes}`
        : `${shortDay(draft.start, today)} – ${shortDay(draft.last, today)}${minutes}`;
  return (
    <div
      aria-hidden="true"
      style={{ "--row": row, "--at": draft.start - from, "--length": draft.last - draft.start + 1 } as CSSProperties}
      className={clsx(
        "pointer-events-none absolute z-30 flex -translate-y-full",
        // Its foot just above the bar: below the months (h-14) and the spacer (h-2), rows of h-14, the bar 3.5 into its row, less 1.5 of air.
        "top-[calc(--spacing(18)+var(--row)*--spacing(14))]",
        "left-[calc(var(--label-w)+var(--at)*var(--ppd)*1px)] w-[calc(var(--length)*var(--ppd)*1px)]",
        draft.part === "end" && "justify-end",
      )}
    >
      <p
        className={clsx(
          "rounded-md bg-primary px-2 py-1 text-xs/5 font-medium whitespace-nowrap text-on-primary tabular-nums shadow-sm dark:shadow-none",
          draft.part === "end" ? "translate-x-1/2" : draft.part === "start" ? "-translate-x-1/2" : "sticky left-[calc(var(--label-w)+--spacing(2))]",
        )}
      >
        {words}
      </p>
    </div>
  );
}

/**
 * What each day asks of you, all paces together, from today on, against
 * a dashed line for what you've spent lately; before today, what you did
 * spend. Where a day asks well over what you're used to, it's darker, so a
 * month that asks too much shows as a peak before you're in it.
 */
const Band = memo(function Band({
  asked,
  spentDays,
  lately,
  span,
  today,
  bars,
  byId,
}: {
  asked: readonly number[];
  spentDays: readonly number[];
  lately: number;
  span: { from: number; to: number };
  today: number;
  bars: readonly PaceBar[];
  byId: ReadonlyMap<string, ScannedBook>;
}) {
  const H = 64;
  const days = span.to - span.from + 1;
  const over = Math.max(LOAD_FLOOR_MIN, lately * LOAD_OVER);
  const top = Math.max(60, lately * 1.2, over * 1.1, ...asked, ...spentDays) * 1.08;
  const y = (minutes: number) => H - (minutes / top) * H;
  const t0 = today - span.from;
  const paths = useMemo(() => {
    // What's asked: a stepped outline from today on.
    let area = `M ${t0} ${H}`;
    let line = "";
    for (let i = t0; i < days; i++) {
      const v = asked[i] ?? 0;
      area += ` L ${i} ${y(v)} L ${i + 1} ${y(v)}`;
      line += `${line ? " L" : "M"} ${i} ${y(v)} L ${i + 1} ${y(v)}`;
    }
    area += ` L ${days} ${H} Z`;
    // What was spent: a column a day.
    let spent = "";
    spentDays.forEach((v, i) => {
      if (v > 0.5) spent += `M ${i + 0.15} ${H} V ${y(v)} H ${i + 0.85} V ${H} Z `;
    });
    return { area, line, spent };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, spentDays, top, t0, days]);
  const [hover, setHover] = useState<number | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const onMove = (e: ReactPointerEvent) => {
    const el = track.current;
    if (!el) return;
    const ppd = el.offsetWidth / days;
    const d = Math.floor((e.clientX - el.getBoundingClientRect().left) / ppd);
    setHover(d >= 0 && d < days ? span.from + d : null);
  };
  const hoverIndex = hover === null ? null : hover - span.from;
  const latelyY = y(lately);

  return (
    <div className="sticky bottom-0 z-20 flex h-24 shrink-0 border-t border-line bg-surface">
      <div className="sticky left-0 z-30 flex w-(--label-w) shrink-0 flex-col justify-center gap-1 border-r border-line bg-surface px-3">
        <p className="truncate text-sm/5 font-medium text-ink @max-3xl:sr-only sm:text-[0.8125rem]/5">Each day</p>
        <p className="flex items-center gap-1.5 truncate text-xs/4 text-ink-3 tabular-nums @max-3xl:hidden">
          <span aria-hidden="true" className="w-3 shrink-0 border-t border-dashed border-ink-3" />
          Lately, {Math.round(lately) > 0 ? paceMinutes(lately) : "none"}
        </p>
      </div>
      <div ref={track} className="relative min-w-0 flex-1" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${days} ${H}`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-x-0 top-4 h-16 w-full overflow-visible">
          <defs>
            <clipPath id="band-over">
              <rect x="0" y="0" width={days} height={Math.max(0, y(over))} />
            </clipPath>
          </defs>
          <path d={paths.spent} className="fill-ink-3/35" />
          <path d={paths.area} className="fill-ink-2/15" />
          <path d={paths.area} clipPath="url(#band-over)" className="fill-ink-2/40" />
          <path d={paths.line} vectorEffect="non-scaling-stroke" className="fill-none stroke-ink-2" strokeWidth={1} />
          {lately > 0 && <line x1={0} x2={days} y1={latelyY} y2={latelyY} vectorEffect="non-scaling-stroke" strokeDasharray="3 3" className="stroke-ink-3" strokeWidth={1} />}
          {hoverIndex !== null && <rect x={hoverIndex} y={0} width={1} height={H} className="fill-ink/10" />}
        </svg>
        {hover !== null && <BandTip day={hover} index={hoverIndex!} days={days} asked={asked[hoverIndex!] ?? 0} spent={spentDays[hoverIndex!] ?? 0} today={today} bars={bars} byId={byId} />}
      </div>
    </div>
  );
});

/** A day of the band, said: what it asks and of which books, or what was spent. */
function BandTip({
  day,
  index,
  days,
  asked,
  spent,
  today,
  bars,
  byId,
}: {
  day: number;
  index: number;
  days: number;
  asked: number;
  spent: number;
  today: number;
  bars: readonly PaceBar[];
  byId: ReadonlyMap<string, ScannedBook>;
}) {
  const when = dayText(day, { weekday: "short", day: "numeric", month: "short", ...(Math.abs(day - today) < NEAR_DAYS ? {} : { year: "numeric" }) });
  const parts =
    day >= today
      ? bars
          .filter(
            (b) =>
              b.today.minutesPerDay != null && b.today.standing !== "finished" && b.today.standing !== "late" && day >= Math.max(b.start, today) && day <= b.last && b.days.includes(weekdayOf(day)),
          )
          .map((b) => ({ title: byId.get(b.bookId)?.book.title ?? "", minutes: b.today.minutesPerDay! }))
      : [];
  const right = index > days - 40;
  return (
    <div
      role="tooltip"
      style={{ "--at": index } as CSSProperties}
      className={clsx(
        "pointer-events-none absolute bottom-[calc(100%+--spacing(2))] z-30 w-60 rounded-md bg-surface p-2.5 shadow-lg ring-1 ring-line dark:shadow-none dark:ring-line-strong",
        right ? "right-[calc((var(--days)-var(--at)-1)*var(--ppd)*1px)]" : "left-[calc(var(--at)*var(--ppd)*1px)]",
      )}
    >
      <p className="text-[0.8125rem]/5 font-medium text-ink">{when}</p>
      {day < today ? (
        <p className="text-[0.8125rem]/5 text-ink-2 tabular-nums">{spent >= 1 ? `You spent ${paceMinutes(spent)} with your books.` : "Nothing with your books."}</p>
      ) : parts.length === 0 ? (
        <p className="text-[0.8125rem]/5 text-ink-2">Nothing asked.</p>
      ) : (
        <>
          <p className="text-[0.8125rem]/5 text-ink-2 tabular-nums">Asks {paceMinutes(asked)}.</p>
          <ul role="list" className="mt-1.5 flex flex-col gap-0.5 border-t border-line pt-1.5">
            {parts.map((p) => (
              <li key={p.title} className="flex justify-between gap-3 text-xs/5 text-ink-2 tabular-nums">
                <span className="truncate">{p.title}</span>
                <span className="shrink-0">{paceMinutes(p.minutes)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

interface Drag {
  down: (e: ReactPointerEvent<HTMLElement>, bar: PaceBar, part: BarPart) => void;
  key: (e: ReactKeyboardEvent<HTMLElement>, bar: PaceBar, part: BarPart) => void;
  settle: (bookId: string) => void;
}

/**
 * Dragging and the keys. A press that moves less than a few pixels is a
 * click, which opens the pace. A drag moves the part it took hold of a day
 * at a time, scrolls the calendar along near its edges, and is kept when
 * let go; Escape, or losing the pointer, puts it back. The keys move a
 * slider a day at a time (a week with Shift, or Page Up and Page Down),
 * and what they moved is kept a moment after the last, or as the focus
 * leaves it.
 */
function useDrag(props: {
  scroller: { current: HTMLDivElement | null };
  ppdRef: { current: number };
  labelWidth: () => number;
  span: { from: number; to: number };
  today: number;
  draftRef: { current: Draft | null };
  setDraft: (d: Draft | null) => void;
  keep: (d: Draft) => void;
  onOpenPace: (bookId: string) => void;
}): Drag {
  // What changes from one drawing to the next, read as it is when it's needed; the handlers themselves are made once.
  const live = useRef(props);
  live.current = props;
  const drag = useMemo(() => {
    let held: { bar: PaceBar; part: BarPart; pointerId: number; x0: number; scroll0: number; x: number; moved: boolean; frame: number } | null = null;
    let keysTimer: ReturnType<typeof setTimeout> | null = null;

    const go = (bar: PaceBar, part: BarPart, by: number, via: Draft["via"]): void => {
      const { span, today, draftRef, setDraft } = live.current;
      const next = draggedBar(bar, part, by, today, bar.days);
      const last = Math.min(next.last, span.to);
      const stays = part === "whole" && bar.begun;
      const was = draftRef.current;
      if (was && was.bookId === bar.bookId && was.start === next.start && was.last === last && was.part === part && !!was.stays === stays) return;
      setDraft({ bookId: bar.bookId, part, start: next.start, last, via, ...(stays ? { stays } : {}) });
    };

    const follow = () => {
      const el = live.current.scroller.current;
      if (!held || !el) return;
      const dx = held.x - held.x0 + (el.scrollLeft - held.scroll0);
      if (!held.moved && Math.abs(dx) < DRAG_SLOP_PX) return;
      held.moved = true;
      go(held.bar, held.part, Math.round(dx / live.current.ppdRef.current), "pointer");
    };

    // Near an edge, the calendar scrolls along under the pointer, faster the nearer it is.
    const edgeScroll = () => {
      const el = live.current.scroller.current;
      if (!held || !el) return;
      const r = el.getBoundingClientRect();
      const left = r.left + live.current.labelWidth();
      let v = 0;
      if (held.moved && held.x < left + EDGE_PX) v = -Math.ceil((left + EDGE_PX - held.x) / 4);
      else if (held.moved && held.x > r.right - EDGE_PX) v = Math.ceil((held.x - (r.right - EDGE_PX)) / 4);
      if (v) {
        el.scrollLeft += v;
        follow();
      }
      held.frame = requestAnimationFrame(edgeScroll);
    };

    const end = (keepIt: boolean) => {
      const h = held;
      if (!h) return;
      held = null;
      cancelAnimationFrame(h.frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onEscape, true);
      const { draftRef, setDraft, keep, onOpenPace } = live.current;
      const d = draftRef.current;
      if (!h.moved) {
        setDraft(null);
        if (keepIt && h.part === "whole") onOpenPace(h.bar.bookId);
        return;
      }
      if (keepIt && d) keep(d);
      else setDraft(null);
    };
    const onMove = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.pointerId) return;
      held.x = e.clientX;
      follow();
    };
    const onUp = (e: PointerEvent) => {
      if (held && e.pointerId === held.pointerId) end(true);
    };
    const onCancel = (e: PointerEvent) => {
      if (held && e.pointerId === held.pointerId) end(false);
    };
    // The window losing the focus mid-drag (another app came forward) puts the bar back.
    const onBlur = () => end(false);
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !held) return;
      e.preventDefault();
      e.stopPropagation();
      end(false);
    };

    const handlers: Drag & { dispose: () => void } = {
      down: (e, bar, part) => {
        if (e.button !== 0 || held || bar.today.standing === "finished") return;
        e.stopPropagation();
        // No text selected, and the focus stays where it is.
        e.preventDefault();
        const el = live.current.scroller.current;
        held = { bar, part, pointerId: e.pointerId, x0: e.clientX, scroll0: el?.scrollLeft ?? 0, x: e.clientX, moved: false, frame: 0 };
        held.frame = requestAnimationFrame(edgeScroll);
        // On the window, so a drag that leaves the bar, or the window, still ends.
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);
        window.addEventListener("blur", onBlur);
        window.addEventListener("keydown", onEscape, true);
      },
      key: (e, bar, part) => {
        const { draftRef, setDraft, keep, scroller, ppdRef, labelWidth, span } = live.current;
        const step = e.shiftKey ? 7 : 1;
        const by = e.key === "ArrowRight" || e.key === "ArrowUp" ? step : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step : e.key === "PageUp" ? 7 : e.key === "PageDown" ? -7 : 0;
        const d = draftRef.current;
        if ((e.key === "Escape" || e.key === "Enter") && d?.bookId === bar.bookId) {
          e.preventDefault();
          e.stopPropagation();
          if (keysTimer) clearTimeout(keysTimer);
          if (e.key === "Enter") keep(d);
          else setDraft(null);
          return;
        }
        if (!by) return;
        e.preventDefault();
        // On a slider the arrows are the slider's, not the player's.
        e.stopPropagation();
        const from = d?.bookId === bar.bookId && d.part === part ? { ...bar, start: d.start, last: d.last } : bar;
        go(from, part, by, "keys");
        if (keysTimer) clearTimeout(keysTimer);
        keysTimer = setTimeout(() => {
          const now = live.current.draftRef.current;
          if (now?.via === "keys") live.current.keep(now);
        }, KEYS_SETTLE_MS);
        // The end being moved stays in sight.
        const el = scroller.current;
        const moved = draftRef.current;
        if (el && moved) {
          const x = ((part === "start" ? moved.start : moved.last) - span.from) * ppdRef.current;
          const width = el.clientWidth - labelWidth();
          if (x < el.scrollLeft + 24) el.scrollLeft = x - 24;
          else if (x > el.scrollLeft + width - 48) el.scrollLeft = x - width + 48;
        }
      },
      settle: (bookId) => {
        const d = live.current.draftRef.current;
        if (d?.via !== "keys" || d.bookId !== bookId) return;
        if (keysTimer) clearTimeout(keysTimer);
        live.current.keep(d);
      },
      dispose: () => {
        if (keysTimer) clearTimeout(keysTimer);
        end(false);
      },
    };
    return handlers;
  }, []);
  // Gone mid-drag (the page left), nothing is kept and nothing listens.
  useEffect(() => () => drag.dispose(), [drag]);
  return drag;
}

/**
 * Rows that move as the order changes (a bar dragged to begin later, a
 * book planned before the others) slide from where they were: measured
 * before and after, and moved back by the difference, then let go.
 */
function useFlip(keys: readonly string[]) {
  const ref = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  const order = keys.join("|");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = new Map<string, number>();
    for (const row of el.querySelectorAll<HTMLElement>(":scope > [data-key]:not([data-leaving])")) next.set(row.dataset.key!, row.offsetTop);
    if (!reduceMotion()) {
      for (const row of el.querySelectorAll<HTMLElement>(":scope > [data-key]:not([data-leaving])")) {
        const was = tops.current.get(row.dataset.key!);
        const now = next.get(row.dataset.key!);
        if (was === undefined || now === undefined || was === now) continue;
        row.animate([{ transform: `translateY(${was - now}px)` }, { transform: "translateY(0)" }], { duration: 200, easing: "cubic-bezier(0.215, 0.61, 0.355, 1)" });
      }
    }
    tops.current = next;
  }, [order]);
  return ref;
}

/**
 * The rows to draw: every bar, and a bar just taken away kept a moment
 * where it was, to fold away rather than vanish.
 */
function usePresence(bars: readonly PaceBar[]): { bar: PaceBar; leaving: boolean }[] {
  const [gone, setGone] = useState<{ bar: PaceBar; index: number }[]>([]);
  const was = useRef<readonly PaceBar[]>(bars);
  // Before the frame is drawn, so the row never blinks out first.
  useLayoutEffect(() => {
    const ids = new Set(bars.map((b) => b.bookId));
    const left = was.current.flatMap((bar, index) => (ids.has(bar.bookId) ? [] : [{ bar, index }]));
    was.current = bars;
    setGone((g) => {
      const still = g.filter((x) => !ids.has(x.bar.bookId));
      return left.length || still.length !== g.length ? [...still, ...left] : g;
    });
  }, [bars]);
  useEffect(() => {
    if (!gone.length) return;
    const timer = setTimeout(() => setGone([]), reduceMotion() ? 0 : 220);
    return () => clearTimeout(timer);
  }, [gone]);
  const items = bars.map((bar) => ({ bar, leaving: false }));
  for (const g of [...gone].sort((a, b) => a.index - b.index)) items.splice(Math.min(g.index, items.length), 0, { bar: g.bar, leaving: true });
  return items;
}
