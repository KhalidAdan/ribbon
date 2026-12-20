import { BookOpenIcon, FolderOpenIcon, PauseIcon, PlayIcon } from "@heroicons/react/16/solid";
import { useMemo } from "react";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { formatLeft } from "@ribbon/core/speed";
import { compareBooks } from "@ribbon/core/order";
import { chapterAt } from "@ribbon/core/scan/chapters";
import { offTheShelf } from "@ribbon/core/series";
import { addedAt } from "@ribbon/core/view";
import { isPlaying } from "@ribbon/core/playback";
import { onlyRead } from "@ribbon/core/kind";
import { splitPeople } from "@ribbon/core/scan/sidefiles";
import { howFar, progressOf, useShelfProgress, type Progress } from "./progress";
import { useAppState, useController, useCovers } from "./store";
import { Button } from "./Button";
import { Cover } from "./Cover";
import { EmptyState, ProgressLine } from "./kit";
import { ScanProgress } from "./ScanProgress";
import { Downloads } from "./Servers";
import { BookcaseInvitation } from "./BookcaseInvitation";
import { ReadOnlyNotice } from "./ReadOnlyNotice";
import { BookCover, CoverRow, SeriesCover } from "./shelf-cards";
import { seriesStanding } from "./SeriesPage";
import { PacesToday } from "./Pace";

/** How many covers a row of Home holds before See all. */
const ROW = 12;

/**
 * Home (docs/NAVIGATION.md): what to read or hear now. The book you're in,
 * large, with one button to carry on; then today's share of each pace that's
 * on (ui/Pace.tsx, docs/STUDY.md); then the rest of what you're in the
 * middle of, the next book of each series you've started, the series
 * themselves, and what came in lately, each a row of covers. At the foot,
 * the way into the bookcase.
 */
export function HomePane() {
  // Not the player's place: the shelf follows it by the minute (useShelfProgress).
  const state = useAppState((s) => ({ books: s.books, positions: s.positions, series: s.series, sources: s.sources, scanning: s.scanning, playing: isPlaying(s.player.status), reading: s.reading !== null, canAddFolders: s.canAddFolders }));
  useCovers();
  const progress = useShelfProgress();
  const c = useController();
  const reading = (id: string) => c.readingProgress(id);
  const listenedAt = (b: ScannedBook) => {
    const p = state.positions[b.book.id];
    return p ? Date.parse(p.updatedAt) : 0;
  };
  const series = useMemo(() => c.detectedSeries(), [c, state.books, state.sources, state.series]);
  const byId = useMemo(() => new Map(state.books.map((b) => [b.book.id, b])), [state.books]);
  // A book left out of one series but kept in another is still on the shelf.
  const hidden = useMemo(() => offTheShelf(series, state.series), [series, state.series]);
  const current = progress.current?.book.book.id;
  const inProgress = useMemo(
    () =>
      [...state.books]
        .filter((b) => !hidden.has(b.book.id))
        .map((b) => ({ b, p: progressOf(b, progress, reading) }))
        .filter(({ p }) => p.started && !p.finished)
        .sort((x, y) => (current === y.b.book.id ? 1 : 0) - (current === x.b.book.id ? 1 : 0) || listenedAt(y.b) - listenedAt(x.b)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // Closing the reader may have moved a book along (`c.readingProgress` reads the kept reading places).
    [state.books, progress, hidden, state.reading],
  );
  // The next book of each series you've begun and not finished, when you haven't started it yet: what's in progress is above.
  const upNext = useMemo(
    () =>
      series
        .map((g) => ({ g, s: seriesStanding(g, state.series[g.key], byId, (b) => progressOf(b, progress, reading)) }))
        .filter(({ s }) => s.next && !s.allDone && !s.next.progress.started && s.books.some((b) => b.progress.started || b.progress.finished))
        .map(({ g, s }) => ({ group: g, book: s.next!.book, progress: s.next!.progress, place: `${s.books.indexOf(s.next!) + 1} of ${s.books.length}` })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, state.series, byId, progress, state.reading],
  );
  const newest = useMemo(() => [...state.books].filter((b) => !hidden.has(b.book.id)).sort((a, b) => addedAt(b) - addedAt(a) || compareBooks(a.book, b.book)).slice(0, ROW), [state.books, hidden]);

  const empty = state.books.length === 0;
  const folder = state.sources.length === 1 ? "this folder" : "these folders";
  // The hero is the book you're in; with none, the newest one, to start.
  const hero = inProgress[0] ?? (newest[0] ? { b: newest[0], p: progressOf(newest[0], progress, reading) } : null);
  const rest = inProgress.slice(1, ROW + 1);

  return (
    <section className="h-full overflow-y-auto quiet-scroll" aria-label="Home">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-12 px-4 pt-6 pb-16 sm:px-8 sm:pt-8">
        <ReadOnlyNotice />
        <Downloads />
        {empty && state.scanning ? (
          <ScanProgress status={state.scanning} />
        ) : empty ? (
          state.sources.some((s) => s.server) ? (
            <EmptyState icon={FolderOpenIcon} title="No books yet" action={state.canAddFolders ? <Button onClick={() => void c.pickLibrary()}>Add a folder</Button> : undefined}>
              {state.canAddFolders ? "Add the folder your books live in, and the server copies them in." : "The server's admin hasn't added any books yet."}
            </EmptyState>
          ) : (
            <EmptyState icon={FolderOpenIcon} title="No books here" action={<Button onClick={() => void c.pickLibrary()}>Add a folder</Button>}>
              Ribbon found no audiobooks or EPUBs in {folder}. Add the folder your books live in.
            </EmptyState>
          )
        ) : (
          <>
            {hero && <Hero book={hero.b} progress={hero.p} playing={current === hero.b.book.id && state.playing} />}

            <PacesToday />

            {rest.length > 0 && (
              <CoverRow id="continue-title" title="Continue" description={inProgress.length === 2 ? "One more book in progress." : `${inProgress.length - 1} more books in progress, most recent first.`} seeAll={inProgress.length - 1 > ROW ? { label: "See all", onClick: () => c.showBooksWhere({ standing: ["started"] }, "listened") } : undefined}>
                {rest.map(({ b, p }) => (
                  <BookCover key={b.book.id} book={b} coverUrl={c.coverUrl(b)} progress={p} inRow playing={current === b.book.id && state.playing} />
                ))}
              </CoverRow>
            )}

            {upNext.length > 0 && (
              <CoverRow id="up-next-title" title="Up next" description="The next book in each series you’ve started.">
                {upNext.map(({ group, book, progress: p, place }) => (
                  <BookCover key={`${group.key}/${book.book.id}`} book={book} coverUrl={c.coverUrl(book)} progress={p} inRow note={`${place} · ${group.name}`} />
                ))}
              </CoverRow>
            )}

            {series.length > 0 && (
              <CoverRow id="series-title" title="Series" description={`${series.length} series, in the order you listen.`} seeAll={{ label: "See all", onClick: () => c.showAllSeries() }}>
                {series.slice(0, ROW).map((g) => (
                  <SeriesCover key={g.key} group={g} record={state.series[g.key]} byId={byId} inRow />
                ))}
              </CoverRow>
            )}

            {newest.length > 1 && (
              <CoverRow id="added-title" title="Recently added" description="The newest on your shelf first." seeAll={{ label: "See all", onClick: () => c.showBooksWhere({}, "added") }}>
                {newest.map((b) => (
                  <BookCover key={b.book.id} book={b} coverUrl={c.coverUrl(b)} progress={progressOf(b, progress, reading)} inRow playing={current === b.book.id && state.playing} />
                ))}
              </CoverRow>
            )}

            <BookcaseInvitation />
          </>
        )}
      </div>
    </section>
  );
}

/**
 * The book you're in, large: its cover, its title as the book's own page sets it, who wrote and reads it, where you
 * are and how long is left, and the one thing to do, carry on. Behind it, a wash of the cover's own colour, as a
 * book's page has behind its header (docs/DESIGN.md, section 4). With nothing begun, the newest book, to start.
 */
function Hero({ book, progress, playing }: { book: ScannedBook; progress: Progress; playing: boolean }) {
  const c = useController();
  const url = c.coverUrl(book);
  const toRead = onlyRead(book.book);
  const begun = progress.started && !progress.finished;
  const ch = book.chapters[chapterAt(book.chapters, progress.posMs)];
  const where = !begun ? null : toRead ? howFar(book, progress) : `${book.chapters.length > 1 && ch ? ch.title : `${Math.round(progress.fraction * 100)}% in`} · ${formatLeft(book.book.durationMs - progress.posMs)} left`;
  const by = splitPeople(book.book.author).join(", ");
  const read = splitPeople(book.book.narrator).join(", ");
  const label = begun ? (toRead ? "Continue reading" : playing ? "Listening now" : "Continue listening") : "New on your shelf";
  return (
    <section aria-labelledby="hero-title" className="relative isolate -mx-4 overflow-hidden sm:mx-0 sm:rounded-[14px] sm:ring-1 sm:ring-line">
      {url && (
        <div className="absolute inset-0 -z-10" aria-hidden="true">
          <img src={url} alt="" className="size-full scale-125 object-cover opacity-45 blur-3xl saturate-150" />
        </div>
      )}
      <div className="absolute inset-0 -z-10 bg-linear-to-r from-canvas/95 via-canvas/75 to-canvas/35 max-sm:bg-linear-to-t" aria-hidden="true" />
      <div className="flex flex-col gap-6 px-4 py-8 sm:flex-row sm:items-center sm:gap-10 sm:p-10">
        <button type="button" onClick={() => c.openReader(book.book.id)} aria-label={`${book.book.title}: open its page`} className="w-44 shrink-0 self-start rounded-[4px] focus-ring sm:w-56">
          <Cover url={url} title={book.book.title} className="w-full" />
        </button>
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <p className="text-base/6 text-ink-2 sm:text-sm/5">{label}</p>
          <h2 id="hero-title" className="mt-2 max-w-[24ch] font-serif text-3xl font-medium tracking-tight text-balance text-ink sm:text-4xl">
            {book.book.title}
          </h2>
          {(by || read) && (
            <p className="mt-2 max-w-[60ch] text-base/6 text-pretty text-ink-2 sm:text-sm/6">
              {by && `by ${by}`}
              {by && read && " · "}
              {read && `read by ${read}`}
            </p>
          )}
          {where && (
            <div className="mt-6 w-full max-w-sm">
              <p className="truncate text-base/6 text-ink tabular-nums sm:text-sm/5">{where}</p>
              <ProgressLine fraction={progress.fraction} className="mt-2.5" />
            </div>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Button variant="primary" leading={toRead ? BookOpenIcon : playing ? PauseIcon : PlayIcon} onClick={() => (playing ? c.pause() : void c.playBook(book))}>
              {toRead ? (begun ? "Continue reading" : "Read") : playing ? "Pause" : begun ? "Continue" : "Listen"}
            </Button>
            <Button variant="ghost" onClick={() => c.openReader(book.book.id)}>
              Open its page
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
