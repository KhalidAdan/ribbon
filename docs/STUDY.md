# Study

Some books are read for the joy of them and some for the good of them: the
philosophy that takes a winter, the history that's hard going and worth it.
The north star ([NORTHSTAR.md](NORTHSTAR.md)) makes studying a book
Ribbon's next chapter. This is the plan for it, in three pieces, in the
order they're built:

1. **A pace** for a book: a day to finish by, and each day's share worked
   out from it. Built, on the desktop and the server (section 1).
2. **The year on a calendar**: every pace as a stretch of days you can drag,
   and what each day asks of you, in view (section 2). Built, on the
   desktop.
3. **A commonplace book**: a notebook for every book you study, gathering
   what you marked and what you wrote, each leading back to its sentence
   (section 3). Not built.

The owner asked for these on 2026-12-20, in his words "a planner for
listening to my favourite books... set a goal to finish it and it will tell
me how much per day I should listen or read it", for "books that are quite
dry and take time to read, but they're good for the soul". Section 4 says
what was decided, and by whom.

## 1. A pace

### What you see

- **On a book's page**, the More menu has **Finish by…** (Change the pace…
  once it has one). It opens a dialog: the day to finish by, or minutes a
  day, which says the day; and the days of the week that count. As you
  choose, it says what it would ask ("About 14 min a day, on 28 days"),
  where today's share would end, and, when all your paces together ask
  well over what you've done lately, that too.
- **Under the book's buttons**, while it has a pace: "Finishing by 16
  January, every day", and today's share ("Today: to the end of Book IV ·
  17 min"), or "Done for today" with a tick in amber, your place's colour.
- **On Home**, under the book you're in, **Today**: every pace that's on,
  what's still to do first, then what's done, then days off. Its line says
  what today asks in all, and how many are done.

A comic keeps no pace: its pages are read as they come.

### How today's share is worked out

All of it is in `packages/core/src/pace.ts`, pure, and tested in
`packages/core/test/pace.test.ts`.

- **Places are fractions of the book**, 0 to 1: a recording's place over its
  length, or how far through its text. Where you are is what the shelf
  says (the listening place for a book with a recording, the reading place
  for a book only read), so a pace never disagrees with the progress line.
- **Today starts where today began**: the place the day's first listening or
  reading of the book started from, or, with none yet, where you are. So
  the share stays put as you work through it.
- **The share** is what's left at the start of today over the days that
  count from today to the day to finish by, both included. On the last day
  it's the rest.
- **It ends at a chapter** when one ends within a quarter of a share of the
  even place, the nearest one; otherwise it ends partway through a chapter
  and says how far in ("To 14 min into Book I").
- **Minutes are minutes of your time**: the recording's length at the speed
  you last heard the book at. A book only read takes its length from your
  own reading of it, once you've read ten minutes; until then it has a
  place to reach but no minutes, and says so.
- **Done** is your place reaching the share's end, give or take thirty
  seconds of a recording (a sliver of a text). It counts how far you came,
  not how long you sat: going back over a hard paragraph counts towards the
  daily goal, as all time with your books does, but not towards the share.
- **Behind or ahead**, nothing is kept about it: tomorrow's share is worked
  out again from where tomorrow begins, so a missed day asks a little more
  of each day left, and a long day asks less.
- **A day off** (a day that doesn't count) has no share. **Late** is a day to
  finish by that has passed, or no day that counts left before it: Ribbon
  asks for another day, and nothing else. **Finished** drops out of Today.

### Too much

What all your paces ask a day, together, against the time you've spent with
your books a day over the last four weeks (today left out, days with none
counted). It's too much over one and a half times that, and never under
half an hour a day. Said once, in the dialog and on Home, as a fact: "Your
paces ask 1h 2m a day; lately you've spent about 25 min a day with your
books." No warning colour, no question, nothing to dismiss.

### How it's kept

A pace is the choice and nothing else: the book, the day to finish by
(`2027-03-14`, on your own calendar), the days of the week that count (1
Monday to 7 Sunday), its first day (`startsOn`, the calendar's: a pace from
before it had one began the day it was chosen), and when it was chosen.
Before its first day a pace is planned: it asks nothing and Today says when
it begins. Taking one off keeps it,
`ended`, so taking it off on one device wins over an older choice on
another. Everything else is worked out from the position log.

- **On the desktop**, in the app's settings, beside the daily goal
  (`AppController.setPace`, `endPace`).
- **On a server**, against the person (`person_pace`, `Paces` in
  `packages/server/src/goals.ts`): `GET /api/paces` and `PUT /api/paces`
  (docs/SERVER.md). A device and a server keep, for each book, the one
  chosen later, the way the daily goal is kept.

### Not yet

- **The Apple apps.** The server keeps paces, so the iPhone, the iPad and
  the TV can show Today and choose one, in Swift, against the same rules.
- **Today's mark on the scrubber and the page**, and **"Stop at today's
  mark"** in the sleep timer.
- **A note when a share is done**, naming the next one with a share left
  ("Done for today. Next: The Republic, 12 min"), as the daily goal's note
  does.
- **Chapters of a book only read.** Its contents list's places are known
  once it's opened; a pace for it ends at a fraction for now.
- **A book you have both ways, read today**: the share follows the
  listening place, as the shelf does, so reading moves it once the
  listening place follows the reading.

## 2. The year on a calendar

Built on the desktop (`packages/desktop/src/ui/Calendar.tsx`, its arithmetic
in `packages/core/src/pace-calendar.ts`). A page of its own, from
**Calendar** on Today on Home, on Stats and in a book's pace box.

- **Months across, every pace a bar** from its first day to its day to
  finish by, its minutes a day written on it, the titles held at the left
  as the months scroll. A book finished keeps its bar, ticked, ending the
  day it was finished; one past its day is dashed.
- **Days gone fill in**: amber with a line beneath where that day's share
  was reached, a fainter amber where it moved on but fell short, blank where
  nothing happened, striped on days that don't count. Each day is judged by
  the rule Today uses, from where that day began (`barOf`). Missed days are
  blank, never red.
- **Drag a bar's end** to change the day to finish by; a book not begun yet
  drags whole, or by its first day. A bubble says where it would go and
  what it would ask; the band beneath follows. Let go and it's kept, with
  **Undo** in a note; Escape, or the pointer lost, puts it back. Each end is
  a slider too: arrows move a day, Shift or Page Up and Page Down a week,
  kept a moment after the last key or as the focus leaves.
- **Underneath, a band of what each day asks**, all paces together, against
  a dashed line for your own "lately"; days gone show what you spent. Over
  the "too much" of section 1 it's darker, so a month that asks too much
  shows as a peak before you're in it. Hover a day for what it asks, of
  which books.
- **Weeks, Months, Year** zoom about today when it's showing, in a fifth of
  a second. **Plan a book…** chooses any book without a pace, to begin today
  or later.
- Nothing moves on the way to the page; what moves is what you move, a bar
  coming or going, and the zoom. With reduced motion, nothing slides.

### Not yet

- **The Apple apps**: the iPad to drag, the iPhone and the TV to show.

## 3. A commonplace book

Not built. A commonplace book is the old name for a notebook of passages
and thoughts kept from what you read.

What's there already: bookmarks, highlights and notes are W3C Web
Annotations in the position log ([POSITION-FORMAT.md](POSITION-FORMAT.md)),
each pinned to a place in the text, a moment in the narration, or both,
with a note as its body.

What it adds:

- **A page for every book you study**: its highlights, bookmarks and notes
  in the book's order, with room for your own writing between them.
- **Every passage leads back**: to its sentence on the page, marked, and to
  the narrator saying it when you have the book both ways.
- **Notes in the margin.** Ribbon sets every line itself, so a note can sit
  beside the sentence it's about while you read.
- **Yours to take away**: the notebook as a plain file (Markdown, its links
  pointing into the book), the way your place is a file you can read.

To decide before building: whether the writing between passages is itself
annotations (so it syncs like them) or a file of its own; and how a link
into a book is written so another reader could follow it.

## 4. Decided

By the owner, in chat on 2026-12-20:

- A pace is **per book, separate from the daily goal**; time spent on it
  still counts towards the daily goal.
- **Several books at once**, each with its own pace.
- **Say when a pace gets out of hand.**
- **A calendar** to plan a month or a year, by dragging.
- **Study notes**: a page per book, marks, and notes that link back into
  the book.
- The north star becomes study's (#333).

Mine, not reviewed yet:

- The name: **Finish by…** in the menu, **pace** in the code and the docs,
  **Today** on Home.
- The per-book setting is **a day to finish by**, not minutes a day; minutes
  a day only choose the day.
- **A chapter within a quarter of a share** is where the share ends.
- **Too much** is over one and a half times your last four weeks, never
  under half an hour.
- **Done is ground covered**, not time spent.
- **No reminders and no note** when a share is done, in this first version.
- **Comics keep no pace.**
- The pace is in **the More menu** on a book's page, not a button of its own.
