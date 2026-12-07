import { MagnifyingGlassIcon } from "@heroicons/react/16/solid";
import { clsx } from "clsx";
import { useMemo, useState, type ReactNode } from "react";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { formatDuration } from "@ribbon/core/speed";
import { fold } from "@ribbon/core/search";
import { facetCounts, type FacetKind } from "@ribbon/core/view";
import { isPlaying } from "@ribbon/core/playback";
import type { FoundLine } from "../app/controller";
import { progressOf, useShelfProgress } from "./progress";
import { useAppState, useController, useCovers } from "./store";
import { pressed } from "./Button";
import { Cover } from "./Cover";
import { EmptyState, SectionHeader } from "./kit";
import { SearchField } from "./SearchField";
import { useShelfFacts } from "./ShelfView";
import { BookCover, CoverGrid, SeriesCover } from "./shelf-cards";

/** How many people a group of Browse shows before Show all. */
const PEOPLE = 12;

/**
 * Search (docs/NAVIGATION.md): a large field, with the focus. Before you
 * type, everyone who wrote or read your books, and the genres, to browse by.
 * As you type, what matches, each in its own group: the series by name, the
 * people by name, the books whose details have every word (in rank order),
 * then the lines in the books that have them (`lines`, null while they're
 * still being asked for). The words stay as you leave them, so a book
 * opened from here comes back to your search.
 */
export function SearchPane({ query, onQuery, found, lines, count, onSubmit }: { query: string; onQuery: (q: string) => void; found: ScannedBook[] | null; lines: FoundLine[] | null; count: number | null; onSubmit: () => void }) {
  const state = useAppState((s) => ({ books: s.books, series: s.series, sources: s.sources, playing: isPlaying(s.player.status) }));
  useCovers();
  const progress = useShelfProgress();
  const facts = useShelfFacts();
  const c = useController();
  const reading = (id: string) => c.readingProgress(id);
  const byId = useMemo(() => new Map(state.books.map((b) => [b.book.id, b])), [state.books]);
  const allSeries = useMemo(() => c.detectedSeries(), [c, state.books, state.sources, state.series]);
  const people = useMemo(() => ({ author: facetCounts(state.books, "author", facts), narrator: facetCounts(state.books, "narrator", facts), genre: facetCounts(state.books, "genre", facts) }), [state.books, facts]);
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  const has = (name: string) => words.length > 0 && words.every((w) => fold(name).includes(w));
  const series = words.length ? allSeries.filter((g) => has(g.name)) : [];
  const named = words.length ? [...people.author.map((p) => ({ ...p, kind: "author" as const })), ...people.narrator.map((p) => ({ ...p, kind: "narrator" as const }))].filter((p) => has(p.value)) : [];
  // Lines are found by a server's search; without a server there are none to wait for.
  const findsLines = state.sources.some((s) => s.server);
  const shownLines = findsLines ? lines : [];
  const current = progress.current?.book.book.id;
  const nothing = found !== null && found.length === 0 && series.length === 0 && named.length === 0 && shownLines?.length === 0;

  return (
    <section className="h-full overflow-y-auto quiet-scroll" aria-label="Search">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-12 px-4 pt-8 pb-16 sm:px-8">
        <div className="mx-auto w-full max-w-3xl">
          <SearchField value={query} onChange={onQuery} count={count} onSubmit={onSubmit} />
        </div>

        {!query.trim() ? (
          <>
            <People title="Authors" kind="author" people={people.author} />
            <People title="Narrators" kind="narrator" people={people.narrator} />
            {people.genre.length > 0 && <Genres genres={people.genre} />}
          </>
        ) : nothing ? (
          <EmptyState icon={MagnifyingGlassIcon} title={`Nothing matches “${query.trim()}”`}>
            {findsLines ? "Try part of a title, an author, a narrator or a series, or words from a line in a book." : "Try part of a title, an author, a narrator or a series."}
          </EmptyState>
        ) : (
          <>
            {series.length > 0 && (
              <Found id="found-series" title={series.length === 1 ? "1 series" : `${series.length} series`}>
                <CoverGrid wide>
                  {series.map((g) => (
                    <SeriesCover key={g.key} group={g} record={state.series[g.key]} byId={byId} />
                  ))}
                </CoverGrid>
              </Found>
            )}
            {named.length > 0 && (
              <Found id="found-people" title={named.length === 1 ? "1 person" : `${named.length} people`}>
                <PersonList people={named} />
              </Found>
            )}
            {found && found.length > 0 && (
              <Found id="found-books" title={found.length === 1 ? "1 book" : `${found.length} books`}>
                <CoverGrid>
                  {found.map((b) => (
                    <BookCover key={b.book.id} book={b} coverUrl={c.coverUrl(b)} progress={progressOf(b, progress, reading)} playing={current === b.book.id && state.playing} />
                  ))}
                </CoverGrid>
              </Found>
            )}
            {shownLines === null ? <p className="text-base/6 text-ink-3 sm:text-sm/5">Looking through the lines in your books…</p> : shownLines.length > 0 && <FoundLines lines={shownLines} />}
          </>
        )}
      </div>
    </section>
  );
}

/** One group of what was found: its count, and the matches. */
function Found({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <SectionHeader id={id} title={title} />
      {children}
    </section>
  );
}

type Person = { value: string; count: number; kind: "author" | "narrator" };

/** People as names with what they did, in columns: choosing one shows Books, filtered to them. */
function PersonList({ people }: { people: Person[] }) {
  const c = useController();
  return (
    <ul role="list" className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
      {people.map((p) => (
        <li key={`${p.kind}/${p.value}`}>
          <button type="button" onClick={() => c.showBy(p.kind, p.value)} className={clsx("flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2.5 text-left focus-ring hover:bg-raised", pressed)}>
            <span className="min-w-0 truncate text-base/6 font-medium text-ink sm:text-sm/5">{p.value}</span>
            <span className="shrink-0 text-sm/5 text-ink-3 tabular-nums sm:text-[0.8125rem]/5">{p.kind === "author" ? `wrote ${p.count}` : `read ${p.count}`}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Browse by people: the most books first, the rest a press away. */
function People({ title, kind, people }: { title: string; kind: Extract<FacetKind, "author" | "narrator">; people: { value: string; count: number }[] }) {
  const [all, setAll] = useState(false);
  if (people.length === 0) return null;
  const shown = all ? people : people.slice(0, PEOPLE);
  return (
    <section aria-labelledby={`browse-${kind}`} className="flex flex-col gap-4">
      <SectionHeader
        id={`browse-${kind}`}
        title={title}
        description={`${people.length} ${kind === "author" ? (people.length === 1 ? "author" : "authors") : people.length === 1 ? "narrator" : "narrators"}, the most books first.`}
        actions={
          people.length > PEOPLE && (
            <button type="button" onClick={() => setAll((v) => !v)} className="rounded-md px-2 py-1 text-base/6 text-ink-2 focus-ring hover:bg-raised hover:text-ink sm:text-[0.8125rem]/[1.125rem]">
              {all ? "Show fewer" : `Show all ${people.length}`}
            </button>
          )
        }
      />
      <PersonList people={shown.map((p) => ({ ...p, kind }))} />
    </section>
  );
}

/** Browse by genre, as chips: choosing one shows Books, filtered to it. */
function Genres({ genres }: { genres: { value: string; count: number }[] }) {
  const c = useController();
  return (
    <section aria-labelledby="browse-genre" className="flex flex-col gap-4">
      <SectionHeader id="browse-genre" title="Genres" />
      <ul role="list" className="flex flex-wrap gap-2">
        {genres.map((g) => (
          <li key={g.value}>
            <button type="button" onClick={() => c.showBooksWhere({ genre: [g.value] }, "title")} className={clsx("flex items-center gap-2 rounded-md bg-raised py-1.5 pr-2.5 pl-3 text-base/6 text-ink ring-1 ring-line focus-ring hover:ring-line-strong sm:text-sm/5", pressed)}>
              {g.value}
              <span className="text-ink-3 tabular-nums">{g.count}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Lines found in the books' text, as the Apple app's Find a line shows them:
 * the sentence with the words searched for in full ink, and the book, the
 * chapter and when it's read. Choosing one opens the reader on it, after
 * downloading the book when it's still on the server.
 */
function FoundLines({ lines }: { lines: FoundLine[] }) {
  const c = useController();
  useCovers();
  const books = useAppState((s) => s.books);
  const downloads = useAppState((s) => s.downloads);
  const byId = useMemo(() => new Map(books.map((b) => [b.book.id, b])), [books]);
  return (
    <section aria-labelledby="lines-title" className="flex max-w-3xl flex-col gap-4">
      <SectionHeader id="lines-title" title={`${lines.length} ${lines.length === 1 ? "line" : "lines"} in your books`} description="The closest first. Choose one to read from it." />
      <ul role="list" className="-mx-2 flex flex-col">
        {lines.map((line) => {
          const book = byId.get(line.bookId);
          if (!book) return null;
          const downloading = downloads[line.bookId];
          const where = downloading ? `Downloading… ${Math.round((downloading.done / Math.max(1, downloading.total)) * 100)}%` : [book.book.title, line.chapter, formatDuration(line.ms)].filter(Boolean).join(" · ");
          return (
            <li key={`${line.bookId}/${line.sentence}`}>
              <button type="button" onClick={() => void c.readLine(line)} className={clsx("flex w-full items-start gap-3 rounded-md p-2 text-left focus-ring hover:bg-raised", pressed)}>
                <Cover url={c.coverUrl(book)} title={book.book.title} className="w-10 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-3 text-base/6 text-pretty text-ink-2 sm:text-sm/5">{lit(line)}</span>
                  <span className="mt-1 block truncate text-sm/5 text-ink-3 tabular-nums sm:text-[0.8125rem]/5">{where}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A found line's words, the ones that matched in full ink. */
function lit(line: FoundLine): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [start, length] of line.matches) {
    if (start < at) continue;
    if (start > at) out.push(line.text.slice(at, start));
    out.push(
      <span key={start} className="font-medium text-ink">
        {line.text.slice(start, start + length)}
      </span>,
    );
    at = start + length;
  }
  out.push(line.text.slice(at));
  return out;
}
