import { ArrowPathIcon, BookmarkIcon, ChevronRightIcon } from "@heroicons/react/16/solid";
import { clsx } from "clsx";
import { Fragment, type ReactNode } from "react";
import type { Place } from "@ribbon/core/screen";
import { useAppState, useController } from "./store";
import { IconButton } from "./Button";

export interface Crumb {
  label: string;
  onClick?: () => void;
}

/**
 * The top of every page: the mark, where you are, and the one global action
 * (check the folders for changes). The places are tabs below it, Search
 * among them (docs/NAVIGATION.md).
 */
export function TopBar({ crumbs }: { crumbs: Crumb[] }) {
  const { scanning, transcribing } = useAppState((s) => ({ scanning: s.scanning, transcribing: s.transcribingForServer }));
  const c = useController();
  const status = scanning
    ? scanning.stage
      ? scanning.stage.replace(/…$/, "")
      : scanning.walked > 0
        ? `Checking ${scanning.done.toLocaleString()} of ${scanning.walked.toLocaleString()} files`
        : "Checking for changes"
    : null;
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 px-4 sm:px-5">
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5">
        <button type="button" onClick={() => c.showHome()} aria-label="Home" className="-ml-1 flex shrink-0 items-center gap-1.5 rounded-md p-1 focus-ring">
          <BookmarkIcon className="size-4 fill-place" aria-hidden="true" />
          <span className="text-sm/5 font-semibold text-ink max-sm:hidden">Ribbon</span>
        </button>
        {crumbs.map((cr, i) => (
          <Fragment key={`${cr.label}-${i}`}>
            <ChevronRightIcon className="size-4 shrink-0 fill-ink-3" aria-hidden="true" />
            {cr.onClick && i < crumbs.length - 1 ? (
              <button type="button" onClick={cr.onClick} className="min-w-0 truncate rounded-sm text-sm/5 text-ink-2 focus-ring hover:text-ink">
                {cr.label}
              </button>
            ) : (
              <span className={clsx("min-w-0 truncate text-sm/5", i === crumbs.length - 1 ? "text-ink" : "text-ink-2")} aria-current={i === crumbs.length - 1 ? "page" : undefined}>
                {cr.label}
              </span>
            )}
          </Fragment>
        ))}
      </nav>
      {status ? (
        <p className="truncate text-[0.8125rem]/5 text-ink-3 tabular-nums max-md:hidden" role="status">
          {status}…
        </p>
      ) : (
        transcribing && (
          // At most a third of the bar, whatever the title, so it never runs over where you are. The percentage stays when the
          // title is cut short, and on a narrow window it's the ring and the percentage alone. Settings says more.
          <p className="flex max-w-1/3 min-w-0" role="status">
            <button type="button" onClick={() => c.showSettings()} className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-[0.8125rem]/5 text-ink-2 tabular-nums focus-ring hover:text-ink">
              <Ring fraction={transcribing.done / Math.max(1, transcribing.total)} />
              <span className="truncate max-md:hidden">Transcribing {transcribing.title}…</span>
              <span className="shrink-0">{Math.floor((100 * transcribing.done) / Math.max(1, transcribing.total))}%</span>
            </button>
          </p>
        )
      )}
      <IconButton label={scanning ? "Checking your folders" : "Check your folders for changes"} icon={ArrowPathIcon} size="sm" onClick={() => void c.rescan()} disabled={scanning !== null} className={clsx(scanning && "[&>svg]:animate-spin")} />
    </header>
  );
}

/** How far along something is, as a ring filling clockwise from the top: in the text's own ink, not amber, which is your place. */
function Ring({ fraction }: { fraction: number }) {
  const around = 2 * Math.PI * 6;
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 -rotate-90" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" className="stroke-line-strong" />
      <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" stroke="currentColor" strokeLinecap="round" strokeDasharray={around} strokeDashoffset={around * (1 - Math.min(1, fraction))} />
    </svg>
  );
}

/** Each place's name, as its tab and the first crumb of a page opened from it say it. */
export const PLACE_NAMES: Record<Place, string> = {
  home: "Home",
  books: "Books",
  allSeries: "Series",
  search: "Search",
  stats: "Stats",
  settings: "Settings",
};

/**
 * The places as plain text tabs, always there, in the same order on every device (docs/NAVIGATION.md); the one
 * you're in, or that the page on screen was opened from, in ink with a hairline beneath.
 */
export function Tabs({ current, onSelect, badges = {} }: { current: Place; onSelect: (t: Place) => void; badges?: Partial<Record<Place, ReactNode>> }) {
  const tabs = (Object.keys(PLACE_NAMES) as Place[]).map((id) => ({ id, label: PLACE_NAMES[id] }));
  return (
    <nav aria-label="Pages" className="shrink-0 overflow-x-auto border-b border-line px-4 sm:px-5">
      <ul role="list" className="flex gap-5">
        {tabs.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => onSelect(t.id)}
              aria-current={current === t.id ? "page" : undefined}
              className={clsx("-mb-px flex items-center gap-1.5 border-b py-2.5 text-base/6 whitespace-nowrap focus-ring sm:text-sm/5", current === t.id ? "border-ink text-ink" : "border-transparent text-ink-2 hover:text-ink")}
            >
              {t.label}
              {badges[t.id]}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
