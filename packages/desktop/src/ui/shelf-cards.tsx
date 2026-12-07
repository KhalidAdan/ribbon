import { BookOpenIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, PlayIcon } from "@heroicons/react/16/solid";
import { clsx } from "clsx";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { formatLeft } from "@ribbon/core/speed";
import { onlyRead } from "@ribbon/core/kind";
import type { SeriesGroup, SeriesRecord } from "@ribbon/core/series";
import { howFar, lengthOf, progressOf, useShelfProgress, type Progress } from "./progress";
import { shallowEqual, useController, useCovers } from "./store";
import { IconButton, pressed, pressedCardWithButtons } from "./Button";
import { Cover } from "./Cover";
import { Menu, SectionHeader, SegmentedProgress } from "./kit";
import { seriesStanding } from "./SeriesPage";

/**
 * The covers every place is made of (docs/NAVIGATION.md): a book as its
 * cover with its name under it, a series as the next book's cover on a
 * stack of the others, laid out in a grid (Books, Series) or a row that
 * scrolls sideways (Home). Your place in a book is a hairline along the
 * foot of its cover, in amber, and nothing else marks it.
 */

/** What a book's card says under its author: how far, or how long. */
export function standing(book: ScannedBook, p: Progress): string {
  if (p.finished) return "Finished";
  if (p.started) return howFar(book, p);
  if (book.remote) return `On the server · ${lengthOf(book)}`;
  return book.parts.length > 0 ? `${book.parts.length} stories · ${formatLeft(book.book.durationMs)}` : lengthOf(book);
}

/** Covers in a grid, as many to a row as fit. */
export function CoverGrid({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <ul role="list" className={clsx("grid gap-x-5 gap-y-8", wide ? "grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]")}>{children}</ul>;
}

/**
 * A section of Home: its title and one line under it, and its covers in one row that scrolls sideways, with arrows
 * to page along it where there's more than shows, and a way to see them all.
 */
export function CoverRow({ id, title, description, seeAll, children }: { id: string; title: string; description?: string; seeAll?: { label: string; onClick: () => void } | undefined; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  // Redrawn only when an end is reached or left, not at every pixel scrolled.
  const measure = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const start = el.scrollLeft <= 1;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    setEnds((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    measure();
    // The row's own size, and its covers' as they come and go.
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    const cards = new MutationObserver(measure);
    cards.observe(el, { childList: true });
    return () => {
      seen.disconnect();
      cards.disconnect();
    };
  }, [measure]);
  // A page at a time, less a cover's width, so the cover cut at the edge is whole on the next page.
  const page = (by: 1 | -1) => list.current?.scrollBy({ left: by * Math.max(160, list.current.clientWidth - 160), behavior: "smooth" });
  const pages = !(ends.start && ends.end);
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <SectionHeader
        id={id}
        title={title}
        description={description}
        actions={
          (seeAll || pages) && (
            <>
              {seeAll && (
                <button type="button" onClick={seeAll.onClick} className="rounded-md px-2 py-1 text-base/6 text-ink-2 focus-ring hover:bg-raised hover:text-ink sm:text-[0.8125rem]/[1.125rem]">
                  {seeAll.label}
                </button>
              )}
              {pages && (
                <span className="flex items-center gap-0.5 max-sm:hidden">
                  <IconButton size="sm" label="Back along the row" icon={ChevronLeftIcon} disabled={ends.start} onClick={() => page(-1)} />
                  <IconButton size="sm" label="On along the row" icon={ChevronRightIcon} disabled={ends.end} onClick={() => page(1)} />
                </span>
              )}
            </>
          )
        }
      />
      <ul ref={list} role="list" onScroll={measure} className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-5 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-8 sm:scroll-px-8 sm:px-8 [&::-webkit-scrollbar]:hidden">
        {children}
      </ul>
    </section>
  );
}

/** A book: the cover, the title, the author, and how far along. Redrawn only when one of those changes. */
export const BookCover = memo(BookCoverView, (a, b) => a.book === b.book && a.coverUrl === b.coverUrl && a.inRow === b.inRow && a.note === b.note && a.playing === b.playing && shallowEqual(a.progress, b.progress));

/**
 * One book as its cover. The whole card opens the book's page; play, or read for a book that is only read, sits on
 * the cover's corner, showing on hover and focus, or always while the book is playing. `note` says something in place
 * of the author ("Book 3 of Barsoom").
 */
function BookCoverView({ book, coverUrl, progress, inRow = false, note, playing = false }: { book: ScannedBook; coverUrl: string | null; progress: Progress; inRow?: boolean; note?: string; playing?: boolean }) {
  const c = useController();
  const toRead = onlyRead(book.book);
  const live = progress.started && !progress.finished;
  return (
    <li className={clsx("group relative flex flex-col", inRow && "w-36 shrink-0 snap-start sm:w-40", pressedCardWithButtons)}>
      <button type="button" data-card onClick={() => c.openReader(book.book.id)} className="absolute inset-0 z-10 rounded-md focus-ring" aria-label={`${book.book.title}: open its page`} />
      <span className="relative">
        <Cover url={coverUrl} title={book.book.title} className="w-full group-has-[[data-card]:hover]:opacity-85" />
        {live && (
          <span className="absolute inset-x-0 bottom-0 h-1 bg-black/45" aria-hidden="true">
            <span className="block h-full w-(--done) bg-place" style={{ "--done": `${Math.max(2, progress.fraction * 100)}%` } as React.CSSProperties} />
          </span>
        )}
        {progress.finished && (
          <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-canvas/80 ring-1 ring-line backdrop-blur-sm" title="Finished">
            <CheckIcon className="size-3.5 fill-ink" aria-hidden="true" />
          </span>
        )}
        <button
          type="button"
          onClick={() => (playing ? c.pause() : void c.playBook(book))}
          aria-label={toRead ? `Read ${book.book.title}` : playing ? `Pause ${book.book.title}` : `${live ? "Continue" : "Play"} ${book.book.title}`}
          className={clsx(
            "absolute right-2 bottom-3 z-20 flex size-9 items-center justify-center rounded-full bg-primary text-on-primary shadow-lg shadow-black/30 focus-ring pointer-coarse:hidden",
            playing ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
            pressed,
          )}
        >
          {toRead ? <BookOpenIcon className="size-4 fill-current" aria-hidden="true" /> : playing ? <PauseGlyph /> : <PlayIcon className="size-4 translate-x-px fill-current" aria-hidden="true" />}
        </button>
      </span>
      <p className="mt-2.5 truncate text-base/6 font-medium text-ink sm:text-sm/5">{book.book.title}</p>
      <p className="truncate text-sm/5 text-ink-2 sm:text-[0.8125rem]/5">{note ?? (book.book.author || "Unknown author")}</p>
      <p className="truncate text-sm/5 text-ink-3 tabular-nums sm:text-[0.8125rem]/5">{standing(book, progress)}</p>
    </li>
  );
}

export function PauseGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="size-4 fill-current" aria-hidden="true">
      <rect x="4" y="3" width="3" height="10" rx="1" />
      <rect x="9" y="3" width="3" height="10" rx="1" />
    </svg>
  );
}

/**
 * What a series' card says after its count: what is finished and how long is left to hear.
 * A series that is only read (comics, EPUBs alone) has no hours to count, and says only what is finished.
 */
export function seriesLeft(s: { allDone: boolean; finished: number; leftMs: number }): string {
  if (s.allDone) return " · all finished";
  const hours = s.leftMs > 0 ? formatLeft(s.leftMs).replace(/ \d+m$/, "") : "";
  if (s.finished > 0) return ` · ${s.finished} finished${hours ? ` · ${hours} to go` : ""}`;
  return hours ? ` · ${hours}` : "";
}

/**
 * A series as a cover: the next book's, on a stack of the others, with its name, how many books and how far, a
 * mark per book, and what's next. It opens the series' page; play carries on with the next book.
 */
export function SeriesCover({ group, record, byId, inRow = false }: { group: SeriesGroup; record: SeriesRecord | undefined; byId: ReadonlyMap<string, ScannedBook>; inRow?: boolean }) {
  const shelf = useShelfProgress();
  useCovers();
  const c = useController();
  const s = seriesStanding(group, record, byId, (b) => progressOf(b, shelf, (id) => c.readingProgress(id)));
  if (!s.next) return null;
  const { book: next, progress: nextProgress } = s.next;
  const title = group.titles?.[next.book.id] ?? next.book.title;
  const toRead = onlyRead(next.book);
  const count = s.books.length;
  return (
    <li className={clsx("group relative flex flex-col", inRow && "w-44 shrink-0 snap-start sm:w-48", pressedCardWithButtons)}>
      <button type="button" data-card onClick={() => c.openSeries(group.key)} className="absolute inset-0 z-10 rounded-md focus-ring" aria-label={`${group.name}: open the series`} />
      {/* The next book's cover, with the edges of the books behind it standing up out of the stack. */}
      <span className="relative pt-3">
        {count > 2 && <span className="absolute inset-x-[12%] top-0 aspect-square rounded-[4px] bg-raised ring-1 ring-line" aria-hidden="true" />}
        {count > 1 && <span className="absolute inset-x-[6%] top-1.5 aspect-square rounded-[4px] bg-raised ring-1 ring-line-strong" aria-hidden="true" />}
        <Cover url={c.coverUrl(next)} title={next.book.title} className="relative w-full group-has-[[data-card]:hover]:opacity-85" />
        {!s.allDone && (
          <button
            type="button"
            onClick={() => void c.playBook(next)}
            aria-label={`${toRead ? "Read" : "Continue"} ${group.name}: ${next.book.title}`}
            className={clsx("absolute right-2 bottom-2 z-20 flex size-9 items-center justify-center rounded-full bg-primary text-on-primary opacity-0 shadow-lg shadow-black/30 focus-ring group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:hidden", pressed)}
          >
            {toRead ? <BookOpenIcon className="size-4 fill-current" aria-hidden="true" /> : <PlayIcon className="size-4 translate-x-px fill-current" aria-hidden="true" />}
          </button>
        )}
      </span>
      <div className="mt-2.5 flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base/6 font-medium text-ink sm:text-sm/5">{group.name}</p>
          <p className="truncate text-sm/5 text-ink-2 tabular-nums sm:text-[0.8125rem]/5">
            {count} {count === 1 ? "book" : "books"}
            {seriesLeft(s)}
          </p>
        </div>
        <div className="relative z-20 -mt-0.5 -mr-1">
          <Menu
            label={`${group.name}: more`}
            title={group.name}
            items={[
              { label: record ? "Change the series…" : "Set up the series…", onSelect: () => c.openSeriesSetup(group.key) },
              { label: `Open ${next.book.title}`, onSelect: () => c.openReader(next.book.id, group.key) },
            ]}
          />
        </div>
      </div>
      <div className="mt-2">
        <SegmentedProgress parts={s.books.map((b) => (b.progress.finished ? 1 : b.progress.fraction))} />
      </div>
      <p className="mt-2 truncate text-sm/5 text-ink-3 sm:text-[0.8125rem]/5">{s.allDone ? "Every book finished" : nextProgress.started ? `${toRead ? "Reading" : "Listening to"} ${title}` : `Up next: ${title}`}</p>
    </li>
  );
}
