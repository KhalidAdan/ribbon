import { ArrowPathIcon, BookOpenIcon, CheckCircleIcon, FolderPlusIcon, PlusIcon, ServerIcon } from "@heroicons/react/16/solid";
import { clsx } from "clsx";
import { useEffect, useMemo, useState } from "react";
import { groupProblems } from "@ribbon/core/problems";
import { isHandMade } from "@ribbon/core/series";
import { GOAL_CHOICES } from "@ribbon/core/goal";
import { STILL_HERE_CHOICES } from "@ribbon/core/still-here";
import { stillHereWords } from "./StillHere";
import { useAppState, useController } from "./store";
import { Button, IconButton } from "./Button";
import { EmptyState, Group, Menu, Row, SectionHeader, Toggle } from "./kit";
import { ConnectServer } from "./Servers";
import { Dialog } from "./Dialog";
import { settingsLine } from "../app/updates";
import { sourceProblem } from "../app/controller";
import { showKeys } from "./AppKeys";
import { ServerPeople } from "./ServerPeople";
import { showWhatsNew } from "./WhatsNew";

declare const __APP_VERSION__: string;

/**
 * Settings: the folders the library is made of, the files a scan could
 * not read, the series, what Ribbon asks online (descriptions and chapter
 * names, new versions of itself), and Ribbon's own folder.
 */
export function SettingsPane() {
  const state = useAppState((s) => ({
    problems: s.problems,
    books: s.books,
    sources: s.sources,
    sourceStatus: s.sourceStatus,
    scanning: s.scanning,
    series: s.series,
    about: s.about,
    lookup: s.lookup,
    comicVineKey: s.comicVineKey,
    speech: s.speech,
    history: s.history,
    goal: s.goal,
    stillHere: s.stillHere,
    perfLog: s.perfLog,
    canAddFolders: s.canAddFolders,
    transcribing: s.transcribingForServer,
    update: s.update,
  }));
  const c = useController();
  const groups = groupProblems(state.problems);
  const series = useMemo(() => c.detectedSeries(), [c, state.books, state.sources, state.series]);
  const [homePath, setHomePath] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [keying, setKeying] = useState(false);
  useEffect(() => {
    void c.homePath().then(setHomePath);
  }, [c]);
  const bookFor = (source: string | undefined, folder: string) => state.books.find((b) => b.source === source && b.book.path === folder) ?? null;
  const sourceName = (id: string | undefined) => state.sources.find((s) => s.id === id)?.name ?? "";
  const countBySource = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of state.books) m.set(b.source ?? "", (m.get(b.source ?? "") ?? 0) + 1);
    return m;
  }, [state.books]);
  const described = Object.values(state.about).filter((a) => a.source === "openlibrary").length;
  const onServer = state.sources.some((s) => s.server);

  return (
    <section className="h-full overflow-y-auto quiet-scroll" aria-label="Settings">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-12 px-4 pt-8 pb-16 sm:px-8">
        <section aria-labelledby="settings-folders" className="flex flex-col gap-4">
          <SectionHeader
            id="settings-folders"
            title="Folders"
            description={
              onServer
                ? state.canAddFolders
                  ? "The library is these folders and servers together. A folder you add goes into the server: it copies the books in, and the folder itself is never changed. Add a book when the folder is one book’s own, so its files make that one book and not a book each."
                  : "The library is these folders and servers together. The server's admin adds its books."
                : "The library is these folders and servers together. Books stay where they are; Ribbon keeps its records beside them in a .ribbon folder. Removing a folder here changes nothing on disk."
            }
            actions={
              <>
                {state.sources.length > 1 && (
                  <Button size="sm" variant="ghost" leading={ArrowPathIcon} onClick={() => void c.rescan()} disabled={state.scanning !== null}>
                    {state.scanning ? "Checking…" : "Check all"}
                  </Button>
                )}
                <Button size="sm" variant="ghost" leading={ServerIcon} onClick={() => setConnecting(true)}>
                  Connect to a server
                </Button>
                {state.canAddFolders && onServer && (
                  <Button size="sm" variant="ghost" leading={BookOpenIcon} onClick={() => void c.pickBook()}>
                    Add a book
                  </Button>
                )}
                {state.canAddFolders && (
                  <Button size="sm" leading={FolderPlusIcon} onClick={() => void c.pickLibrary()}>
                    Add a folder
                  </Button>
                )}
              </>
            }
          />
          <ConnectServer open={connecting} onClose={() => setConnecting(false)} />
          <Group>
            {state.sources.map((s) => {
              const status = state.sourceStatus[s.id];
              const count = countBySource.get(s.id) ?? 0;
              const busy = !!status?.scanning;
              const problem = sourceProblem(status);
              const line = problem
                ? `Could not open it: ${problem}`
                : status?.scanning
                  ? status.scanning.stage
                    ? status.scanning.stage
                    : status.scanning.walked > 0
                      ? `Checking ${status.scanning.done.toLocaleString()} of ${status.scanning.walked.toLocaleString()} files…`
                      : "Checking for changes…"
                  : `${count.toLocaleString()} ${count === 1 ? "book" : "books"}${status?.lastScanMs !== null && status?.lastScanMs !== undefined ? (status.lastScanMs < 1000 ? ", checked in under a second" : `, checked in ${(status.lastScanMs / 1000).toFixed(1)} s`) : ""}`;
              return (
                <Row
                  key={s.id}
                  title={s.name}
                  description={
                    <>
                      <span className="block truncate font-mono text-[0.75rem]/5 text-ink-3" title={s.root}>
                        {s.server ? `${s.server.person} on ${s.server.url}` : s.root}
                      </span>
                      <span className={clsx("block", problem ? "text-red-600 dark:text-red-400" : "")}>{line}</span>
                      {status?.readOnly && !problem && <span className="block">Read-only from {c.here}: your place in its books is kept on {c.here}.</span>}
                    </>
                  }
                  aside={
                    <>
                      <IconButton size="sm" label={`Check ${s.name} for changes`} icon={ArrowPathIcon} onClick={() => void c.rescanSourceById(s.id)} disabled={busy} className={clsx(busy && "[&>svg]:animate-spin")} />
                      <Menu
                        label={`${s.name}: more`}
                        title={s.name}
                        items={[
                          ...(s.server ? [{ label: "Sign in again…", onSelect: () => setConnecting(true) }] : []),
                          ...(!s.server && state.canAddFolders && state.sources.some((x) => x.server) ? [{ label: "Move to the server…", onSelect: () => c.offerMove(s.id) }] : []),
                          { label: s.server ? "Disconnect, and remove its downloads" : "Remove from the library", onSelect: () => void c.removeSource(s.id), danger: true },
                        ]}
                      />
                    </>
                  }
                />
              );
            })}
          </Group>
        </section>

        <ServerPeople />

        <section aria-labelledby="settings-problems" className="flex flex-col gap-4">
          <SectionHeader
            id="settings-problems"
            title="Files Ribbon could not read"
            description={state.problems.length === 0 ? undefined : `${state.problems.length.toLocaleString()} ${state.problems.length === 1 ? "file" : "files"} on the last check, by folder. Checking a folder again reads them again.`}
          />
          {groups.length === 0 ? (
            <div className="rounded-[10px] ring-1 ring-line">
              <EmptyState compact icon={CheckCircleIcon} title="Every file was read">
                The last check of every folder found nothing it could not open.
              </EmptyState>
            </div>
          ) : (
            <Group>
              {groups.map((g) => {
                const book = bookFor(g.source, g.folder);
                const where = state.sources.length > 1 ? sourceName(g.source) : "";
                return (
                  <div key={`${g.source ?? ""}:${g.folder || "/"}`} className="rounded-md bg-raised px-3 py-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-base/6 font-medium text-ink sm:text-sm/5">{book ? book.book.title : g.folder || where || "Library folder"}</p>
                        {(book?.book.author || where) && <p className="truncate text-sm/5 text-ink-2 sm:text-[0.8125rem]/5">{[book?.book.author, where].filter(Boolean).join(" · ")}</p>}
                      </div>
                      <Button size="sm" leading={ArrowPathIcon} onClick={() => void (g.source && c.rescanFolder(g.source, g.folder))} disabled={state.scanning !== null || !g.source}>
                        Check again
                      </Button>
                    </div>
                    <ul role="list" className="mt-2 flex flex-col gap-1">
                      {g.problems.map((p) => (
                        <li key={p.path} className="flex flex-wrap items-baseline gap-x-3 text-sm/5 sm:text-[0.8125rem]/5">
                          <span className="min-w-0 truncate font-mono text-[0.75rem]/5 text-ink-2" title={p.path}>
                            {p.path.slice(p.path.lastIndexOf("/") + 1)}
                          </span>
                          <span className="text-ink-3">{p.message}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </Group>
          )}
        </section>

        <section aria-labelledby="settings-series" className="flex flex-col gap-4">
          <SectionHeader
            id="settings-series"
            title="Series"
            description={series.length === 0 ? "No series yet. A series tag or numbered folders make one, or make your own from any books." : "Which books belong, in what order, and which to leave off the shelf. Change… is also where a series is deleted; its books stay."}
            actions={
              <Button size="sm" leading={PlusIcon} onClick={() => c.openNewSeries()} disabled={state.books.length === 0}>
                New series
              </Button>
            }
          />
          {series.length > 0 && (
            <Group>
              {series.map((g) => {
                const record = state.series[g.key];
                const left = record ? record.choices.filter((ch) => !ch.included).length : 0;
                const added = g.added?.length ?? 0;
                return (
                  <Row
                    key={g.key}
                    title={g.name}
                    description={`${g.bookIds.length} ${g.bookIds.length === 1 ? "book" : "books"}${isHandMade(g) ? ", made by hand" : added > 0 ? `, ${added} added by hand` : ""}${record ? `, ${left === 0 ? "all on the shelf" : `${left} left off`}` : ", not set up yet"}`}
                    aside={
                      <Button size="sm" onClick={() => c.openSeriesSetup(g.key)}>
                        {record ? "Change…" : "Set up…"}
                      </Button>
                    }
                  />
                );
              })}
            </Group>
          )}
        </section>

        <section aria-labelledby="settings-readalong" className="flex flex-col gap-4">
          <SectionHeader id="settings-readalong" title="Read-along" description="How Ribbon pairs a book’s text with its narration." />
          <Group footer="On a computer with a graphics card, Ribbon transcribes a book’s whole narration once, start to end, on this machine, and finds every sentence in the text; a book reads along once that’s done, and opens to read only until then. As a server’s admin, this computer transcribes the server’s books too, and sends each transcript to it, so every device reads them along. Use a whisper.cpp model you already have, or download Ribbon’s (whisper small, about 190 MB, from Hugging Face).">
            {state.transcribing && (
              <Row
                title="Transcribing for the server"
                description={`${state.transcribing.title}: ${Math.floor((100 * state.transcribing.done) / Math.max(1, state.transcribing.total))}% of its narration, then the next book still missing some.`}
              />
            )}
            <Row
              title="Speech model"
              description={state.speech.downloading ? `Downloading… ${state.speech.downloading.total > 0 ? Math.round((state.speech.downloading.done / state.speech.downloading.total) * 100) : 0}%` : state.speech.model ? state.speech.model.split(/[\\/]/).pop() : "None: chapters are paired by length and name."}
              aside={
                <div className="flex items-center gap-1">
                  {state.speech.model ? (
                    <>
                      <Button size="sm" onClick={() => void c.chooseSpeechModel()}>
                        Change…
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => c.setSpeechModel(null)}>
                        Remove
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" onClick={() => void c.chooseSpeechModel()} disabled={!!state.speech.downloading}>
                        Choose file…
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void c.downloadSpeechModel()} disabled={!!state.speech.downloading}>
                        Download
                      </Button>
                    </>
                  )}
                </div>
              }
            />
          </Group>
        </section>

        <section aria-labelledby="settings-online" className="flex flex-col gap-4">
          <SectionHeader id="settings-online" title="Online" description="The only things Ribbon ever asks the internet, each only while it’s on." />
          <Group footer="Sends a book's title and author once, in the background: to Open Library for a description, and, for a book whose chapters are only numbered, to Audible's catalog and Audnexus for the names the publisher gave them. Names go on only when the count and the times match, and undo like any chapter change. Answers are kept beside the book.">
            <Row
              title="Descriptions and chapter names"
              description={state.lookup.running ? `Asking about book ${state.lookup.done + 1} of ${state.lookup.total}…` : `${described.toLocaleString()} of ${state.books.length.toLocaleString()} books have a description.`}
              aside={<Toggle label="Look up descriptions and chapter names online" checked={state.lookup.enabled} onChange={(on) => void c.setLookup(on)} />}
            />
          </Group>
          <Group footer="With your own key, from a ComicVine account, for your own use: Ribbon sends what names a comic (a series’ name, a number, a year, or its page’s address) when you look it up from its details, and for a comic whose file gives its page there. What ComicVine says is kept beside the comic, under your own changes, with a link back to ComicVine. The key stays in Ribbon’s settings on this computer, never beside your books. A server’s comics are looked up by the server, with its own key.">
            <Row
              title="Comics from ComicVine"
              description={state.comicVineKey ? "Your key is set: look a comic up from its details." : "No key: comics in your folders aren’t looked up."}
              aside={
                <>
                  {state.comicVineKey && (
                    <Button size="sm" variant="ghost" onClick={() => void c.setComicVineKey(null)}>
                      Remove
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setKeying(true)}>
                    {state.comicVineKey ? "Change key…" : "Add key…"}
                  </Button>
                </>
              }
            />
          </Group>
          <ComicVineKey open={keying} onClose={() => setKeying(false)} />
          {state.update && (
            <Group footer="Asks Ribbon’s releases on GitHub for a newer version a little after Ribbon starts and every few hours, and downloads it in the background. It installs when you restart Ribbon or close it, never on its own.">
              <Row
                title="New versions of Ribbon"
                description={settingsLine(state.update, __APP_VERSION__, Date.now())}
                aside={
                  <>
                    {state.update.ready && (
                      <Button size="sm" variant="primary" onClick={() => void c.restartToUpdate()}>
                        Restart to update
                      </Button>
                    )}
                    <Toggle label="Look for new versions of Ribbon" checked={state.update.on} onChange={(on) => void c.setUpdateChecks(on)} />
                  </>
                }
              />
            </Group>
          )}
        </section>

        <section aria-labelledby="settings-listening" className="flex flex-col gap-4">
          <SectionHeader id="settings-listening" title="Listening" description="For falling asleep to a book." />
          <Group footer="On a computer, nobody there is nobody touching it: no key, no click, no move of the mouse, anywhere; its screen is asleep or locked by then. Coming back, it offers to go back to where you last were. With a server, it’s the same on every device, and the server’s choice until you make your own. A phone counts with its screen locked, and a TV with nothing pressed.">
            <Row
              title="Still here?"
              description={state.stillHere.minutes > 0 ? `A book that plays on for ${stillHereWords(state.stillHere.minutes)} with nobody there pauses, and asks when you’re back.` : "Never: a book plays on until it ends, or the sleep timer stops it."}
              aside={
                <span className="inline-grid grid-cols-[1fr_--spacing(7)]">
                  <select
                    id="still-here"
                    name="still-here"
                    aria-label="Still here?"
                    value={state.stillHere.minutes}
                    onChange={(e) => void c.setStillHere(Number(e.target.value))}
                    className="col-span-full row-start-1 appearance-none rounded-md bg-raised py-1 pr-7 pl-2.5 text-base/6 text-ink ring-1 ring-line focus-ring sm:text-[0.8125rem]/[1.125rem]"
                  >
                    {/* A server's own choice may be one of none of these: it's offered too. */}
                    {[...new Set([...STILL_HERE_CHOICES, state.stillHere.minutes])].sort((a, b) => a - b).map((m) => (
                      <option key={m} value={m}>
                        {m === 0 ? "Never" : m % 60 === 0 ? `${m / 60} hr` : m === 90 ? "1½ hr" : `${m} min`}
                      </option>
                    ))}
                  </select>
                  <svg viewBox="0 0 8 5" width="8" height="5" fill="none" className="pointer-events-none col-start-2 row-start-1 place-self-center stroke-ink-3" aria-hidden="true">
                    <path d="M.5.5 4 4 7.5.5" />
                  </svg>
                </span>
              }
            />
          </Group>
        </section>

        <section aria-labelledby="settings-history" className="flex flex-col gap-4">
          <SectionHeader id="settings-history" title="History" description="What Ribbon keeps about your listening and reading, in the position log beside your books." />
          <Group footer="Listening and reading both count, on every device. Met, a note says so for a moment, with how many days in a row; the Stats' streak counts the days you met it. With a server, it's the same on every device.">
            <Row
              title="Daily goal"
              description={state.goal.minutes > 0 ? `${state.goal.minutes} minutes a day with your books.` : "Off."}
              aside={
                <span className="inline-grid grid-cols-[1fr_--spacing(7)]">
                  <select
                    id="daily-goal"
                    name="daily-goal"
                    aria-label="Daily goal"
                    value={state.goal.minutes}
                    onChange={(e) => void c.setGoal(Number(e.target.value))}
                    className="col-span-full row-start-1 appearance-none rounded-md bg-raised py-1 pr-7 pl-2.5 text-base/6 text-ink ring-1 ring-line focus-ring sm:text-[0.8125rem]/[1.125rem]"
                  >
                    {GOAL_CHOICES.map((m) => (
                      <option key={m} value={m}>
                        {m === 0 ? "Off" : `${m} min`}
                      </option>
                    ))}
                  </select>
                  <svg viewBox="0 0 8 5" width="8" height="5" fill="none" className="pointer-events-none col-start-2 row-start-1 place-self-center stroke-ink-3" aria-hidden="true">
                    <path d="M.5.5 4 4 7.5.5" />
                  </svg>
                </span>
              }
            />
          </Group>
          <Group footer="Each stretch of listening or reading of thirty seconds or more: when, which book, how long. Turning this off keeps what is there and adds no more. Finished books and your place are always kept.">
            <Row
              title="Keep listening sessions"
              description={`${state.history.sessions.length.toLocaleString()} ${state.history.sessions.length === 1 ? "session" : "sessions"} so far, behind the Stats page.`}
              aside={<Toggle label="Keep listening sessions" checked={state.history.recording} onChange={(on) => void c.setRecordSessions(on)} />}
            />
          </Group>
        </section>

        {homePath && (
          <section aria-labelledby="settings-home" className="flex flex-col gap-4">
            <SectionHeader id="settings-home" title="Ribbon folder" description="The one place Ribbon keeps its own files on this machine: a copy of each library's records, your places, the covers, the books downloaded from servers, and the log. It can move to another disk." />
            <Group>
              <Row
                title={<span className="font-mono text-[0.8125rem]/5 font-normal">{homePath}</span>}
                aside={
                  <>
                    {c.canMoveHome() && (
                      <Button size="sm" onClick={() => void c.chooseHomePlace()}>
                        Move…
                      </Button>
                    )}
                    <Button size="sm" onClick={() => void c.revealHome()}>
                      Show in Explorer
                    </Button>
                    <Menu label="Ribbon folder: more" title="Ribbon folder" items={[{ label: "Reset Ribbon…", onSelect: () => void c.resetHome(), danger: true }]} />
                  </>
                }
              />
            </Group>
            <Group footer="Once a minute while you use Ribbon, a line in the log with how long page turns, opening a book, laying out a chapter and scrolling took. For finding what feels slow; nothing leaves this machine.">
              <Row title="Write speed measurements to the log" aside={<Toggle label="Write speed measurements to the log" checked={state.perfLog} onChange={(on) => void c.setPerfLog(on)} />} />
            </Group>
          </section>
        )}

        <section aria-labelledby="settings-ribbon" className="flex flex-col gap-4">
          <SectionHeader id="settings-ribbon" title="Ribbon" description="What it does from the keyboard, and what changed lately." />
          <Group>
            <Row
              title="Keys"
              description="Every key Ribbon answers to. Press ? anywhere to see them."
              aside={
                <Button size="sm" onClick={showKeys}>
                  Show
                </Button>
              }
            />
            <Row
              title="What’s new"
              description={`What changed in Ribbon ${__APP_VERSION__} and the versions before it.`}
              aside={
                <Button size="sm" onClick={showWhatsNew}>
                  Show
                </Button>
              }
            />
          </Group>
        </section>

        <p className="text-sm/5 text-ink-3 sm:text-[0.8125rem]/5">Ribbon {__APP_VERSION__}. A home for your books, read or heard.</p>
      </div>
    </section>
  );
}

/**
 * The person's own ComicVine key (docs/BOOK-DETAILS.md, section 7, "Where
 * it runs"): typed in here, kept in Ribbon's settings on this computer.
 * The field starts empty, so the key is never shown again once it's set.
 */
function ComicVineKey({ open, onClose }: { open: boolean; onClose: () => void }) {
  const c = useController();
  const [key, setKey] = useState("");
  useEffect(() => {
    if (open) setKey("");
  }, [open]);
  const save = () => void c.setComicVineKey(key).then(onClose);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelId="comicvine-key-title"
      title="Your ComicVine key"
      description="A ComicVine account comes with a key, on ComicVine’s API page, for non-commercial use. Ribbon keeps it on this computer and sends it only to ComicVine."
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!key.trim()} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="px-5 pt-4 pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) save();
        }}
      >
        <label htmlFor="comicvine-key" className="text-sm/5 font-medium text-ink sm:text-[0.8125rem]/5">
          Key
        </label>
        <input
          id="comicvine-key"
          name="comicvine-key"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          className="mt-1 w-full rounded-md bg-raised px-2.5 py-1.5 font-mono text-base/6 text-ink ring-1 ring-line placeholder:text-ink-3 focus:outline-2 focus:-outline-offset-1 focus:outline-place sm:py-1 sm:text-sm/6"
        />
      </form>
    </Dialog>
  );
}
