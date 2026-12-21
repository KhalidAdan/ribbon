# Finding your way

How you move around Ribbon, on every device: the few places that are always
on screen, what each holds, and how a book's page knows the way back. Written
on 2026-12-06 for the redesign that replaced the library page; the look itself
is [DESIGN.md](DESIGN.md)'s.

The rule behind it: **function decides the form.** The 3D bookcase taught us
that a beautiful room is no way to find a book. Everything you might look for
(a book, a series, a search, your place) is one press from anywhere, under the
same name on every device.

## 1. What we took from DC Universe Infinite

DC's comics app was the reference the owner chose. Read off its App Store
screenshots for the iPhone and the iPad (December 2026), what makes it easy:

- **Five places, always on screen.** Home, Comics, Search, My DC, More, in a
  bar along the bottom of the iPhone; the iPad has the same bar with room for
  a sixth. Nothing you need is behind a menu, and the bar is the same from
  every screen, so you never wonder how to get back.
- **Home is what to read now.** One large cover across the top with one
  button, Read, then rows of covers: new to read, latest, trending series.
- **Everything is a grid of covers, with a count.** The Comics tab opens on
  every series ("26 series"), the covers doing the talking, each with its
  name, how many issues, and a ⋮ for what else you can do.
- **Filter and sort float.** Chips at the top say which filters are on, with
  Clear beside them; Filter and Sort sit in a small bar over the grid, always
  in reach of the thumb.
- **Your place is a hairline.** A book you're in the middle of has a thin bar
  along the foot of its cover. Nothing else marks it.
- **Search is a place of its own**, not a box hidden in a corner.

The proportions, measured off the iPhone pictures (≈, by eye) and kept:

- The first screen of Home is ≈ 65% hero: the picture, the title, one button.
- A row of covers shows ≈ 2.3 covers on a phone, so the cut-off one says
  "there's more this way"; covers are ≈ 43% of the screen's width, ≈ 4% apart.
- A grid is 2 covers across on a phone, 4 on an iPad held upright, with the
  same gap down as across, ≈ 1.2× the gap between a cover and its words.
- Under a cover: the title in medium weight (two lines at most), then one
  line of meta in the quiet grey, and ⋮ beside the title, never on the cover.
- The bar for your place runs the whole width of the cover's foot, ≈ 3 pt.

What we didn't take: its white ground, red bands and condensed capitals are
DC's brand, not a way to find things. Ribbon keeps its own look (near-black,
Inter, sentence case, amber for your place: DESIGN.md). Community and Shop
have no place in Ribbon (NORTHSTAR.md: not a store, not a social network),
and More is Settings, which already had its place.

## 2. The places

The same names in the same order on every device.

| Place | What it holds |
| --- | --- |
| **Home** | The book you're in, large, with one button to carry on. Then rows of covers: the rest of what you're in the middle of, the next book in each series you've started, what came in lately. At the foot, the way into the bookcase. |
| **Books** | Every book you have, as a grid of covers, with how many there are. Filters (where you are in it, author, narrator, genre, series, what's missing) and the sort sit over the grid; the chips say what's on. |
| **Series** | Every series, as a grid of covers stacked by how many books each holds, with what's finished and what's next. New series is here. |
| **Search** | A large field, ready to type in. Before you type, everyone who wrote or read your books, to browse by. As you type, the series, books, people and lines in your books that match, each in its own group. |
| **Stats** | As before: your time, your streaks, what you finished. |
| **Settings** | As before, word for word and look for look: the owner likes it where and as it is. Always the last place. |

How each device draws them:

- **The desktop** keeps its top bar (the mark, where you are, the one global
  action) and its plain-text tabs beneath it, now six: Home, Books, Series,
  Search, Stats, Settings. `/` and Ctrl+F (⌘F) go to Search from anywhere.
  The player bar stays along the bottom.
- **The iPad** has the system's tab bar along the top, the same six. What's
  playing is a bar along the bottom, over every place, that opens the player.
- **The Apple TV** has the system's tab bar along the top, the same six; it
  steps aside as you scroll down, as every TV app's does. What's playing is
  the first thing on Home.
- **The iPhone** has the system's tab bar along the bottom, with five: Home,
  Books, Series, Search, Settings, as DC's has five where its iPad has six.
  Stats is on Home, at the foot, as "Your stats". What's playing is a bar just
  above the tabs.

## 3. A page remembers where it came from

A book's page and a series' page belong to the place you opened them from:
that place's tab stays lit, and the way back (the desktop's breadcrumb, the
Apple apps' Back) leads to it. A book opened from Search goes back to your
search, words and results as you left them; one opened from a series goes
back to the series, then to the place the series was opened from.

Each place keeps where you were in it: leaving Books for Search and coming
back finds Books as you left it, filters and all.

The calendar (docs/STUDY.md, section 2) is a page of the same kind on the
desktop: opened from Today on Home, from Stats or from a book's pace box, it
belongs to that place, and a book opened from it leads back to it
(Home › Calendar › the book).

## 4. What moved where

Nothing was taken away; this is where each thing went.

| It was | It is |
| --- | --- |
| The desktop's Library page: Continue, Series, the bookcase invitation | Home (Continue, Up next, the invitation) and Series |
| The desktop's every-book grid, which showed only once a filter or sort was chosen | Books, always |
| The desktop's search box in the top bar | Search, a tab; the keys that focused the box open it |
| Search results, books and lines | Search, grouped: series, books, people, lines |
| An author's or narrator's name on a book's page | Books, filtered to them (desktop), their list (Apple), as before |
| The Apple apps' top bar: Search, Stats, the person's name for Settings | Tabs |
| The Apple apps' All books row | Books |
| The Apple apps' book-playing button in the top bar | The bar along the bottom (iPhone, iPad); the top of Home (TV) |
| Who's reading (TV, iPad) | Settings, Switch reader, as before; Menu on the TV's Home still goes back to it |

## 5. What didn't change

The reader, the player, the comic reader, the bookcase, a book's page and a
series' page, sign-in and Who's reading, and Settings. They open from the new
places exactly as they did from the old ones.

## 6. Where it is in the code

- Desktop: `packages/core/src/screen.ts` (which place, and which page within
  it: the state machine, tested in `packages/core/test/screen.test.ts`);
  `packages/desktop/src/ui/Shell.tsx` (the top bar and the tabs);
  `HomePane.tsx`, `BooksPane.tsx`, `SeriesListPane.tsx`, `SearchPane.tsx` in
  `packages/desktop/src/ui/`.
- Apple: `packages/apple/Ribbon/Places.swift` (the tabs, one stack of screens
  each, and the bar for what's playing); `Library/HomeView.swift`,
  `Library/BooksView.swift`, `Library/SeriesListView.swift`,
  `Library/SearchView.swift`.
