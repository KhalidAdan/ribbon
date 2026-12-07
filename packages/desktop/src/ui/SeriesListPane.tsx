import { PlusIcon, RectangleStackIcon } from "@heroicons/react/16/solid";
import { useMemo, useState } from "react";
import { useAppState, useController, useCovers } from "./store";
import { Button } from "./Button";
import { EmptyState, SectionHeader } from "./kit";
import { CoverGrid, SeriesCover } from "./shelf-cards";

type Order = "listened" | "name";

/**
 * Series (docs/NAVIGATION.md): every series, as a grid of covers stacked
 * by how many books each holds, with what's finished and what's next.
 * In the order you listen, as Home's row is, or by name. New series is
 * here, for a reading list of your own.
 */
export function SeriesListPane() {
  const state = useAppState((s) => ({ books: s.books, sources: s.sources, series: s.series }));
  useCovers();
  const c = useController();
  const [order, setOrder] = useState<Order>("listened");
  const listened = useMemo(() => c.detectedSeries(), [c, state.books, state.sources, state.series]);
  const series = useMemo(() => (order === "name" ? [...listened].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })) : listened), [listened, order]);
  const byId = useMemo(() => new Map(state.books.map((b) => [b.book.id, b])), [state.books]);
  const newSeries = (
    <Button size="sm" variant="ghost" leading={PlusIcon} onClick={() => c.openNewSeries()}>
      New series
    </Button>
  );
  return (
    <section className="h-full overflow-y-auto quiet-scroll" aria-label="Series">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pt-8 pb-16 sm:px-8">
        {series.length === 0 ? (
          <EmptyState icon={RectangleStackIcon} title="No series yet" action={newSeries}>
            Books numbered in their folders, or tagged with a series, gather here. Or make a reading list of your own.
          </EmptyState>
        ) : (
          <>
            <SectionHeader
              level={1}
              id="series-list-title"
              title={series.length === 1 ? "1 series" : `${series.length} series`}
              description={order === "name" ? "By name." : "In the order you listen."}
              actions={
                <>
                  <span className="inline-grid grid-cols-[1fr_--spacing(7)]">
                    <label htmlFor="series-order" className="sr-only">
                      Order
                    </label>
                    <select
                      id="series-order"
                      name="series-order"
                      value={order}
                      onChange={(e) => setOrder(e.target.value as Order)}
                      className="col-span-full row-start-1 appearance-none rounded-md bg-transparent py-1 pr-7 pl-2.5 text-base/6 text-ink-2 focus-ring hover:bg-raised hover:text-ink sm:text-[0.8125rem]/[1.125rem]"
                    >
                      <option value="listened">The order you listen</option>
                      <option value="name">Name</option>
                    </select>
                    <svg viewBox="0 0 8 5" width="8" height="5" fill="none" className="pointer-events-none col-start-2 row-start-1 place-self-center stroke-ink-3" aria-hidden="true">
                      <path d="M.5.5 4 4 7.5.5" />
                    </svg>
                  </span>
                  {newSeries}
                </>
              }
            />
            <CoverGrid wide>
              {series.map((g) => (
                <SeriesCover key={g.key} group={g} record={state.series[g.key]} byId={byId} />
              ))}
            </CoverGrid>
          </>
        )}
      </div>
    </section>
  );
}
