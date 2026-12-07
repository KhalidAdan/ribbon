import { FolderOpenIcon, FunnelIcon } from "@heroicons/react/16/solid";
import { useMemo } from "react";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { compareBooks } from "@ribbon/core/order";
import { orderBySeries } from "@ribbon/core/series";
import { applyView, filterCount, SORT_LABELS } from "@ribbon/core/view";
import { isPlaying } from "@ribbon/core/playback";
import { progressOf, useShelfProgress } from "./progress";
import { useAppState, useController, useCovers } from "./store";
import { Button } from "./Button";
import { EmptyState, SectionHeader } from "./kit";
import { ScanProgress } from "./ScanProgress";
import { describeFilter, useShelfFacts, ViewBar } from "./ShelfView";
import { BookCover, CoverGrid } from "./shelf-cards";

/**
 * Books (docs/NAVIGATION.md): every book you have, as a grid of covers,
 * with how many there are. The filters and the sort sit over the grid and
 * stay there as it scrolls; the chips say what's on. The bookcase shows
 * the same books as a room to look at; this is where to find one.
 */
export function BooksPane() {
  // Not the player's place: the shelf follows it by the minute (useShelfProgress).
  const state = useAppState((s) => ({ books: s.books, positions: s.positions, series: s.series, view: s.view, scanning: s.scanning, playing: isPlaying(s.player.status), reading: s.reading !== null }));
  useCovers();
  const progress = useShelfProgress();
  const facts = useShelfFacts();
  const c = useController();
  const reading = (id: string) => c.readingProgress(id);
  // Shelf order: most recently listened first, each series' books together in its order.
  const byShelf = useMemo(() => {
    const listenedAt = (b: ScannedBook) => {
      const p = state.positions[b.book.id];
      return p ? Date.parse(p.updatedAt) : 0;
    };
    const sorted = [...state.books].sort((a, b) => listenedAt(b) - listenedAt(a) || compareBooks(a.book, b.book));
    return orderBySeries(sorted, (b) => b.book.id, Object.values(state.series));
  }, [state.books, state.positions, state.series]);
  const view = state.view;
  const shown = useMemo(() => applyView(byShelf, view, facts), [byShelf, view, facts]);
  const current = progress.current?.book.book.id;
  const filtered = filterCount(view.filter) > 0;
  const all = state.books.length;
  const said = [filtered ? describeFilter(view.filter) : "", `${filtered ? "sorted" : "Sorted"} by ${SORT_LABELS[view.sort].toLowerCase()}${view.reverse ? ", reversed" : ""}`].filter(Boolean).join(", ");

  if (all === 0) {
    return (
      <section className="h-full overflow-y-auto quiet-scroll" aria-label="Books">
        <div className="mx-auto w-full max-w-7xl px-4 pt-8 sm:px-8">{state.scanning ? <ScanProgress status={state.scanning} /> : <EmptyState icon={FolderOpenIcon} title="No books yet" action={<Button onClick={() => c.showHome()}>Home</Button>} />}</div>
      </section>
    );
  }

  return (
    <section className="h-full overflow-y-auto quiet-scroll" aria-label="Books">
      {/* The filters and the sort stay over the grid as it scrolls, always in reach. */}
      <div className="sticky top-0 z-30 bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto w-full max-w-7xl px-4 py-3 sm:px-8">
          <ViewBar />
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pt-4 pb-16 sm:px-8">
        <SectionHeader
          level={1}
          id="books-title"
          title={filtered ? `${shown.length} of ${all} books` : all === 1 ? "1 book" : `All ${all} books`}
          description={`${said}.`}
          actions={
            <Button size="sm" variant="ghost" onClick={() => c.openBookcase()}>
              See them on the bookcase
            </Button>
          }
        />
        {shown.length === 0 ? (
          <EmptyState icon={FunnelIcon} title="No book fits every filter" action={<Button onClick={() => c.setView({ ...view, filter: {} })}>Clear the filters</Button>}>
            Take a filter off, or choose another value of one.
          </EmptyState>
        ) : (
          <CoverGrid>
            {shown.map((b) => (
              <BookCover key={b.book.id} book={b} coverUrl={c.coverUrl(b)} progress={progressOf(b, progress, reading)} playing={current === b.book.id && state.playing} />
            ))}
          </CoverGrid>
        )}
      </div>
    </section>
  );
}
