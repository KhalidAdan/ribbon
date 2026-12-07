import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { useEffect, useRef } from "react";
import type { AppController } from "../app/controller";

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Open the first match. */
  onSubmit: () => void;
  count: number | null;
}

/** The search field's id, which `/` and Ctrl+F (⌘F) give the focus to. */
const FIELD = "library-search";

/**
 * `/` or Ctrl+F (⌘F), from anywhere that is not already a text field, opens
 * Search with the focus in its field (docs/NAVIGATION.md).
 */
export function useSearchKeys(c: AppController): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (!((e.key === "/" && !typing) || (e.key === "f" && (e.ctrlKey || e.metaKey)))) return;
      // The reader and the comic reader cover the window; their own keys are theirs.
      const s = c.getState();
      if (s.reading || s.comic) return;
      e.preventDefault();
      c.showSearch();
      // On Search already, the field is there to take the focus; opened just now, it takes it as it's drawn.
      const field = document.getElementById(FIELD) as HTMLInputElement | null;
      field?.focus();
      field?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [c]);
}

/**
 * Search's field, large, at the top of its page, with the focus as the page
 * opens. Escape clears it, and with nothing in it, gives the focus back.
 */
export function SearchField({ value, onChange, onSubmit, count }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);

  return (
    <form
      role="search"
      className="relative"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label htmlFor={FIELD} className="sr-only">
        Search your books
      </label>
      <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 fill-ink-3" aria-hidden="true" />
      <input
        ref={ref}
        id={FIELD}
        name="q"
        type="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            if (value) onChange("");
            else ref.current?.blur();
          }
        }}
        placeholder="Titles, authors, narrators, series, or words from a line"
        aria-describedby={count !== null ? "library-search-count" : undefined}
        className="block w-full rounded-[10px] bg-surface py-3 pr-12 pl-12 text-lg/7 text-ink ring-1 ring-line placeholder:text-ink-3 focus:outline-2 focus:-outline-offset-1 focus:outline-place sm:text-base/7 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange("");
            ref.current?.focus();
          }}
          aria-label="Clear search"
          className="absolute top-1/2 right-3 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-3 focus-ring hover:bg-raised hover:text-ink"
        >
          <span className="absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden" aria-hidden="true" />
          <XMarkIcon className="size-5 fill-current" />
        </button>
      ) : (
        <kbd className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 rounded-[4px] px-1.5 font-sans text-[0.75rem]/5 text-ink-3 ring-1 ring-line-strong ring-inset pointer-coarse:hidden" aria-hidden="true">
          /
        </kbd>
      )}
      {count !== null && (
        <p id="library-search-count" className="sr-only" aria-live="polite">
          {count === 0 ? "No matches" : `${count} ${count === 1 ? "match" : "matches"}`}
        </p>
      )}
    </form>
  );
}
