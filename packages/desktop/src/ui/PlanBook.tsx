import { MagnifyingGlassIcon } from "@heroicons/react/16/solid";
import { useEffect, useMemo, useState } from "react";
import type { ScannedBook } from "@ribbon/core/scan/scan";
import { useAppState, useController, useCovers } from "./store";
import { Button } from "./Button";
import { Cover } from "./Cover";
import { Dialog } from "./Dialog";
import { EmptyState } from "./kit";
import { keepsPace } from "./Pace";
import { howFar, lengthOf, progressOf, useShelfProgress } from "./progress";

/** How many books the list shows before the words typed narrow it. */
const SHOWN = 60;

/**
 * Choosing a book to plan, from the calendar (ui/Calendar.tsx): every book
 * that could keep a pace and has none, the ones you're in the middle of
 * first, the rest by title; type to narrow them. Choosing one goes on to
 * its pace (`PaceDialog`).
 */
export function PlanBook({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (book: ScannedBook) => void }) {
  const c = useController();
  const { books, paces } = useAppState((s) => ({ books: s.books, paces: s.paces }));
  useCovers();
  const progress = useShelfProgress();
  const [words, setWords] = useState("");
  useEffect(() => {
    if (open) setWords("");
  }, [open]);

  const candidates = useMemo(() => {
    const paced = new Set(paces.filter((p) => !p.ended).map((p) => p.bookId));
    return books
      .filter((b) => keepsPace(b) && !paced.has(b.book.id))
      .map((b) => ({ b, p: progressOf(b, progress, (id) => c.readingProgress(id)) }))
      .filter(({ p }) => !p.finished)
      .sort((x, y) => Number(y.p.started) - Number(x.p.started) || x.b.book.title.localeCompare(y.b.book.title));
  }, [books, paces, progress, c]);

  const found = useMemo(() => {
    const ws = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const match = ({ b }: (typeof candidates)[number]) => {
      const text = `${b.book.title} ${b.book.author ?? ""}`.toLowerCase();
      return ws.every((w) => text.includes(w));
    };
    return (ws.length ? candidates.filter(match) : candidates).slice(0, SHOWN);
  }, [candidates, words]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelId="plan-book-title"
      title="Plan a book"
      description="Choose a book to give a day to finish by. You can begin it today or later."
      actions={
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      }
      hint={candidates.length > SHOWN && !words.trim() ? `${candidates.length} books; type to find one.` : undefined}
    >
      <div className="flex min-h-0 flex-col gap-3 px-5 pt-4 pb-5">
        <div className="grid grid-cols-1">
          <input
            type="search"
            name="plan-book-search"
            aria-label="Find a book"
            placeholder="Find a book"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found[0]) {
                e.preventDefault();
                onPick(found[0].b);
              }
            }}
            className="col-start-1 row-start-1 rounded-md bg-raised py-1.5 pr-3 pl-9 text-base/6 text-ink ring-1 ring-line placeholder:text-ink-3 focus:outline-2 focus:-outline-offset-1 focus:outline-place sm:py-1 sm:pl-8 sm:text-sm/6"
          />
          <MagnifyingGlassIcon aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 ml-3 size-4 self-center fill-ink-3 sm:ml-2.5" />
        </div>
        {found.length === 0 ? (
          <EmptyState compact title={candidates.length === 0 ? "Every book has a pace" : "No book matches"}>
            {candidates.length === 0 ? "Each book you could plan has one already, or is finished." : "Try fewer words, or part of the author's name."}
          </EmptyState>
        ) : (
          <ul role="list" className="-mx-1 flex max-h-[min(26rem,55dvh)] flex-col gap-0.5 overflow-y-auto quiet-scroll px-1">
            {found.map(({ b, p }) => (
              <li key={b.book.id}>
                <button type="button" onClick={() => onPick(b)} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left focus-ring hover:bg-raised">
                  <Cover url={c.coverUrl(b)} title={b.book.title} className="w-9" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base/6 font-medium text-ink sm:text-sm/5">{b.book.title}</span>
                    <span className="block truncate text-sm/5 text-ink-2 tabular-nums sm:text-[0.8125rem]/5">
                      {[b.book.author, p.started ? howFar(b, p) : lengthOf(b)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
