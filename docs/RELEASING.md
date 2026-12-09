# Releasing Ribbon

A release is a version number, the installers on GitHub (two for Windows, a
disk image for the Mac) with the files installed Ribbons update themselves
from, and the end-to-end checks passing on the commit they came from. GitHub runs the checks and the end-to-end checks on every change
([checks.yml](../.github/workflows/checks.yml), [e2e.yml](../.github/workflows/e2e.yml))
and builds the installers from a version tag
([release.yml](../.github/workflows/release.yml)). In order:

## 1. Everything merged, everything green

The checks ([checks.yml](../.github/workflows/checks.yml)) run the types, the
unit tests and the Rust tests on Windows and on a Mac, for every pull request
and every push to `main`. `main` is green when its last run passed:

```bash
gh run list --workflow checks.yml --branch main --limit 1
```

The same three by hand:

```bash
npm run typecheck
npm test
npm run test:rust
```

## 2. The end-to-end checks, at both speeds

GitHub runs them at both speeds, side by side, on Windows, for every pull
request and every push to `main` ([e2e.yml](../.github/workflows/e2e.yml)), with
the public test library (The Wonderful Wizard of Oz,
[packages/desktop/tools/e2e](../packages/desktop/tools/e2e/README.md)). A pull request that changes only the docs,
the server or the Apple app skips them. `main` is ready when its last run passed:

```bash
gh run list --workflow e2e.yml --branch main --limit 1
```

The same on the PC, with the public library or one of your own:

```bash
npm run e2e:library
npm run e2e -- --build --library .e2e/public-library
npm run e2e -- --slow 6 --library .e2e/public-library
```

Every check passes at both speeds.

On `main`, and when run by hand (`gh workflow run e2e.yml --ref <branch>`, for
speed work on a branch), a third job takes the speed report at both speeds and
sets it beside the last release's numbers (`packages/desktop/tools/e2e/speed-baseline.json`) on the run's summary page,
marking what moved by more than a quarter and more than 2 ms. A shared runner
is noisy, so a mark is a question rather than a verdict, but a number that got
worse is a question to answer before the release, not after. When a release
touches the reader, the player or opening books, also take the report on the PC,
where the hardware is real:

```bash
npm run e2e -- speed --json .e2e/speed-1x.json
npm run e2e -- speed --slow 6 --json .e2e/speed-6x.json
```

On a pull request, `tools/what-changed.mjs` runs only the jobs a change could
affect, and anything it doesn't recognise runs them all. `main` always runs
everything, which is the check a release goes by.

`main` requires two checks of a pull request before it merges: "Checks passed"
and "End-to-end passed", the last job of each workflow. Each always runs, and
fails unless every job before it passed: one that failed, was stopped, or never
found a runner fails it. A job with nothing to check for the change counts as
passed. The rule is a setting on the repository
(Settings, Branches), not a file here. It holds pull requests only: the owner
can still push the version's commit (section 3) straight to `main`, and can
merge past a red check on purpose with `gh pr merge --admin`.

## 3. The version, in five files

`packages/desktop/package.json` and `package-lock.json` (`npm version X.Y.Z
--no-git-tag-version -w @ribbon/desktop` does both), and `packages/desktop/src-tauri/Cargo.toml`, `packages/desktop/src-tauri/Cargo.lock` (the `ribbon`
package) and `packages/desktop/src-tauri/tauri.conf.json`. Commit them as "Release X.Y.Z" on
`main` and push.

In the same commit, what changed goes at the top of `packages/desktop/src/whats-new.ts`, in a few plain lines:
Ribbon shows them, once, after it has updated itself to this version, and under Settings. They are the release's
notes (section 5) cut to what someone would notice; versions older than the last few come off the bottom.

## 4. The installers

Tag the release commit and push the tag:

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

The release workflow checks that the tag is the version in `package.json`,
makes a draft release, "Ribbon X.Y.Z", and builds on Windows and on a Mac
(Apple Silicon), without `RIBBON_PROFILE`: the installers are the plain build.
It attaches `Ribbon_X.Y.Z_x64-setup.exe`, `Ribbon_X.Y.Z_x64_en-US.msi` and
`Ribbon_X.Y.Z_aarch64.dmg` to the draft, and with them what installed Ribbons
update from (section 6): each Windows installer's signature (`.exe.sig`,
`.msi.sig`), and the Mac's update, the app itself packed,
`Ribbon_X.Y.Z_aarch64.app.tar.gz`, with its `.sig`. They're signed with the
update key, which the workflow takes from the repository's secrets; without
them it stops. Once both systems are built, a last job writes `latest.json`,
which names each system's file and signature
([tools/latest-json.mjs](../tools/latest-json.mjs)), and attaches it too.
Follow it with `gh run watch`. `main`
builds the installers too, as downloads on its run, whenever what they're built
from changes, as the version's commit does, so the tag's build finds Rust's work
in the cache: a tag can read only `main`'s caches.

To build the installers for a tag again (a run failed, or a release is missing
one), run the workflow by hand; files already attached are replaced:

```bash
gh workflow run release.yml -f tag=vX.Y.Z
```

### By hand

```bash
npm run tauri build
```

On Windows this needs the Vulkan SDK, LLVM and CMake for whisper.cpp (see
[MAC.md](MAC.md) for the Mac's equivalents). A shell started before the SDK was
installed lacks `VULKAN_SDK`: set it to the SDK's folder and put its `Bin` on the
`PATH` first. The installers land in `target/release/bundle/nsis` (`.exe`) and
`target/release/bundle/msi` (`.msi`); on a Mac, in `target/release/bundle/dmg`.
Attach them to the draft with `gh release upload vX.Y.Z <files> --clobber`.

The update files are made only with the update key (section 6) in
`TAURI_SIGNING_PRIVATE_KEY` (the key, or its file's path) and its password in
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Without them the installers are built
without update files, and the build says so
([with-build-env.mjs](../packages/desktop/tools/with-build-env.mjs)). With
them, the signatures are beside the installers, and the Mac's update is
`target/release/bundle/macos/Ribbon.app.tar.gz`: attach it as
`Ribbon_X.Y.Z_aarch64.app.tar.gz`, with its `.sig` renamed to match. Then put
every `.sig` in one folder, write the manifest, and attach it:

```bash
node tools/latest-json.mjs vX.Y.Z <folder of .sig files> > latest.json
gh release upload vX.Y.Z latest.json --clobber
```

The tag also publishes the server's image, for Intel and ARM machines, as
`ghcr.io/khalidadan/ribbon-server` at the version and at `latest`
([server-image.yml](../.github/workflows/server-image.yml)). Each kind is built
on a machine of its own kind, then the two are joined as one image.

Each version's image is then copied to a second registry, as a backup, when the
repository has the secrets `BACKUP_IMAGE` (the image's whole name there, with
the registry first), `BACKUP_USERNAME` and `BACKUP_PASSWORD`. The job checks
that the copy's digest is the published one. Without the secrets it does
nothing. To bring a version back from the backup, pull it by that name.

## 5. On GitHub

The notes say what changed for someone using Ribbon, in plain words. They open
with what it runs on and what it installs over: "Windows x64 and macOS (Apple
Silicon). Installs over any 0.12, 0.11, … release, and everything carries
over." Then publish the draft:

```bash
gh release edit vX.Y.Z --notes-file notes.md --draft=false
```

Publishing is what ships the update. Every installed Ribbon asks for the
newest published release's manifest,
`https://github.com/KhalidAdan/ribbon/releases/latest/download/latest.json`,
and a draft isn't one; nor is a pre-release.

## 6. Installed

Ribbon updates itself on Windows and the Mac, from 0.30 on
([updates.ts](../packages/desktop/src/app/updates.ts)). Half a minute after it
starts, and every four hours while it's open, it asks for the newest published
release's `latest.json`. When that names a newer version, it downloads the
file for its system in the background, and Tauri's updater checks that the
update key signed it. Then a note says "Ribbon X.Y.Z is ready", with
**Restart to update**, whenever nothing plays and nothing is transcribed. It
never restarts on its own: **Later** puts the note off, and closing Ribbon
installs the new version for the next time it opens (on Windows the setup
shows its progress for a moment as it does). Settings, under Online, says
which version is ready or when Ribbon last looked, and turns the looking off.
A check that fails, offline or with GitHub down, says nothing; the next one
tries again.

So once a release is published, an open Ribbon has it within four hours, and
one opened later within a minute. Check the version at the foot of Settings
after it restarts.

A Ribbon from before 0.30 is updated by hand, once. On Windows, close it and
run `Ribbon_X.Y.Z_x64-setup.exe` (or `/S` for a silent install). On a Mac,
close it, open the `.dmg` and drag Ribbon to Applications. The build is not
signed with an Apple Developer ID, so the first time a downloaded version
opens, macOS refuses: open it from System Settings → Privacy & Security → Open
Anyway. An update Ribbon installs itself isn't asked about: it isn't
downloaded by a browser, so macOS doesn't hold it back, and Tauri checks the
update key's signature, not Apple's.

### The update key

**What it is.** A pair of keys of Ribbon's own (minisign, which Tauri makes),
made on 2026-11-07, key id `BAB3F4B0CC49B6EE`. The private half signs each
release's update files; the public half, in every installed Ribbon, checks
them. Nothing to do with Apple's or Microsoft's signing.

**Why it's needed.** An installed Ribbon replaces itself with whatever it
downloads, so it must be sure the download is Ribbon's: it installs only what
this key signed, and a file signed with anything else is refused. Without the
key, a release has no update files and no installed Ribbon hears of it.

**Where it is.**

- The public half: `plugins.updater.pubkey` in
  [tauri.conf.json](../packages/desktop/src-tauri/tauri.conf.json). Public, like
  the rest of this repository.
- The private half and its password: the repository's secrets
  `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, which the
  release workflow signs with. A tag without them fails.
- A copy of both, kept by the owner outside the repository: `ribbon.key` and
  `ribbon.key.password`, with `ribbon.key.pub` beside them. The private key and
  its password are never committed, printed or pasted anywhere else.

The secrets are set from that copy:

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < ribbon.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < ribbon.key.password
```

**If it's lost.** GitHub never shows a secret again, so the copy is the only
way back. Without it, no installed Ribbon can be updated again: make a new pair
(`npx tauri signer generate -w ribbon.key`), put the new public half in
`tauri.conf.json`, set the secrets, and install the next release by hand on
every machine, once. The same steps replace a key that has leaked.

## A change meant to change nothing

Moving folders or tidying a build should leave the app exactly as it was, and
passing tests can't show that: no test notices a style going missing. Vite's
build is repeatable, so the app itself can be compared, file for file. On every
pull request the **Same app** check says whether it built the same app as its
base, and with the label `same-app` a difference fails it. By hand:

```bash
npm run build
node tools/same-app.mjs ../other-checkout .
```

The **Server image** check builds the server's Docker image and starts it as a
stranger would, adds a folder and lists its book (`tools/check-server-image.sh`,
which also runs by hand). A pull request that changes how the installers are
built builds them too, as downloads on its run.

## Merging a stack of pull requests

When pull requests are stacked (each based on the one before), merge them in
order **without deleting their branches** until the last is in: deleting a
merged base branch makes GitHub close the pull request stacked on it rather
than move it to `main`. Point each at `main` (`gh pr edit N --base main`) once
the one below it is merged, then delete the branches at the end.
