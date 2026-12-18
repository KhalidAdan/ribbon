# Working on Ribbon

Ribbon is a home for your books, read or heard: a reader and a player for
the EPUBs and audiobooks you own, as files, with one place in every book
and read-along between the two. It runs two ways. The desktop app alone,
Tauri 2 (Rust) with a web UI (React 19, Tailwind 4), is all of Ribbon on one
computer, from your own folders. Add the server (`packages/server/`) and it becomes
the home of the books, the people and their places: the desktop manages the
collection and transcribes, and the iPhone, iPad and Apple TV have a thin
native app (`packages/apple/`), which always needs a server. Start with these, in this
order:

- [docs/NORTHSTAR.md](docs/NORTHSTAR.md): what Ribbon is and refuses to be. Settles most product questions.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it fits together, in diagrams; where to start reading code.
- [docs/READING.md](docs/READING.md): the reader and read-along. [docs/POSITION-FORMAT.md](docs/POSITION-FORMAT.md): the position log.
- [docs/STATE-MACHINES.md](docs/STATE-MACHINES.md): every state machine in Ribbon, written down or not yet, and how to write one. Read it before adding a flag.
- [docs/DESIGN.md](docs/DESIGN.md): the look. [docs/PLAN.md](docs/PLAN.md): how version one was built.
- [docs/COMICS.md](docs/COMICS.md): comics (CBZ, CBR), a third kind of book: the plan, what was decided, and in section 11 the order of the work and what is built. PDFs are section 12, CBRs section 13, panels and the server's MCP section 14.
- [docs/RELEASING.md](docs/RELEASING.md): cutting a release. [docs/MAC.md](docs/MAC.md): macOS and the phone.

## How the owner works

- **Clean, human-readable code.** The owner is a Java and JavaScript
  developer who reads every PR. Match the repository's voice: comments in
  plain English that say why, names a reader understands, classes behind
  clear abstractions (`BookText`, `LayoutEngine`, `AppController`).
- **Measure first.** No speed work without numbers before and after, from
  the built app, at 1x and at 6x CPU slowdown (`npm run e2e -- speed`). PRs
  carry the numbers.
- **One PR per change**, each with what it does, why, and how it was checked.
  A release is the Windows installers and the Mac disk image on GitHub,
  built by the release workflow from a version tag (docs/RELEASING.md), and
  installing waits until Ribbon is closed.
- **Don't ask: do it, then say what was done.** Once a PR's checks pass,
  merge it, cut the release, install it on the owner's devices and update
  the server, without waiting for a yes in chat. Git and the backups undo
  anything: back up the server's database before an update and keep the
  previous image to roll back to. A book playing is no reason to wait; the
  owner reopens it. Afterwards, leave a plain note of what was done, what was
  checked and what went wrong. Changing the server's data by hand (rows
  edited or deleted outside the app) still waits for the owner's yes.
- **Every check before a release** (`npm run e2e` at 1x and 6x): the 0.12.0
  resize regression shipped because nothing covered resizing.
- **Two ways to run it, both real** (docs/NORTHSTAR.md). The desktop alone
  needs no server and keeps working without one, so a desktop change is
  checked both ways: the end-to-end checks run on a folder, and what only
  happens with a server is in `packages/server/test/desktop-on-server.test.ts`, the
  desktop's own controller against a real server. With a server, people and
  places live there, and it prepares each book once.
- **Dependencies point one way.** `@ribbon/core` depends on nothing of Ribbon's; `@ribbon/host-node` on core; the server and the desktop on those. Core has no DOM and no Node, and `npm run typecheck` says so if it does.
- **Thin where you read, whole where you work** (docs/NORTHSTAR.md). The
  iPhone, iPad and Apple TV apps (and Android's, later) need a server and
  only draw and play what it prepares; what they need worked out goes on the
  server, never into a client of its own. The desktop runs on Windows and
  the Mac: new work must not depend on anything only Windows has.

## Hard rules

- **Never write to the owner's real library.** It is a network share;
  reading to measure is fine, writing (`.ribbon/` records, covers, test runs)
  is not. Tests and the e2e checks use a local copy (`.e2e/library`).
- **This repository is public.** No addresses, hostnames or details of the
  owner's machines or network in it.
- **No DRM**, no AAX, no stores, no one else's servers: Ribbon runs on your
  own computer, or a server of your own (docs/NORTHSTAR.md).
- **Never Electron.** The UI is the web in a Tauri shell; native work goes in
  Rust or a Tauri plugin. The one exception is the thin app in `packages/apple/`, in
  SwiftUI, agreed with the owner, that only draws and plays what the server
  prepares: on the Apple TV, which has no web view, and on the iPad and the
  iPhone, by the owner's choice (2026-10-25 and 26), the TV's screens by
  touch. It has no folders of its own and never transcribes. Tauri is the
  whole of Ribbon on the desktop; on the iPhone it retires once the thin app
  is there. The ui.sh skills (Tailwind Labs) are for UI work.
- **Culvert** (the owner's npm packages, `@culvert/stream`, `@culvert/csv`)
  is the plumbing for scans and records: Source, Transform, Sink and `pipe()`,
  not ad-hoc streams.

## Where things are

| | |
| --- | --- |
| `packages/core/` | `@ribbon/core`: pure TypeScript, no DOM or Tauri, which the desktop and the server both run; everything decided here is unit-tested (`packages/core/test/`). It holds the `Host` interface too. |
| `packages/host-node/` | `@ribbon/host-node`: the `Host` on Node, for the server, the tests and the tools. The app's own hosts are in `packages/desktop/src/host/`. |
| `packages/desktop/src/app/controller.ts` | `AppController`: the app's state and every action; its doc comment is the map. |
| `packages/desktop/src/reader/` | The reader: layout in a worker (`layout-engine.ts`), pages, scroll, swipes, snapshots. |
| `packages/core/src/comic/`, `packages/desktop/src/comic/` | Comics (docs/COMICS.md). Core decides what a comic's pages are and their order (`pages.ts`), spreads, the open comic as a state machine (`session.ts`) and the window of pages kept ready (`window.ts`, a Culvert pipe); `ComicView.tsx` is the reader. A host only lists an archive and fetches the entry it is asked for. A PDF is read the same way (docs/COMICS.md, section 12): pdf.js draws its pages, in the web view (`desktop/src/comic/pdf.ts`, `host/pdf-host.ts`) and on Node (`host-node/src/pdf.ts`). |
| `packages/desktop/src/bookcase3d/` | The lamp-lit bookcase in 3D (three.js), made to match the Apple app's: `lamplit-case.ts` is the map, and `packages/desktop/tools/shelf-proof` sets the two side by side. |
| [Lamplit](https://github.com/KhalidAdan/lamplit) | The Apple app's 3D shelves (SceneKit), a Swift package of their own that `packages/apple/project.yml` takes by version; `packages/apple/Ribbon/Bookcase/` is Ribbon's side of it. A change to the shelves is a Lamplit release, then a version here. |
| `packages/desktop/src/player/engine.ts` | Playback: two audio elements, gapless, loudness, MP3s from the exact frame. |
| `packages/desktop/src/ui/` | Everything else on screen. `useAppState(selector)` so a player tick redraws only what shows the time. |
| `packages/desktop/src-tauri/src/` | Rust: the scanner (`scan.rs`, `tags.rs`), EPUBs (`ebook/`: the export), speech (`speech.rs`, the app's commands over `speech/`), MP3 frames (`frames.rs`), a book's audio for Apple's webview (`audio.rs`), comics (`comic.rs`: a CBZ's list at the scan, covers, pages at the `ribboncomic` address; `comic_rar.rs`: the same of a CBR), the Ribbon folder (`home.rs`, and moving it, `home_move.rs`). |
| `packages/desktop/src-tauri/ebook/` | The EPUB parser, a crate of its own: the app uses it, and the server runs it as `ribbon-ebook`. |
| `packages/desktop/src-tauri/cbr/` | The CBR reader, a crate of its own over the `rars` crate (docs/COMICS.md, section 13): the app reads a CBR with it where it sits, and the server and Node run it as `ribbon-cbr`, to list one and to write it out as a CBZ. |
| `packages/desktop/src-tauri/frames/` | The MP3 frame index, a crate of its own: the app's `frames.rs` and the server (`ribbon-frames`) start an MP3 at the exact frame. |
| `packages/desktop/src-tauri/speech/` | Speech (whisper.cpp), a crate of its own: the app's `speech.rs` hears with it on a machine with a graphics card, which transcribes whole books for itself and for a server (#152). |
| `packages/server/` | The server (packages/server/README.md, docs/SERVER.md). `src/mcp.ts` is its MCP: a comic's panels set by an assistant, through `core/src/comic/panels.ts`, the same functions any editor uses (docs/COMICS.md, section 14). |
| `packages/auth/`, `packages/auth-accounts/`, `packages/auth-pocket-id/` | Signing in, apart from Ribbon: the `Identity` a provider answers with and the sessions devices keep; names and passwords the server keeps itself; Pocket ID. The server runs one provider (docs/SERVER.md, section 6). |
| `packages/apple/` | The thin app, in Swift: Ribbon on the Apple TV, the iPad and the iPhone, read-along from the server (packages/apple/README.md). |
| `packages/desktop/tools/` | The CLI, fixtures, screenshots, flows, and the end-to-end checks (`packages/desktop/tools/e2e`). |

## Commands

```bash
npm install
npm run tauri:dev                       # the desktop app, from source
npm test && npm run typecheck           # unit tests and types
npm run test:rust                       # the Rust side
npm run e2e -- --build                  # the end-to-end checks (Windows; packages/desktop/tools/e2e/README.md)
npm run e2e -- speed --slow 6           # the speed report, as a slow machine
npm run tauri build                     # the installers
tools/check-server-image.sh             # the server's Docker image, built and tried
npm run ribbon -- scan <folder>         # the scan, from the command line
cd packages/apple && xcodegen generate  # the Apple app's Xcode project (packages/apple/README.md)
```

`npm run tauri`, `tauri:dev` and `test:rust` go through
`packages/desktop/tools/with-build-env.mjs`, which sets how whisper.cpp is compiled on each
system; a bare `cargo build` on Windows makes a speech side too slow to use.

Environment: `RIBBON_LIBRARY` (a folder to open, or the first argument),
`RIBBON_HOME` (where the Ribbon folder starts out, `%LOCALAPPDATA%\Ribbon` by default; a `moved.txt` there points to where it was moved),
`RIBBON_PROFILE=1` (the measurement build: React's profiler and
`window.__ribbon`), `RIBBON_DEV_LIBRARY` (the browser harness's folder),
`RIBBON_E2E_LIBRARY`, `RIBBON_SCAN_PATH` and `RIBBON_MIN_READ` (the scan
benchmark in `packages/desktop/src-tauri`).

## Lessons that cost hours

- **Per-file round trips are the cost over a share**, not bytes: never open
  or write a file per book on the way to the first paint. Paint from the
  folder walk, then stream tags.
- **Tauri IPC:** a `Channel` message over 8 KB takes a slow fetch path on
  WebView2. Stream with events and keep command replies small.
- **Hidden windows lie about time:** Chromium throttles timers and stops
  `requestAnimationFrame` in a hidden or covered window. Never trust a timing
  from one; anything waiting on a frame needs a timeout. WebKit goes further:
  a few minutes after its window is hidden (a Mac with its screen locked), it
  suspends the page, answers to commands and all, unless the window's
  `backgroundThrottling` is `disabled` (#158).
- **`tauri dev` adds about 3 s** to startup; measure startup on a `tauri build`.
- **The webview guesses MP3 seeks** (VBR without a Xing header lands minutes
  off), and so does Apple's player on the TV: `frames.rs` indexes frames and
  serves MP3s from the exact one, and the server does the same for the TV
  (`?ms=`).
- **WebKit won't play a long .m4b from the asset protocol** (#226): it asks
  for the book's index (`moov`, 7 MB and more, often at the end) in one
  request, and the asset protocol gives a megabyte at most. On the Mac and
  iPhone a book's audio goes through `ribbonaudio:` (`audio.rs`), which gives a
  modest range whole. WebView2 asks again for the rest, so the PC never shows it.
- **Muting the player in a test:** route the engine's gain node to a
  `MediaStreamDestination`; disconnecting it freezes playback.
- **Stacked PRs:** merge without deleting branches until the last is in, or
  GitHub closes the ones stacked on them (docs/RELEASING.md).
- **On Windows, from Git Bash:** a `\\server\share` path is mangled; use
  PowerShell for those. Write code with files rather than shell heredocs,
  which mangle backslashes.
