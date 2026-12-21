# The Ribbon server

**The design for Ribbon's server, agreed on 2026-10-22 and built.** The
server is optional: the desktop app runs alone from your folders, and you add
a server for the Apple apps and for other people (NORTHSTAR.md). How to run
one is in [packages/server/README.md](../packages/server/README.md). Section 2 lists what was
decided; the one question still open is in section 13.

## 1. Why a server

The desktop keeps the library in folders and everything Ribbon learns in
`.ribbon/` beside the books, with no account and no service. That works for
one person on computers that can write to the folder. It stops working on
every other device:

- **Phones can't prepare books.** iOS runs no ffmpeg, so a phone can't read
  an audiobook's chapters, and it can't transcribe the narration. It relies
  on a computer having done that beside the book first.
- **Phones and shares don't write well.** The iPhone's Files app reaches the
  owner's Samba share read-only. The Mac reaches it but every rename fails
  ("Device error"), so what it learns is lost. One book, Master of Rites,
  ended up paired as one chapter on both.
- **The Apple TV is coming,** and tvOS has no web view: it needs a native
  client talking to something.
- **More than one person.** The owner's brothers want the read-along. Ribbon
  serves one person per app; nobody can keep their own place in a shared
  library.

A server fixes all four at the root: one machine prepares each book once,
keeps everyone's place, and every device, desktop, phone or TV, uses the
finished result.

## 2. What was decided

| Question | Decision |
| --- | --- |
| Use Audiobookshelf as the server, or build Ribbon's own? | **Ribbon's own server**, a Node package anyone can run on a machine of their own. |
| Read the books where they are, or copy them in? | **Copy them onto the server** when a folder is added. |
| A book that's already on the server? | **Never added again.** |
| Files or a database? | **Files for the books; SQLite for everything else**, each person's places included (they come back as a file in the position-log format whenever asked). Decided again on 2026-10-22, after keeping places as files on the server and copying them onto every device proved the fiddly part. |
| How do people sign in? | **Usernames and passwords, with [Better Auth](https://better-auth.com).** Since November 2026 that is one of two providers behind one interface; the other is [Pocket ID](https://pocket-id.org) (section 6). |
| Who brings people in? | **The admin invites them.** |
| Hosting, privacy, HTTPS? | **The host's business.** The server doesn't depend on Tailscale or any network; the owner runs his behind Tailscale so it isn't on the open internet. |
| Streaming, or keeping books on the device? | **Download before playing** on desktops and phones. The Apple TV streams (section 8). |
| A device running out of space? | **Check before every download, and let the person choose** what to remove, or not to download. Nothing is removed on its own. |
| While a book is being prepared? | **Only what's exact is offered** (section 9): listening and reading never wait; moving between them goes by chapter until the narration is transcribed, then by sentence. |
| Which clients first? | **The desktop app (Windows and Mac) and the iPhone.** |
| What works first? | **Everyone listens with their own place** (section 12). |
| The web framework | **Fastify.** |
| NORTHSTAR | **"Not someone else's service", "Your place is yours", "Start alone, add a server when you want one"**, now in [NORTHSTAR.md](NORTHSTAR.md) in place of "Not a server" and "Nothing to sign in to". |
| Above all | **Fast, with no pop-in or layout shift** (section 7), and HTTP caching used wherever it helps. |

The owner's first server is his old T2 MacBook. Nothing in the design
depends on it.

## 3. The big picture

```mermaid
flowchart LR
  subgraph Server["Ribbon server (a Node package, on any machine)"]
    API["HTTP API<br/>books · files · covers · places · accounts"]
    Admin["Admin pages<br/>invite people · add a folder · jobs"]
    Jobs["Jobs<br/>import · chapters · covers · transcribe<br/>(later: read-along EPUB)"]
    Core["packages/core/src/<br/>the same logic the apps run"]
    Tools["Rust tools<br/>scan · frames · EPUB · whisper"]
    Files[("Files<br/>books · each person's places")]
    DB[("SQLite<br/>accounts · sessions · invites<br/>book index · jobs")]
  end
  Desktop["Ribbon on the desktop"] -- HTTPS --> API
  Phone["Ribbon on the iPhone"] -- HTTPS --> API
  TV["Ribbon on the Apple TV<br/>(native, packages/apple/)"] -- HTTPS --> API
  Browser["The admin, in a browser"] --> Admin
  API --> Core & Files & DB
  Jobs --> Core & Tools & Files & DB
  Folder["A folder of books<br/>(a disk, a NAS)"] -- "Add a folder: copy in" --> Jobs
```

## 4. Built from what Ribbon already is

Most of what the server needs exists, because Ribbon was layered for it
([ARCHITECTURE.md](ARCHITECTURE.md), section 1):

- **`packages/core/src/`** is pure TypeScript with no files or app in it. Scanning
  books into a library, chapters, the position log and its merge, pairing
  text with audio, read-along's alignment: the server runs the same code the
  apps do, so a book is prepared the same way everywhere.
- **`packages/host-node/src/node.ts`** is a `Host` for Node already: the tests and the
  command line (`npm run ribbon -- scan`) run the scanner on it today.
- **The Rust side** does the per-file work (tags, MP3 frame indexes, EPUB
  models, whisper). The server calls it as a command-line tool built from
  the same crate, the way the dev harness already runs `ebook_json`. Built
  for EPUBs: `ribbon-ebook` (packages/desktop/src-tauri/ebook), for read-along on the TV.
- **The position log** ([POSITION-FORMAT.md](POSITION-FORMAT.md)) was made
  for devices that are often offline: each device appends to its own log,
  and merging needs no referee. The server keeps one set of logs per person
  and merges them with the same code. A phone that listened on a plane sends
  what it appended when it's back; nothing can conflict.

So the server is **a Node package in this repository** (`packages/server/`), on
**Fastify**, sharing `packages/core/src/` with the apps. Speed comes from where the
work runs as much as from the framework: answering requests and sending
files is quick in Node, and anything heavy (probing, indexing, transcribing)
runs in the Rust tools as a job, never while someone waits on a request.

## 5. What the server keeps

**Files** for the books themselves. **SQLite** for the rest: who can sign
in, which devices, what books exist and how to find them fast, the jobs, and
each person's places. A person's places are the position log
([POSITION-FORMAT.md](POSITION-FORMAT.md)), one row per record a device
appended, kept once however often a retry sends it, and `GET
/api/places/export` hands the whole log back as a file in that format:
readable, and easy to take away.

```text
<server data>/                      wherever the host puts it
  ribbon.db                         SQLite: Better Auth's people and sessions,
                                    invites, the book index, cover sizes and
                                    colours, jobs, each person's places, and
                                    every book's sentences, for search
  books/<book-id>/
    audio files                     copied in, never changed
    book.epub                       copied in, if the book has one
    book.cbz                        a comic, copied in, never changed (COMICS.md); a CBR is written out as one
    book.pdf                        a PDF, read as a comic is; its pages drawn into pages/
    covers/                         the cover at each size the apps draw it
    records/                        chapters, corrections, pairing, frames,
                                    heard, aligned: what .ribbon/ holds today
  people/<id>/
    settings.json                   speed per book, reading settings
  logs/server.log
```

**Copying in** (decided): adding a folder copies its books into `books/`.
The server then writes only to its own disk, so nothing depends on a share
accepting writes, and the books stay put when the NAS is away. The cost is
disk space; the host chooses where the data folder lives.

**A book's own folder** (decided): a folder is read as a library, so audio
files loose at its top are each a book, as they are at the top of anyone's
shelf. A book in thirty files, its folder added by itself, would be thirty
books. So the admin can add a folder as one book ("Add a book" in the
desktop's settings, `POST /api/library/import-book`): the server reads it from the
folder it's in, as it would if that folder had been added, and walks only
the book's folder in it (`one-book.ts`). Added again, it's found already
there, and given the EPUB beside it if it came without one. It has an address
of its own so that a desktop asking a server from before it is told there's
no such address, rather than getting a book for every file.

**Never twice** (decided): before copying a book, the server looks it up in
the book index by what identifies it: its identifiers (ISBN, ASIN) when it
has them, else a fingerprint of its audio files (their sizes and a hash of
each file's first and last megabyte), and for an EPUB, its package
identifier and a hash. A book already there is skipped and reported as
such. An EPUB found later for an audiobook already on the server joins it
when its folder is added again (`importer.ts`, `addEbook`): copied in as
`book.epub`, the book listed with it, and every device told (`books`
event), so it's filled in, searched and transcribed like a book that came
with its EPUB. A device that downloaded the audiobook before brings the
EPUB down beside it. A book that has an EPUB keeps the one it has.

## 6. Accounts

Signing in is three parts that don't know about one another
(`packages/server/src/auth.ts`):

- **A provider proves who someone is**, and nothing more. It answers with
  an `Identity` (`packages/auth/src/identity.ts`): the provider's own id for
  the person, which never changes, their username, the name to show, and a
  picture, an email and groups when it has them. A server runs one:
  - **accounts the server keeps itself** (`packages/auth-accounts`), a name
    and a password each, the default. They are
    [Better Auth](https://better-auth.com)'s tables and its scrypt hashing,
    and nothing else of it. **The admin invites people**: an invite is a
    link with a one-time code, good for a few days, where the person picks
    their name and password.
  - **[Pocket ID](https://pocket-id.org)** (`packages/auth-pocket-id`), a
    passkey provider run beside the server. The server is one of its
    clients; who may come in is decided there, and Ribbon has no passwords
    and no invites.
- **People are Ribbon's own** (`People`). A person is whoever a provider says
  they are; their role (admin or not) is Ribbon's to give, and their places,
  goals and devices are kept against the person, never the provider. Their
  name and picture follow what their sign-in last said.
- **Devices are sessions** (`packages/auth/src/sessions.ts`). Signing in on a
  device starts a long-lived session for it, named for the device ("Ribbon
  on Khalid's iPhone"): a token the app sends in a header, and a cookie for
  a player that can't. A phone stays signed in: a session lasts a year from
  the last day it was used. Sessions are the same whichever provider signed
  the person in.

**The apps talk only to the server**, so they work the same with either
provider (`packages/server/src/sign-in-routes.ts`). An app asks how this
server signs people in, and then:

```mermaid
sequenceDiagram
    participant App
    participant Browser
    participant Server as Ribbon server
    participant Provider as Pocket ID
    App->>Server: GET /api/sign-in
    Server-->>App: "browser"
    App->>Browser: open /sign-in/start (where to come back, a hash of a secret)
    Browser->>Server: GET /sign-in/start
    Server-->>Browser: on to Pocket ID
    Browser->>Provider: sign in with a passkey
    Provider-->>Browser: back to /sign-in/callback
    Browser->>Server: GET /sign-in/callback
    Server->>Provider: trade the code, check the signed answer
    Server-->>Browser: on to the app, with a one-time code
    Browser->>App: the code
    App->>Server: POST /api/sign-in/finish (the code, the secret)
    Server-->>App: a session
```

With the server's own accounts the app shows a form instead and posts the
name and password. A TV, with either, shows a short code: someone opens
`/link` on their phone, signs in there, and the TV, which has been asking
every few seconds, gets its session. Coming back from Pocket ID signed in
isn't taken as a yes: the page asks whether the device showing that code is
theirs, since a link someone else made would otherwise sign a stranger's
device in as them.

**Changing a server to Pocket ID** keeps everyone's places. The people who
had accounts are still people; `npm run link -- <person> <Pocket ID
username>` says who each will sign in as, and their first sign-in there is
theirs (packages/server/README.md, "Signing in with Pocket ID").

- **HTTPS is the host's job.** The server speaks plain HTTP and expects to sit
  behind whatever the host uses: a reverse proxy such as Caddy, Tailscale
  Serve, a tunnel. It refuses passwords over plain HTTP from anywhere but the
  same machine, and the iPhone requires HTTPS anyway (App Transport
  Security), so a server reached from a phone has to have it.
- **Download links:** a download is a plain link with a short-lived signed
  token in it, so the OS's own downloader can fetch it without the app's
  sign-in header.

## 7. Fast, with no pop-in

The rule: **nothing on screen moves or appears late because of the server.**

- **The whole library in one request**, with what the shelf needs to lay
  itself out: each book's cover aspect ratio and its dominant colour (Ribbon
  already takes a tint from each cover). The shelf is drawn at its final size
  and tinted before any image arrives, so covers fade in where they belong
  instead of shifting the page. Each cover's cloth comes with it too (`cloth`):
  the colour its book is bound in on the bookcase, chosen on the server from
  the picture, so a bookcase stands every spine in its own colour without
  fetching one cover. The only cover a bookcase fetches is the one of the book
  in hand.
- **Covers made once, at the sizes the apps draw them**, on the server, at 1x,
  2x and 3x. Their URLs carry a hash of the picture, so they never change and
  are sent with `Cache-Control: immutable`.
- **Covers kept on each device.** The desktop already mirrors covers locally
  (`mirror/covers`). Every app keeps them on disk, so from the second launch
  on, every cover is drawn from the device.
- **The library list is cached on the device too**, and drawn at once on
  launch; the server answers "nothing changed" in a few milliseconds, or
  sends only what did.
- **What changes often never rides with what doesn't.** Titles, covers,
  chapters and the rest change when a book is added or edited; places,
  progress and "finished" change every few seconds while someone listens.
  So places have their own request, and nothing about where anyone is goes
  into the library, a book's details or its records. Those answers stay the
  same for days and are almost always a `304`; progress on the shelf is
  worked out on the device from the places it already has.
- **Changes are pushed** (server-sent events): a book added, your place moved
  on another device. No polling.
- **No waiting on work.** Importing, probing, covers and (later) transcribing
  are jobs that run in the background; a request only ever reads what's
  already made.

**HTTP caching, wherever it helps:**

| What | Headers | So that |
| --- | --- | --- |
| Covers | `Cache-Control: private, max-age=31536000, immutable`, a hash in the URL | A cover is fetched once per device, ever. A new picture is a new URL. |
| The library, a book's details, its records | `ETag`, `Cache-Control: private, no-cache`; the app sends `If-None-Match` | The device asks every time and almost always gets `304 Not Modified`, with no body. |
| A book's files (audio, EPUB) | `ETag` and `Last-Modified` (files never change once copied in), `Accept-Ranges: bytes`; the app resumes with `Range` and `If-Range` | A download that stopped carries on from where it was, and starts over only if the file really changed. |
| Your places | `GET /api/places?after=` with the last record this device has | Only new records travel, never the whole log. |
| JSON answers | Compressed (Brotli or gzip, as the app accepts) | The library list for thousands of books stays small. |

`private` keeps anything behind a sign-in out of shared caches; a proxy in
front of the server never stores one person's answers for another.

## 8. Getting books onto devices

**Desktops and phones: download before playing** (decided). Opening a book
for the first time downloads it to the device: its audio, its EPUB, its
records and its covers, with progress on the cover. It plays and reads from
the device from then on, so listening never depends on the network, in the
car or on a plane.

- **The app's player needs no change for this:** a downloaded book is files on
  the device, played as a folder's books are today, exact MP3 seeking
  included.
- **Downloads go on in the background** where the system allows it. On the
  iPhone that needs a native download (iOS's background transfers), not the
  web view's: work for milestone 1.
- **Space, checked before every download** (decided). The app compares the
  book's size (the server knows it) with the space free on the device,
  leaving a margin. With enough room, the download starts. Without it,
  nothing is removed on its own: the app says how much is needed and lists
  the books already on the device with their sizes, finished ones first,
  and the person picks which to remove, or not to download. "Remove from this
  device" is on every downloaded book too. Places and bookmarks stay on the
  server either way. Reading the free space needs a small native call on each
  system (Rust on the desktop, the iOS storage API on the phone).
- **Places and bookmarks always sync**, whatever is downloaded.

**The Apple TV streams.** tvOS gives an app almost no lasting storage, only
caches the system may clear at any time, so a TV can't keep a book. It
streams the audio from the server, with Range requests, and keeps covers in
its cache. Apple's player can't send a sign-in header, so it sends the
session's cookie. It never seeks in an MP3: it seeks one with no seek table
by its average bitrate, minutes off in a long VBR book. It asks for the file
`?ms=` the moment instead, and the server sends it from that moment's frame
(`ribbon-frames`, the app's own `frames.rs` index), to play from its own 0.

Built (packages/apple/README.md): the TV can neither parse an EPUB nor pair it with the
narration, so the server does both, once, with the apps' own code (the
`ribbon-ebook` command and `packages/core/src/reading/`), and hands it the book's
paragraphs with when each sentence is read. It keeps no position log either:
it asks the server where the person is in a book, as a sentence, and tells it
where it is as it plays; the server writes that into the TV's log as any app
would. Its bookmarks are whole sentences, which the server writes as the
desktop writes words selected in its reader (POSITION-FORMAT.md, section 3.4),
so they're one bookmark with the desktop's, on every device. Its listening
counts as the desktop's does: each stretch opens a listen-through as it
starts and is kept as a session as it ends (unless the person turned
sessions off on the TV), and a book played to its end closes its
listen-through, which is how the TV's end of a book knows when it was
started and how long it took on every device. Its screen of passages, while
a book is paused, is every bookmark's words from every book.

## 9. From added to ready

A book becomes usable in stages, and **each stage offers only what it makes
exact** (decided). Nothing is guessed silently: what isn't exact yet isn't
offered, and the book says what it's waiting for.

| Stage (on the server) | How long | Listen | Read | Move between them |
| --- | --- | --- | --- | --- |
| Copied in, chapters read, covers made | minutes | yes | | |
| EPUB parsed | seconds | yes | yes | |
| Text paired with audio, by chapter | seconds | yes | yes | |
| Narration transcribed whole, by a computer with a graphics card | under an hour a book | yes | yes | **any sentence, with the highlight** |

- **Listening and reading never wait for read-along.** A book can be
  listened to as soon as its audio is in, and read as soon as its EPUB is.
- **Read-along waits for the whole transcript** (#152). Until a book's
  narration is transcribed whole, every device opens it to read only, at
  the person's place: no sentence marked, no pages following the narrator,
  no "Listen from here". A guess by chapter is never shown as the
  sentence being read. A book with its own Media Overlay reads along at
  once.
- **Transcribed,** everything read-along does is offered.
- **The book says where it stands** as it opens on the TV: "Reading only
  for now: read-along comes once the narration is transcribed, 34% so
  far".
- **Devices catch up on their own.** A book downloaded at an earlier stage
  gets the rest when it's ready: the server pushes an event, and the device
  fetches only the new records (the transcript, the pairing), which are
  small.
- **Transcribed by a computer with a graphics card, one transcript a book**
  (#152). The server transcribes nothing: its processor is too slow (on a
  4-core virtual machine, 0.8 times as fast as the book plays with whisper
  base, 0.22 with small), and two machines writing one transcript is how a
  failure stayed in one through deleting the book and adding it again. The
  admin's Mac or PC, signed in as the admin with a speech model, works
  through the books still missing minutes (`GET /api/library/transcripts`),
  one at a time, while Ribbon is open: it downloads a book it hasn't for the
  while, transcribes it start to end (packages/desktop/src/app/transcribing.ts, whisper small
  with each word's time), and sends it whole (`PUT
  /api/books/:id/transcript`), kept in place of what the book had. One that
  isn't whole is refused, and a piece of one is never taken. It's placed
  in the book's text by what was said in it as it comes in, and each one
  kept before is placed once when the server starts
  (`packages/server/src/library/place.ts`, READING.md, #163). Each minute
  says which model heard it, and only those count: one from before that
  was heard the old way, perhaps by the server's processor, perhaps a clip
  that failed (#152), so it's heard again. A transcript in a
  folder's records isn't carried in. What was heard at chapter starts
  still comes from devices (`POST /api/books/:id/records/heard`), merged.
- **A book's files are kept in the order they play in**, worked out when
  it's added (core's `orderFiles`). When the way that's worked out changes,
  a book added before is put in the new order once, when the server starts,
  and what's kept by its clock goes with its files: its chapters, silences
  and transcript, so nothing is transcribed again
  (`packages/server/src/library/file-order.ts`, #330). A person's place in
  it is in their devices' logs, and isn't moved.
- **What a book came without is filled in** from its own files, as a job
  after it's added, and when the server starts for books added before
  (`packages/server/src/library/hydrate.ts`). Its description is its EPUB's
  (`dc:description`), when it has none. Chapters its files only number
  ("Chapter 1" to "Chapter 37", the credits counted among them) are named
  from the EPUB's contents by the pairing (READING.md, section 6), and
  named again when what they came from changes: a transcript coming in
  confirms more of them. Nothing is looked up anywhere else, and nothing set
  by hand is replaced: a description is filled in only where there's none,
  and a book with a chapter named by hand keeps all its names. `book.json`
  says what was filled in (`filled`). A device that downloads the book gets
  the names after the hand corrections, as the one corrections record it
  keeps beside the book; the TV gets the chapters named.
- **A comic is looked up on ComicVine** only on a server whose owner set
  a key of their own (`RIBBON_COMICVINE_KEY`; BOOK-DETAILS.md, section 7).
  Unset, the server asks no one. Set, the admin can look a comic up from
  the desktop's edit form, and a comic whose ComicInfo.xml names its
  issue's page on ComicVine (`Web`) is matched to that issue by itself, in
  the background, one comic at a time, after a folder is added and when
  the server starts (`packages/server/src/library/comic-match.ts`). It
  never searches without a person. What ComicVine says is kept with the
  comic (`book_match`) as a layer between what its files say and a
  person's edits, which always win; forgetting the match takes the layer
  away whole, and the server doesn't match that comic by itself again.
  Every request is the server's: one at a time, a second and a half after
  the last answer, a person's before the background's, no more than 180
  to each of ComicVine's resources an hour, and answers kept for a day
  (`comicvine_cache`; `packages/server/src/library/comicvine.ts`). Only
  what names a comic goes out: a series' name, a number, a year, or a
  ComicVine address.
- **A book whose text and audio don't pair** (a different edition, a missing
  chapter) is flagged on the admin pages for a person to fix. It's never
  offered as read-along on a guess.
- **Read-along can be turned off for a book** that will never read along
  (READING.md, section 6), by the admin, in the desktop's edit form. It's
  one of the book's edits (`readAlong: "off"`, `PUT /api/books/:id/edits`),
  so it's kept and listed as they are, and the last one sent stands. While
  it's off, the read-along every device is given says so (`ready` false,
  `off` true) and marks no sentence, so the iPhone, the iPad and the TV
  open the book to read only and say read-along is off for it; the book is
  left out of the list the admin's computer transcribes from (`GET
  /api/library/transcripts`); and the admin's list has it last, as `off`.
  Nothing is deleted: a transcript it has is kept, one sent meanwhile is
  kept too, and turned back on, the book reads along from it at once.
- **No book stays by chapter unnoticed** (built). A read-along reads by
  sentence when no stretch of narration goes unmarked for more than a
  minute, as it's felt while listening (#163): a stretch with nothing
  marked counts only where the transcript shows the narrator speaking, so
  credits, music and pages nobody reads don't (`readsBySentence`,
  packages/core/src/reading/readalong.ts). Otherwise the TV says how long it drops
  out for as the book opens. Without a transcript, it's the share of
  sentences placed, at least 90% (`BY_SENTENCE`).
  The server keeps where each book stands as it makes its read-along, and
  lists every book for the admin, the ones that need a person first
  (`GET /api/library/readalong`, `stateOf` in
  packages/server/src/library/readalong.ts):
  - flagged: transcribed whole, and still not to the sentence;
  - unpaired: its chapters didn't pair, so nothing heard can be placed;
  - unreadable: its EPUB can't be read;
  - waiting for a computer with a graphics card to transcribe it whole;
  - by sentence;
  - off: the admin turned its read-along off, so it waits for nothing.

## 10. The API (first milestone)

JSON over HTTP. A sketch, to be settled in code review:

| Request | What it does |
| --- | --- |
| `GET /api/sign-in` | How this server signs people in: `{ kind: "password" }`, or `{ kind: "browser", name }` for a provider with pages of its own. |
| `POST /api/sign-in/password` | A name, a password and the device's name, for a session: `{ token, cookie, user }`. |
| `GET /sign-in/start`, `GET /sign-in/callback`, `POST /api/sign-in/finish` | Signing in through the browser: out to the provider and back to the app with a one-time code, which the app trades, with the secret it kept, for a session. |
| `POST /api/sign-in/device`, `GET /link`, `POST /api/sign-in/device/poll` | Signing a TV in from a phone: a code to show, the page it leads to, and the TV asking whether it's in yet. |
| `POST /api/sign-out` | Ends this device's session. |
| `GET /api/people`, `POST /api/people/:id/sign-out` | (Admin) Everyone on the server; and signing someone out on every device, for a lost phone or a leaked password. Anyone may sign themselves out everywhere. |
| `POST /api/auth/sign-in/username` | How apps from before 0.42 sign in, with a name and a password, answered as they expect. |
| `POST /api/invites` | (Admin) Makes an invite: a one-time code and its link. |
| `GET /api/books` | The library in one answer: titles, authors, narrators, series, length, size, whether there's audio and an EPUB, how many words the EPUB has (`words`, counted from its text as its sentences are indexed for search, which is how thick the book stands on the bookcase; null until then and for a book with no EPUB), each cover's hash, aspect ratio, colour and bookcase cloth, and the ids of books the admin deleted. A book a person edited is listed as edited, with its edits (`edited`: the fields as edited, what its files say for each listed one, and when the server took them). A comic's `title` and `author` are its name and byline, made from its own details as edited (docs/BOOK-DETAILS.md, section 3: "Saga #14: Chapter Fourteen", "Ada Quill; Ben Nib"), and its `seriesIndex` its place, from its issue or the first issue it collects; its details themselves come with the book, so the listing stays the size it is. And `editFields`: every field a book's edits may have on this server (`PUT /api/books/:id/edits`), so a desktop asks a comic for its own details only where they're kept, and shows a comic's form as it was on a server from before. And `comicVine: true` when comics can be looked up on ComicVine here (section 9), so the edit form offers "Look it up"; absent otherwise. A comic matched there is named from what ComicVine said, under its edits. No places or progress in it, so its ETag holds for days. Chapters come with a book's details. |
| `GET /api/books/:id` | One book: its files, chapters, parts and records, and its details as edited, with `edited` as in the list (what its files say for every field edited). A comic's own details among them (docs/BOOK-DETAILS.md, section 4): its story's own name (`rawTitle`; its `title` is the name the shelf makes), `credits` by role, `issue`, or `volume` and `collects`, `imprint`, `coverDate`, `onSale`, `storyArcs` and its ComicVine address (`comicvine`). A comic matched on ComicVine has what ComicVine said laid under its edits, and `matched` beside `edited`: its issue's page there (`address`, to show "Details from ComicVine" and link back to), how its number was read (`as`: `issue`, `collection` or `alone`), what it said for each field (`values`, in the edits' shape) and when it was kept (`matchedAt`). For a field edited, `edited.original` is then what taking the edit back returns to: ComicVine's, where it said something, else the files'. |
| `GET /api/series` | The library's series, each with its books in order: a book's number in it, its title as the list shows it ("The Solar War", not "The Solar War: Siege of Terra: The Horus Heresy, Book 1"), whether it's on the shelf, and its `label`: what a comic is called there, "#7", "Vol. 1" or the issues a collection holds, made from its details as edited, where any other book is "Book 2" by its number (null). Series are rows of the server's database (`series`, `series_book`), the same for every device and person. The server finds one when books arrive only where their files name it with a series tag (`packages/core/src/series.ts`); it never guesses one from titles, so a series it didn't find is made by hand. After that they're what people make of them. The desktop and the iPhone show a server's series as it keeps them, cached beside its books (`server-series.json`), and never find their own for it; a server from before series answers 404 and they do. Revalidated by ETag. |
| `POST /api/series`, `PUT /api/series/:id`, `DELETE /api/series/:id` | (Admin) Makes, changes or deletes a series: its name and its books in order, each with its number, title and whether it's on the shelf. A book taken out of a series, and a series deleted, are never found again; a book can be in any number of series, so one put in a reading list stays in the series it was in, and comes into the list without the number and title it has there; a number or title left out keeps the one the book has in this series, and null clears it. The desktop's and the iPhone's series editing saves here for a server's books. A series is deleted from the desktop only, by the admin, in the series' Change… dialog; the iPhone, iPad and Apple TV apps show series and never change them. Every device hears of it (`series` event). |
| `PUT /api/books/:id/edits` | (Admin) A book's details as corrected in the desktop's edit form (`packages/core/src/edits.ts`): its edited fields, each as the form's text, kept in place of the ones it had (`book_edit`); none takes them back. The desktop sends the fields changed in the form with the ones the server already has, and compares nothing with what its own files say: a server's book is what the server lists, downloaded or not. Two at once: the last stands. A cover chosen by hand comes in the same request, as a picture (`cover: {image}`, base64, up to 20 MB): the server makes its sizes as it does a book's own (`covers.ts`) and lists it as the book's cover (`book_cover`); `cover: null` goes back to the book's own, and leaving `cover` out leaves it as it is. Every device lists and shows the book as edited, the TV, iPhone and iPad included, and hears of it (`books` event). A comic's own details are fields like any other (`issue`, `volume`, `collects`, one per role, `coverDate`, …; the list is `EDIT_FIELDS`, and `editFields` in `GET /api/books`). One field isn't a detail but a choice: `readAlong`, `"off"` for a book whose read-along the admin turned off (section 9); any other value turns it back on, and isn't kept as an edit. |
| `DELETE /api/books/:id` | (Admin) Deletes a book: its files go from the server, and each device that downloaded it takes it off when it next hears from the server (the deleted ids in `GET /api/books`, never a book merely missing from the list). Everyone's places in it are kept, so a book added again carries on where each person was; the folder it was added from is never touched. Adding it again brings it back. |
| `GET /covers/:hash-:width.jpg` | A cover at one size. Immutable. |
| `GET /api/books/:id/pages/:n` | One page of a comic (docs/COMICS.md, section 7), counted from 1, read straight out of its archive as it is asked for: for a device that keeps no copy of the book. Immutable. A comic is listed in `GET /api/books` as one (`comic`, with its `pages`), and `GET /api/books/:id` gives its pages in reading order, each with its entry's name and its size in pixels. A device that keeps books downloads the archive itself, `files/book.cbz`. A comic's place is a page: `POST /api/books/:id/place` takes `page` where a text takes `sentence`, `GET` gives `{ page, pages }` back, and `POST /api/books/:id/reading` takes pages for `from` and `to`. A PDF (COMICS.md, section 12) is listed as a comic that is one (`pdf`), and its page is a JPEG the server draws the first time it is asked for and keeps, 2400 pixels wide or, with `?width=1200`, 1200; a device that keeps books downloads `files/book.pdf`. With `?small`, any page of a comic or a PDF comes as its small picture (COMICS.md, section 15), a JPEG 300 pixels tall, made the first time it is asked for and kept beside the book, for the strip of pages a reader shows. Immutable too. |
| `GET /api/books/:id/panels`, `PUT /api/books/:id/pages/:n/panels` | A comic's panels (docs/COMICS.md, section 14): every marked page with its panels in reading order, each a rectangle in fractions of the page; and one page's panels set, by the admin, in place of the ones it had. |
| `GET /api/comicvine/runs?name=&year=` | (Admin, with ComicVine turned on, section 9) The runs ComicVine has by a series' name (its run's year taken out and given as `year`), in the order a person is offered them, each with its id (`4050-…`), name, first year, publisher, how many issues it has, its page there, and `picture`: the address of a small picture of its first cover here (`GET /api/comicvine/runs/:run/picture`), which the server fetches from ComicVine so a device never asks it. |
| `GET /api/books/:id/comicvine?address=&issue=&as=` | (Admin, with ComicVine turned on) What ComicVine says of a comic (`lookedUp`: its issue's page, `as`, `values` in the edits' shape, and its run), by an issue's address (`…/4000-1234567/`), a run's (`…/4050-123456/`) with the issue's number, or the comic's own address; its number read as an issue's, a collection's volume, or neither (`as`, else as the comic is now). Nothing is kept. 400 for an address that isn't ComicVine's, 404 for an issue it hasn't, 503 when it can't be asked just now. |
| `PUT /api/books/:id/comicvine` | (Admin, with ComicVine turned on) "Use these": the same look-up (`address`, `issue`, `as`), kept as the comic's match in place of the one it had, between its files and its edits; its edits are never changed. Every device hears of it (`books` event). |
| `DELETE /api/books/:id/comicvine` | (Admin) "Forget the match": what ComicVine said goes whole, and the comic is what its files and its edits say again; the server won't match it by itself again. Works with the key taken away too. |
| `POST /mcp` | The server's MCP (COMICS.md, section 14): the comics, their panels, their details and their covers as tools for an assistant (`list_comics`, `comic_pages`, `look_at_page`, `set_panels`, `comic_details`, `set_details`, `set_cover`). JSON-RPC in, JSON out, nothing kept between two messages. Only with a key the admin made (`npm run key`), and only an admin's. With ComicVine turned on, `set_details` also takes `comicvine`, a comic's page there, looked up and kept as "Use these" does (null forgets the match), and `comic_details` says which details came from ComicVine. |
| `GET /api/books/:id/files/:file` | A file of the book, with Range requests, for downloads and the TV's streaming. An MP3 with `?ms=` comes from the frame where that moment falls. |
| `GET /api/places?after=` | Your position records from every device, newer than the last row this device has read, a page at a time: an empty list when there's nothing new. Never cached; the cursor does that job. |
| `POST /api/places` | Records this device appended (where you are, bookmarks, finished), in a batch. A record sent twice is kept once. |
| `GET /api/places/export` | Your whole log as a file in the position-log format. |
| `GET /api/books/:id/readalong` | The book's text with when each sentence is read (`packages/core/src/reading/readalong.ts`), for the TV, with how closely it follows the narration (`check`, also logged as it's made). Revalidated by ETag. A book that is only its text has one too, with nothing read aloud (every sentence at 0, `ready` false), to read. A book whose read-along the admin turned off has `ready` false and `off` true, whatever is transcribed, and no sentence `exact`. |
| `GET /api/books/:id/place` | Where you are in the book: the newest of your listening and reading places, as a sentence of the read-along and a moment. Never cached. |
| `POST /api/books/:id/place` | This device is at this moment: written into its log with the book's claims, for a device that keeps no log. Or this device is reading at this sentence of the read-along (`sentence`): written as a reading place in the book's text, as the desktop's reader writes one, with where it's read in the recording as a hint. |
| `GET /api/search?q=&book=` | The sentences that best match words someone remembers or says, in every book or one: each with its book, its sentence of the read-along, when it's read, its chapter, and the words that matched. Searched with SQLite's full-text search: the words as a line first, then all of them in any order, then any of them, each ranked by SQLite (bm25). The Apple app's Search asks it, and so does the desktop's search box, for the lines under the books that match. In every book it gives the books whose details have every word too (`books`, ids best first), as the desktop's shelf finds them (`packages/core/src/search.ts`). |
| `GET /api/progress` | How far you are through each book you've started, for a library that keeps no log (the TV): where, when, started and finished, as the apps work it out. Never cached. A book that is only its text is as far through as its reading place (`fraction`). And the speed each was last heard at, on any device, and when (`speed`, `speedAt`, from its newest session), which a device opens it at unless it chose one since. |
| `GET /api/books/:id/bookmarks` | Your bookmarks in the book, from every device; words are named by the sentences of the read-along they're in. Never cached. |
| `GET /api/library/readalong` | (Admin) How every book with text and narration reads along: by sentence or by chapter, how much of its narration is transcribed, and why one needs a person (section 9). |
| `POST /api/books/:id/records/:kind` | What a device heard of the narration, `heard` or `aligned`, as the CSV it keeps beside the book: merged into the book's own, never replacing it. |
| `POST /api/books/:id/bookmarks` | Bookmark whole sentences, first to last: the `mark` the desktop writes for words selected in its reader; or a moment of the recording (`ms`): the `mark` the desktop's player writes, named the same way, without a clip. Either with a `note`. In this device's log. |
| `PUT /api/books/:id/bookmarks/:mark` | Change a bookmark's note (empty takes it away): the same `mark` written again with it, as the desktop changes one. |
| `DELETE /api/books/:id/bookmarks/:mark` | Take a bookmark back: a `del` of it in this device's log. |
| `GET /api/bookmarks` | Your bookmarks in every book, newest first, each with its book's title and author: the TV's passages. Never cached. |
| `POST /api/books/:id/listened` | A stretch of listening, for a device that keeps no log: a listen-through (`read`) opens with it when none is open, and a new one whenever it says `again` (Listen again, Start again from the beginning), and it's a `session` when it's thirty seconds or more and the person keeps sessions (`keep`). |
| `POST /api/books/:id/finished` | The book played to its end, or marked finished: the open listen-through closes, as the desktop's does, and the answer says when it started and finished and the time spent listening in it on every device (`packages/core/src/stats.ts`, `listenThrough`). |
| `POST /api/books/:id/unfinished` | Not finished after all: the latest listen-through is written again without its finish, as the desktop's Mark as not finished writes it. |
| `POST /api/books/:id/clear` | The person's history with the book taken back on every device: its places, listen-throughs, sessions and reading, in the recording and the text, as the desktop's Clear history takes them back (a `clear` record, docs/POSITION-FORMAT.md, section 3.9). Bookmarks stay. Everything the server works out from places reads the log without what a `clear` took back. |
| `GET /api/books/:id/listens` | Every listen-through of the book, oldest first: when it started, how it ended (finished, left when it was started again, or going) and the time spent listening in it on every device, as the desktop's book page lists them. Never cached. |
| `GET /api/goal?tz=` | Your daily goal, minutes a day with your books (0 is off), and today against it on the device's days: the time kept so far, listening and reading, whether it's met, and the days in a row it was (`packages/core/src/goal.ts`). Never cached. |
| `PUT /api/goal` | Choose a daily goal (`minutes`, and `chosenAt`, when): kept unless one was chosen later, on any device, and the goal that stands comes back. |
| `GET /api/still-here` | Your Still here?: the minutes a book plays on with nobody there before it pauses (0 is never), and when you chose them; the server's own default (`RIBBON_STILL_HERE_MINUTES`), with `chosenAt` null, until you do (`packages/core/src/still-here.ts`). Never cached. |
| `PUT /api/still-here` | Choose them (`minutes`, and `chosenAt`, when): kept unless they were chosen later, on any device, and what stands comes back. |
| `GET /api/paces` | Your paces: a day to finish a book by, and the days of the week that count, one a book (`packages/core/src/pace.ts`, docs/STUDY.md), the ones taken off too (`ended`), so a device that kept one hears it was. Never cached. |
| `PUT /api/paces` | Choose a pace for a book (`bookId`, `finishBy` as 2027-03-14, `days` 1 Monday to 7 Sunday, `startsOn` its first day if it has one, `chosenAt`), or take it off (`ended: true`): kept unless one was chosen later for that book, on any device, and the pace that stands comes back. |
| `GET /api/stats?tz=` | What you've been listening to and reading, counted from every device's sessions and readings as the desktop's Stats counts it (`packages/core/src/stats.ts`): this week, a day lately, the streak, finished this year; each day of the last year (0 to 4); the books, authors and narrators listened to most; and the books finished lately. Days are the device's, by `tz`, its offset from UTC in minutes as `getTimezoneOffset` gives it. Never cached. |
| `POST /api/books/:id/reading` | A stretch of reading, from one sentence of the read-along to another, for a device that keeps no log: kept as the desktop's reader keeps one, a `reading` record under the text's claims (POSITION-FORMAT.md, section 3.7), when it's thirty seconds or more and the device keeps sessions (`keep`). |
| `GET /api/events` | Server-sent events: your place moved on another device, a book was added or deleted. |

The admin pages have their own: invites, people, devices, adding a folder,
and the jobs that follow.

## 11. The apps

- **A server is a kind of library**, next to a folder. "Add a folder" gets a
  sibling, "Connect to a server": its address first, since the server says
  how its people sign in. With its own accounts that's your name and
  password (someone new first opens their invite link, a page the server
  serves, to pick them). With Pocket ID the desktop opens the system browser
  and waits on a port of its own for it to come back
  (`packages/desktop/src-tauri/src/sign_in.rs`): a passkey can't be used
  from the app's own web view.
- **The server's list and places come through its API.** The shelf is `GET
  /api/books`, kept on the device as last seen so a launch draws it at once.
  A server's source keeps no copy of anyone's log as files:
  `LibraryService` keeps its position log in a `ServerLog`
  (`packages/desktop/src/app/server/server-log.ts`), which sends what this device adds,
  takes everyone's by cursor, and keeps one small file of the log as last
  read and what's still to send. Offline, places wait on the device and go
  when it's back. Downloaded books are files in Ribbon's own folder, the one
  thing a device must keep to play them.
- **Your place needs no new machinery.** `PositionKeeper` already keeps every
  place on the device first and sends it on when it can; for a server,
  "beside the books" becomes the server's log.
- **The Apple TV** has a native client on the same API (packages/apple/), which streams and reads along.
- **The admin pages** are web pages the server serves, in Ribbon's own design.

Folders stay for people without a server, and for anyone who connects to one
as well: a server is a source beside them. Nothing about them changes.

**Moving to a server.** Someone who used the desktop alone signs in to a
server of their own, as its admin, and Ribbon offers to move their folders to
it; "Not now" leaves everything as it was, and each folder's menu in Settings
asks again. Moving a folder is adding it to the server (section 12), and then:

- **Their place comes with their books.** Adding a folder, the server reads
  the position logs in its `.ribbon/` (`packages/server/src/library/folder-places.ts`):
  where they were reading and listening, their bookmarks and highlights, and
  their listening history, on every device that wrote there. Each record keeps
  its device and sequence number, so adding a folder twice adds nothing twice
  and an old place can't get ahead of a newer one. Only the book's name in the
  record changes, from the folder's id for it to the server's.
- **The folder leaves the shelf,** so each book has one home. Nothing on disk
  changes, and a book the server couldn't take keeps the folder on the shelf:
  adding it again brings only what's missing.

What doesn't come with them, each for a reason:

- **The transcript.** A folder's may hold clips that failed (#152), so read-along
  comes back as a device with a graphics card transcribes each book whole for
  the server, as it does for any new book.
- **A book's hand-edited details, its speed and series decisions.** These stay in
  the folder's `.ribbon/`.
- **Places kept only on this device**, because the folder was read-only from it:
  the server reads the folder, and they were never written there.

The server has to be able to see the folder, since it copies the books in
itself: on the same machine, or as a share mounted on both (`RIBBON_FOLDERS`).
When it can't, it says so and the folder stays.

## 12. Milestones

**1. Everyone listens with their own place.**

- The server as a Node package: Better Auth's accounts, invites, people and
  their devices, and the admin pages for those and for adding a folder.
- Adding a folder: scan it with the existing scanner, show what was found and
  what's already there, copy the new books in, read their chapters (ffprobe
  runs on the server), make their covers, parse their EPUBs and pair text with
  audio by chapter: the first three stages of section 9.
- The API in section 10, with the caching in section 7.
- Ribbon on the desktop (Windows and Mac) and the iPhone: connect to a
  server, show its library with no pop-in, check the space and download a
  book, play and read it from the device, move between the two by chapter,
  each person's place kept and synced across their devices.
- Done when: the owner and a brother each listen to the same book on their
  phones, each from their own place, and the owner's place follows him from
  the phone to the desktop.

**2. Read-along prepared on the server.** The server transcribes the
narration with whisper as a job, the last stage of section 9, and the
read-along comes down with the book (its transcript, or a finished read-along
EPUB with Media Overlays), so no device does any of it. Whisper's speed on the
host gets measured first: on an Intel CPU a long book may take an hour or two,
which is fine overnight.

Built (the transcript; the read-along EPUB is still to come), with devices
sending theirs as well, because the measurements said so (2026-10-24,
whisper base, `ggml-base-q5_1.bin`, heard as the apps hear it):

| Where | How fast, against the book playing |
| --- | --- |
| A 4-core virtual machine that shows only SSE4 (no AVX, no FMA) | 1.0× on 4 threads, 0.5× on 2; 4 states of 1 thread, 0.9× |
| An Apple M2, its processor alone | 28× |
| An Apple M2, on Metal | 101× with 3 at once; 53× through the server's job, one at a time |

On that virtual machine a 16-hour book takes a day and a half on half the
machine, and a library of 160 hours two weeks. A device with a GPU does the
same book in minutes. Since 2026-10-24 (#152) only a device with a GPU
transcribes, with whisper small, each book whole: on the M2's GPU small
hears 29 times as fast as the book plays to base's 45, and on 12 minutes of
Echoes of Eternity 97.2% of the words it heard were in the text there, to
base's 95.6%; on the virtual machine small was 0.22 times as fast, 3.7 times
slower than base. Echoes of Eternity, 15.8 hours, through the server's job on
the M2: 18 minutes, and its read-along went from 0% of sentences placed to
the sentence to 99%, each moment heard 0.5 s from where its neighbours put
it at the median (6.1 s at worst). Its transcript is 1.1 MB (450 KB
compressed), about 70 KB an hour: sent in a fraction of a second, merged in
60 ms, and the read-along made from it in 0.2 s.

**3. The Apple TV** (streaming), Android, bookmarks and highlights per
person, and what the first two milestones teach.

## 13. Still to decide

1. **Whether a download can start playing before it's done**, once the first
   minutes are down. Download before playing is the decision; this would only
   shorten the wait the first time a long book is opened.
