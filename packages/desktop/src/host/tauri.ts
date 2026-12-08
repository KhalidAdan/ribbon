import { readDir, stat, exists, readFile, writeFile, mkdir, remove, rename } from "@tauri-apps/plugin-fs";
import { renameWithRetry } from "@ribbon/core/retry";
import { Command } from "@tauri-apps/plugin-shell";
import { hostname, platform } from "@tauri-apps/plugin-os";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { channel, type Source } from "@culvert/stream";
import type { DirEntry, FileStat, Host, KnownFile, RunResult, ScannedFile, ScanOutput, ScanProgress, TextFile, Tool } from "@ribbon/core/host";
import { joinPath } from "@ribbon/core/paths";
import type { SourceEntry } from "@ribbon/core/sources";
import { log } from "../app/log";
import type { UpdateSource } from "../app/updates";
import type { HomeMover } from "../app/controller";
import type { HomeMovePlan } from "@ribbon/core/home-move";

const BATCH_EVENT = "ribbon://scan-batch";

/** What the Rust scanner sends: no name or chapters, cover as null when absent. */
type RawFile = Omit<ScannedFile, "name" | "chapters" | "cover"> & { cover: string | null };
interface RawBatch {
  token: string;
  files: RawFile[];
  walked: number;
  done: number;
  sentMs: number;
}

function fromRaw(f: RawFile): ScannedFile {
  return { ...f, name: f.path.slice(f.path.lastIndexOf("/") + 1), cover: f.cover ?? "", chapters: [] };
}

/**
 * Tauri implementation of Host over plugin-fs, plugin-shell, and the
 * Rust scan commands. Every path must be inside a library folder that
 * `allowLibrary` has opened; the Rust side refuses anything else.
 */
export function tauriHost(): Host {
  // iOS starts no processes, so there is no ffmpeg or ffprobe to run (docs/MAC.md, the phone).
  const tools = platform() !== "ios";
  const missing = (tool: Tool): RunResult => ({ code: 127, stdout: "", stderr: `${tool} does not run on this system` });
  return {
    tools,
    async readDir(dir: string): Promise<DirEntry[]> {
      const entries = await readDir(dir);
      return entries.map((e) => ({ name: e.name, isDir: e.isDirectory, isFile: e.isFile }));
    },
    async stat(p: string): Promise<FileStat> {
      const s = await stat(p);
      return { sizeBytes: Number(s.size), mtimeMs: s.mtime ? Math.round(s.mtime.getTime()) : 0, isDir: s.isDirectory };
    },
    exists: (p: string) => exists(p),
    readFile: (p: string) => readFile(p),
    async writeFile(p: string, data: Uint8Array): Promise<void> {
      const tmp = `${p}.${Date.now()}.tmp`;
      await writeFile(tmp, data);
      await renameWithRetry(() => rename(tmp, p));
    },
    async appendFile(p: string, data: Uint8Array): Promise<void> {
      await writeFile(p, data, { append: true, create: true });
    },
    async mkdir(p: string): Promise<void> {
      if (!(await exists(p))) await mkdir(p, { recursive: true });
    },
    async remove(p: string): Promise<void> {
      if (await exists(p)) await remove(p, { recursive: true });
    },
    rename: (from: string, to: string) => rename(from, to),
    run(tool: Tool, args: string[], signal?: AbortSignal): Promise<RunResult> {
      if (!tools) return Promise.resolve(missing(tool));
      return new Promise((resolve) => {
        const cmd = Command.create(tool, args, { encoding: "utf-8" });
        let stdout = "";
        let stderr = "";
        cmd.stdout.on("data", (line: string) => (stdout += line + "\n"));
        cmd.stderr.on("data", (line: string) => (stderr += line + "\n"));
        cmd.on("error", (e: string) => resolve({ code: 127, stdout, stderr: stderr + e }));
        cmd.on("close", (s: { code: number | null }) => resolve({ code: s.code ?? 1, stdout, stderr }));
        cmd
          .spawn()
          .then((child) => {
            signal?.addEventListener("abort", () => child.kill().catch(() => undefined), { once: true });
          })
          .catch((e: unknown) => resolve({ code: 127, stdout, stderr: String(e) }));
      });
    },
    stream(tool: Tool, args: string[], signal?: AbortSignal): Source<string> {
      // The shell plugin pushes lines by event; the channel turns them into
      // a pulled source with backpressure, one write in flight at a time.
      const [writer, source] = channel<string>();
      if (!tools) {
        void writer.close();
        return source;
      }
      let tail = Promise.resolve();
      const then = (step: () => Promise<void>) => {
        tail = tail.then(step).catch(() => undefined);
      };
      const cmd = Command.create(tool, args, { encoding: "utf-8" });
      cmd.stderr.on("data", (line: string) => then(() => writer.write(line)));
      cmd.stdout.on("data", () => undefined);
      cmd.on("error", () => then(() => writer.close()));
      cmd.on("close", () => then(() => writer.close()));
      cmd
        .spawn()
        .then((child) => signal?.addEventListener("abort", () => child.kill().catch(() => undefined), { once: true }))
        .catch(() => then(() => writer.close()));
      return source;
    },
    join: (...parts: string[]) => joinPath(parts),
    deviceName: async () => (await hostname()) ?? "this device",
    async scan(root: string, known: KnownFile[], onProgress?: (p: ScanProgress) => void, onFiles?: (files: ScannedFile[]) => void): Promise<ScanOutput> {
      log.info("scan starting", root, known.length, "known");
      const t0 = performance.now();
      const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      // Every file arrives in a batch, first as found and then as read; the
      // command's reply is only a summary. Insertion order is walk order.
      const files = new Map<string, ScannedFile>();
      let batches = 0;
      let lastBatchAt = t0;
      const unlisten = await listen<RawBatch>(BATCH_EVENT, (e) => {
        const b = e.payload;
        if (b.token !== token) return;
        batches++;
        const arrived = performance.now();
        lastBatchAt = arrived;
        const mapped = b.files.map(fromRaw);
        for (const f of mapped) files.set(f.path, f);
        onProgress?.({ walked: b.walked, done: b.done });
        if (mapped.length > 0) onFiles?.(mapped);
      });
      try {
        const r = await invoke<Omit<ScanOutput, "files">>("scan_library", { root, known, token });
        const now = performance.now();
        log.info(`scan returned ${r.walked} files; rust ${r.elapsedMs} ms, ipc ${Math.round(now - t0)} ms, ${batches} batches, last batch ${Math.round(now - lastBatchAt)} ms before the result`);
        return { ...r, files: [...files.values()] };
      } catch (e) {
        log.error("scan failed", e);
        throw e;
      } finally {
        unlisten();
      }
    },
    readTextDir: (dir: string) => invoke<TextFile[]>("read_text_dir", { dir }),
    extractCover: (src: string, target: string) => invoke<boolean>("extract_cover", { src, target }),
    writeTextFiles: (files) => invoke<void>("write_text_files", { files }),
    catalogSearch: (title, author, region) => invoke<string>("catalog_search", { title, author, region }),
    // ComicVine for the comics in a folder (comicvine.rs): one request at a time, as core's door lets it through.
    comicVineAsk: (key, request) => invoke<{ status: number; body: string }>("comicvine_ask", { key, request }),
    comicVinePicture: (url) => invoke<ArrayBuffer>("comicvine_picture", { url }).then((b) => new Uint8Array(b), () => null),
    comicVineOpen: (url) => invoke<void>("comicvine_open", { url }),
    openEbook: (path) => invoke<string>("ebook_open", { path }),
    comicEntries: (path) => invoke<{ name: string; size?: number; packed?: number }[]>("comic_entries", { path }),
    comicCover: (path, entry, target, width) => invoke<boolean>("comic_cover", { path, entry, target, width }),
    // Hearing decodes the audio with ffmpeg, which a phone hasn't: it never hears, and reads along from a server's transcript (#152).
    ...(tools
      ? {
          speechOpenings: (model: string, clips: { path: string; startMs: number }[], seconds: number, language: string | null) => invoke<(string | null)[]>("speech_openings", { model, clips, seconds, language }),
          speechTranscribe: (model: string, clips: { path: string; startMs: number }[], seconds: number, language: string | null, gentle?: boolean) =>
            invoke<({ startMs: number; endMs: number; words: string; wordMs?: number[] }[] | null)[]>("speech_transcribe", { model, clips, seconds, language, gentle: gentle ?? false }),
          stayAwake: (on: boolean) => invoke<void>("stay_awake", { on }),
        }
      : {}),
    // Still here? (core/still-here.ts): how long since anyone touched the computer, null where it can't say.
    idleMs: () => invoke<number | null>("idle_ms"),
    audioPrepare: (paths) => invoke<void>("audio_prepare", { paths }),
    async exportEbook(plan, onProgress) {
      const unlisten = await listen<{ done: number; total: number }>("ribbon://export-progress", (e) => onProgress(e.payload.done, e.payload.total));
      try {
        return await invoke<string>("ebook_export", { plan });
      } finally {
        unlisten();
      }
    },
    async downloadSpeechModel(onProgress) {
      const unlisten = await listen<{ done: number; total: number }>("ribbon://model-progress", (e) => onProgress(e.payload.done, e.payload.total));
      try {
        return await invoke<string>("speech_download_model");
      } finally {
        unlisten();
      }
    },
    speechModelOk: (path) => invoke<boolean>("speech_model_ok", { path }),
    async serverDownload(url, token, target, size, onProgress) {
      const unlisten = await listen<{ target: string; done: number; total: number }>("ribbon://download-progress", (e) => {
        if (e.payload.target === target) onProgress(e.payload.done, e.payload.total);
      });
      try {
        await invoke("server_download", { url, token, target, size });
      } finally {
        unlisten();
      }
    },
    freeSpace: (path) => invoke<number>("server_free_space", { path }),
    recordsMirror: {
      read: (root) => invoke<{ dir: string; library: string; files: string; positions: string | null; covers: string[] } | null>("mirror_read", { root }),
      write: (root, parts) => invoke<void>("mirror_write", { root, library: parts.library ?? null, files: parts.files ?? null, positions: parts.positions ?? null }),
      covers: (root, covers) => invoke<string[]>("mirror_covers", { root, covers }),
    },
  };
}

/**
 * Signing in to a server in the system browser (src-tauri/src/sign_in.rs):
 * the app listens on a port of this computer, opens the address there, and
 * hears what the browser comes back carrying.
 */
export const tauriBrowserSignIn = {
  wait: (start: string) => invoke<Record<string, string>>("server_browser_sign_in", { start }),
  cancel: () => void invoke("server_browser_sign_in_cancel"),
};

/** Widen the scoped filesystem and asset protocol to a library folder. */
export function allowLibrary(path: string): Promise<void> {
  return invoke("allow_library", { path });
}

/** A URL the webview can stream a file from, with range support. */
export function fileUrl(absPath: string): string {
  return convertFileSrc(absPath);
}

/**
 * A URL for an MP3 that begins at the frame where `ms` falls, so a player
 * starts it exactly there (frames.rs): the webview's own seek in an MP3
 * with no seek table guesses by bitrate. The protocol's address differs by
 * system (`http://ribbonmp3.localhost/` on Windows and Android,
 * `ribbonmp3://localhost/` on Apple's), so Tauri makes it, as for `fileUrl`.
 */
export function exactAudioUrl(absPath: string, ms: number): string {
  return `${convertFileSrc("", "ribbonmp3")}?path=${encodeURIComponent(absPath)}&ms=${Math.max(0, Math.round(ms))}`;
}

/**
 * A URL the player streams a book's audio file from, served by Ribbon
 * (audio.rs). Apple's webview won't play a long .m4b through `fileUrl`:
 * it asks for the book's index in one request, several megabytes, and the
 * asset protocol gives a megabyte at most (#226). From here it gets it whole.
 */
export function audioUrl(absPath: string): string {
  return `${convertFileSrc("", "ribbonaudio")}?path=${encodeURIComponent(absPath)}`;
}

/**
 * A URL for one page of a comic, read out of its archive by Ribbon
 * (comic.rs): a picture is far too large to bring through a command.
 * `version` names the file as it is now (its size and date), so a comic
 * replaced by another of the same name is never drawn from the cache.
 * `small` asks for the page's small picture, made once and kept in
 * Ribbon's own folder (comic_small.rs).
 */
export function comicPageUrl(absPath: string, entry: string, version: string, small = false): string {
  return `${convertFileSrc("", "ribboncomic")}?path=${encodeURIComponent(absPath)}&entry=${encodeURIComponent(entry)}&v=${encodeURIComponent(version)}${small ? "&small=1" : ""}`;
}

/**
 * Keep a PDF's page drawn small, which only the web view can draw
 * (comic_small.rs). The picture goes as the request's bytes, not as JSON
 * numbers, and the file and the page as its headers.
 */
export function keepSmallPage(absPath: string, entry: string, jpeg: Uint8Array): Promise<void> {
  return invoke("comic_small_keep", jpeg, { headers: { path: encodeURIComponent(absPath), entry: encodeURIComponent(entry) } });
}

/** Milliseconds since the Rust process started. */
export function uptimeMs(): Promise<number> {
  return invoke<number>("uptime_ms");
}

/** A library folder given on the command line or in RIBBON_LIBRARY, if any. */
export function envLibrary(): Promise<string | null> {
  return invoke<string | null>("env_library");
}

/**
 * On iOS, folders are chosen with Ribbon's own picker and read only while iOS
 * keeps their access open (packages/desktop/src-tauri/plugins/folders): the dialog plugin has
 * no folder picker there.
 */
export const onIos = (): boolean => platform() === "ios";
/** Apple's webview, WebKit: the Mac's and the iPhone's. */
export const onApple = (): boolean => platform() === "macos" || platform() === "ios";

/** iOS: choose a folder of books, opened in place and remembered; null when the picker is cancelled. */
export function pickFolderOnIos(): Promise<string | null> {
  return invoke<string | null>("plugin:folders|pick");
}

/** iOS: open the remembered folders again, before anything reads them; those somewhere else now, or out of reach (`now` null). */
export function restoreFoldersOnIos(): Promise<{ was: string; now: string | null }[]> {
  return invoke<{ was: string; now: string | null }[]>("plugin:folders|restore");
}

/** iOS: the folders still in the library; the others are let go. */
export function keepFoldersOnIos(paths: string[]): Promise<void> {
  return invoke<void>("plugin:folders|keep", { paths });
}

export interface HomeInfo {
  path: string;
  /** Libraries opened on this machine, most recent first. */
  libraries: { root: string; lastOpened: string }[];
}

/** The Ribbon folder and the registry of libraries in it. */
export function homeInfo(): Promise<HomeInfo> {
  return invoke<HomeInfo>("home_info");
}

export function rememberLibrary(root: string): Promise<void> {
  return invoke<void>("remember_library", { root });
}

export function forgetLibrary(root: string): Promise<void> {
  return invoke<void>("forget_library", { root });
}

/** The folders the library is populated from, in the order they were added. */
export function sourcesRead(): Promise<SourceEntry[]> {
  return invoke<SourceEntry[]>("sources_read");
}

export function sourcesWrite(sources: SourceEntry[]): Promise<void> {
  return invoke<void>("sources_write", { sources });
}

export function revealHome(): Promise<void> {
  return invoke<void>("reveal_home");
}

export function resetHome(): Promise<void> {
  return invoke<void>("reset_home");
}

/**
 * Moving the Ribbon folder to another place on this computer (home_move.rs),
 * where Ribbon can start itself again after: Windows and the Mac.
 */
export function tauriHomeMove(): HomeMover | undefined {
  const os = platform();
  if (os !== "windows" && os !== "macos") return undefined;
  return {
    async pick() {
      const picked = await openDialog({ directory: true, multiple: false, title: "Move the Ribbon folder to…" });
      return typeof picked === "string" ? picked : null;
    },
    check: (picked) => invoke<Omit<HomeMovePlan, "picked">>("home_move_check", { picked }),
    async run(picked, onProgress) {
      const unlisten = await listen<{ done: number; total: number }>("ribbon://home-move", (e) => onProgress(e.payload.done, e.payload.total));
      try {
        await invoke("home_move", { picked });
      } finally {
        unlisten();
      }
    },
    restart: () => relaunch(),
  };
}

/** App-level settings, a JSON object in the Ribbon folder. */
export function appSettingsRead(): Promise<Record<string, unknown>> {
  return invoke<Record<string, unknown>>("app_settings_read");
}

export function appSettingsWrite(settings: Record<string, unknown>): Promise<void> {
  return invoke<void>("app_settings_write", { settings });
}

/**
 * Ribbon's own Quit (Cmd-Q on a Mac, packages/desktop/src-tauri/src/quit.rs) asks the page
 * first, so quitting while transcribing can be asked about (#158): `asked`
 * runs on each, and resolves to whether to quit. The page says it heard at
 * once; a page that doesn't answer is quit regardless.
 */
export async function onQuitAsked(asked: () => Promise<boolean>): Promise<() => void> {
  return listen("ribbon://quit", () => {
    void invoke("quit_heard").then(async () => {
      if (await asked().catch(() => true)) await invoke("quit");
    });
  });
}

/**
 * The computer sleeping and waking (packages/desktop/src-tauri/src/system_sleep.rs):
 * `sleeping` runs just before each sleep, `woke` after each wake. Resolves to a
 * way to stop listening.
 */
export async function onSleepAndWake(sleeping: () => void, woke: () => void): Promise<() => void> {
  const offs = await Promise.all([listen("ribbon://going-to-sleep", () => sleeping()), listen("ribbon://woke", () => woke())]);
  return () => offs.forEach((off) => off());
}

/** How long asking GitHub for latest.json may take, and fetching the new version, before either counts as failed. */
const CHECK_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

/**
 * New versions of Ribbon from its GitHub releases, through Tauri's updater
 * (app/updates.ts): on Windows and the Mac, where the release has an
 * installer for it. A phone updates from its store, and has no updater.
 */
export function tauriUpdates(): UpdateSource | undefined {
  const os = platform();
  if (os !== "windows" && os !== "macos") return undefined;
  return {
    async check() {
      const found = await check({ timeout: CHECK_TIMEOUT_MS });
      if (!found) return null;
      return {
        version: found.version,
        download: () => found.download(undefined, { timeout: DOWNLOAD_TIMEOUT_MS }),
        async install(restart) {
          // Windows: the installer takes over from here and Ribbon ends, starting again after only if asked to.
          await found.install({ restartAfterInstall: restart });
          // The Mac: the new version is in place of this one, and starts when this one does again.
          if (restart) await relaunch();
        },
        forget: () => found.close(),
      };
    },
  };
}
