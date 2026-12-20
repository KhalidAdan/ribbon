# Ribbon

**A home for your books, read or heard: to enjoy them, and to study them.**

Your files, on your own computer or your own server. One place in every book. Nothing in anyone else's cloud.

---

## What this is

A reader and a player for the books you own, as files: the EPUB and the
audiobook, alone or side by side. It reads the EPUB on a page as well
typeset as any reader's, plays the M4B, MP3, Opus and FLAC you already
have, and keeps your place in every book forever, whether you were reading
or listening. That place is yours, in your folders or on your own server;
never someone else's service.

And the comic: a book of pages already drawn. Ribbon shows them as they
are, keeps your page, and shelves the book with the rest
([COMICS.md](COMICS.md)).

Ribbon runs two ways, and you choose by what you want from it.

**The desktop app alone** is all of Ribbon on one computer. Point it at a
folder and it reads, plays, transcribes the narration on your graphics card,
and reads along. Your place is a small file beside the book. There's no
account, and nothing else to run.

**The desktop app with a server** is Ribbon everywhere. The server is the
home: the books, the people you share them with, and each person's place.
The desktop is the workshop, where the collection is made: books come in from
your folders, their narration is transcribed on the desktop's graphics card,
and their chapters and covers are put right. The iPhone, the iPad and the
Apple TV are where you read and listen: small native apps that draw and play
what the server has prepared, so they always need one.

Text is a first-class citizen, not a feature bolted onto a player. A book
you only have as an EPUB is a book like any other. A book you have both
ways is one book: read on the train, put the headphones on to walk home,
read again in bed, and it is always where you left off, with the sentence
being narrated marked on the page when you want it.

It exists because every audiobook app and every ebook reader feels the
same, and none of them treats the two editions of one book as one book.
The difference between "fine" and "I would never switch" lives in a dozen
small behaviours that nobody bothers to get right: resume, speed, loudness,
sleep, a page that turns the moment you ask, a book that opens where you
were before you notice it opening. And in one big one: your place belongs
to you, not to a store.

Some books are read for the joy of them and some for the good of them: a
novel on holiday, and the philosophy that takes a winter. Ribbon is a home
for both. Enjoying a book asks for a place that's never lost and a page
that turns at once, and Ribbon has those. Studying one asks for more: a
steady pace through the slow parts, a way to mark what stops you, a
notebook that keeps what you thought, and a way back to the very sentence,
on the page and in the narrator's voice, years later. Ribbon lays out every
line itself and knows where the narrator is in every one, so it can do
that better than a reader or a player alone.

## What it refuses to be

**Not a DRM client.** Ribbon never opens an AAX file or an EPUB locked with
DRM. Removing DRM from what you bought is a personal decision made with
existing tools, outside this product. Shipping it would put the whole
project under the DMCA anti-trafficking clause and tie it to key schemes
that change whenever their owners like. The line is simple: if the audio
plays in ffmpeg without a key and the EPUB opens without one, it is yours
to read and hear here.

**Not a store, not a social network.** No catalogue, no recommendations, no
friends. The library is your books, in your folders or on your own server.

**Not someone else's service.** Your own computer, or your own server for
your own people; nothing in the cloud. A server runs on a machine you choose,
for the people you invite ([SERVER.md](SERVER.md)). No store, no tracking, no
one else's service. The one door out is the one you open yourself: an
assistant given a key to your server's comics (below). Looking a book's
details up, Audible's descriptions or ComicVine's comics, is another you
open yourself: off until you turn it on, it sends only what names the book
([BOOK-DETAILS.md](BOOK-DETAILS.md)).

**Not two apps.** A book you own as audio and as an EPUB is one book with one
place, and reading it is as much the product as hearing it. Not a reader
for every format: EPUBs and comics (CBZ, CBR or PDF) without DRM, the way the
audio is files without DRM. No MOBI. An EPUB is text Ribbon can
set itself. A comic is pages it shows as they are, and a PDF is read the
same way, as its pages and nothing more: never searched, reflowed or read
along with.

**Not a productivity app.** Studying a book is slow by nature, and Ribbon
keeps to its pace rather than pushing. A plan for a book is set once, and
after that Ribbon only shows you today's share: no reminder you didn't ask
for, no score, and a missed day is blank, never red. Your notes are yours,
the way your place is: never shown to the other people on your server, and
never sent to an assistant.

## Principles

**Your place is yours.** Every book keeps your place in a small log: where
you were reading, where you were listening, when, on which device. The
newest wins. Alone, the log is a file beside the book. With a server, each
person's log is kept in its database, and comes back as a file in the same
format whenever they ask for it. Either way it's readable, yours to take
away, and it outlives any app or server it passed through.

**Start alone, add a server when you want one.** The desktop needs nothing
else, and alone is not a lesser Ribbon: it is every book, every place and
read-along, on one computer. A server is what you add for more than that:
the iPhone, the iPad and the Apple TV, and other people with places of their
own. Adding one never means starting over: your books move to it with your
place, your bookmarks and your listening history.

**One home for each book.** A book lives in a folder or on a server, so there
is one answer to "where was I?" and never two to reconcile. On a server, each
book is prepared once (covers, loudness, chapters, the read-along) and every
device asks it, so no two devices work a book out twice.

**Thin where you read, whole where you work.** The desktop is Ribbon in
full: a Tauri app that manages the collection and transcribes, with a server
or without one. The apps you read and listen on (the iPhone, the iPad, the
Apple TV, and Android when it comes) are native and thin: they need a server,
and keep nothing of their own but who has signed in. What a thin app needs
worked out is worked out on the server, once, never again in the app
([packages/apple/README.md](../packages/apple/README.md)).

**One place, two editions.** Reading and listening each keep their own exact
place. Switching maps one onto the other: first by chapter and how far
through it, then exactly, from the publisher's read-along data or from
Ribbon's own alignment of the narration to the text. An approximate mapping
never overwrites an exact place.

**The page is the product too.** Ribbon lays out every line itself, in its
own type, so it knows where every word is on every page: pages, scrolling,
an exact place and a highlighted sentence are one problem. Pages follow a
finger and turn the moment they are asked; the whole book scrolls without a
hitch; a book opens to your page before you notice it opening; resizing the
window never loses the text.

**A drawn page is shown as it was drawn.** A comic's pages are pictures, and
the artist already decided where everything goes. Ribbon shows each page
whole, in order, turned the moment it is asked, with the next ones ready
before you reach them. It never crops a page or reflows one, and it never
guesses where the panels are. A page can be read a panel at a time, but
only by panels someone said: you, or an assistant you asked to look at the
page for you, and either of you can change them. The whole page is always
one press away. Your place is a page, kept like any other place.

**An assistant, only when you ask one.** A server offers its comics and
their panels to an assistant of your choosing, through the Model Context
Protocol, so that marking a week's reading is something you can ask for
and go to bed ([COMICS.md](COMICS.md), section 14). This is the one place
Ribbon's pages leave your machines: the assistant sees the pages you send
it to. So it works only with a key the server's admin made by hand, it is
on the server and nowhere else, and Ribbon never calls an assistant
itself. What the assistant does, it does through the same functions an
editor on your screen would, and you can undo all of it. It sees comics,
and never anyone's place, notes or plans.

**Resume is the product.** The moment you press play after a pause is where
audiobook apps win or lose. Rewind scaled to how long you were gone. Two
seconds after ten seconds, thirty after a night, and an offer to replay the
chapter start after a week.

**Never touch the volume knob.** Narrators vary by ten decibels. Every book
plays back at the same loudness, from a one-time scan. You should not know
this feature exists.

**Speed without artefacts.** Per-book speed, pitch-corrected. Silence
trimming shortens gaps rather than deleting them, so two-times never sounds
like a robot. Time remaining is always shown at the current speed.

**Chapters are real and editable.** M4B markers when present, inferred from
file boundaries for multi-file books, and correctable by hand when the
publisher got them wrong. Corrections live beside the book as a file.

**The story is more important than the timer.** Sleep timer ends at a
chapter, fades rather than cuts, and extends with a tap or a shake.

**Platform plumbing is table stakes, not a feature.** Lock screen controls,
headphone buttons, background audio, sample-accurate seeking, and a reader
that is fast on a slow phone must be flawless before anything above is
worth doing. Checked before every release, in the built app
([RELEASING.md](RELEASING.md)).

**Reliable stays reliable.** Version one was to be boringly reliable before
anything was added to it, and it became so: used every day, without a bug.
New work never costs that. Anything new comes with the checks that keep it
working, because what isn't checked breaks quietly (the 0.12.0 resize
regression shipped because nothing covered resizing).

**A pace for the slow books.** Choose when you want to finish a book and
Ribbon works out each day's share from how much is left: in minutes at the
speed you chose for this book, ending at the close of a chapter where one
is near. It counts how far your place has moved, not how long you sat with
it; going back over a hard paragraph counts towards your daily goal, as
any time with your books does, but the share is the ground you covered.
Behind or ahead, it spreads what's left over the days that remain.

**A note belongs to its sentence.** Every highlight, bookmark and note is
pinned to its exact place, on the page and in the narration, and leads back
there in one press: the sentence marked, and the narrator saying it when
you have the book both ways. A book you study keeps a notebook of its own,
its commonplace book, gathering what you marked and what you wrote, and a
note can sit in the margin beside its sentence. Notes are kept like your
place, in the log, readable and yours to take away
([POSITION-FORMAT.md](POSITION-FORMAT.md)).

**Culvert is the plumbing.** Library scanning, import pipelines, loudness
scans, and sync map files are streams and CSV. Ribbon does not reinvent
them.

## Where it has been

**Version one** was one app on one platform, the desktop, with one library
of folders. By 0.12 it played the audiobook and read the EPUB as one book,
with one place in it and read-along between the two. What it shipped, and
how it was built, is in [PLAN.md](PLAN.md).

**Since then**, Ribbon gained a server, the home for the books, the people
you share them with and each person's place ([SERVER.md](SERVER.md)); thin
apps on the iPhone, the iPad and the Apple TV, which stream from it
([packages/apple/README.md](../packages/apple/README.md)); comics, a third
kind of book, read a panel at a time wherever their panels are marked
([COMICS.md](COMICS.md)); and a search that finds a line in your books.

That chapter is finished. The next one is study.

## What comes next

**Study.** The slow books that are good for you, kept at a pace, and the
thoughts they leave kept beside them:

- **A pace for a book.** A day to finish by, and each day's share worked
  out from it.
- **The year on a calendar.** What you're reading in January and in March:
  each book a stretch of days you can drag, and the time each day asks of
  you in view, so a month that asks too much shows before you're in it.
- **A commonplace book.** For every book you study, your highlights,
  bookmarks and notes in one place, each leading back to its sentence, and
  notes in the margin of the page.
- **Search inside a book, and looking up a word.** What any good reader
  does, and what study needs.

**Easy to install, the rest of it.** The desktop's installers and the
server's image are ready as they are. A Mac app that other Macs open
without a warning, and the Apple apps without building them, both wait on
Apple's paid Developer Program.

**Android**, later, as a thin app of its own.

**On the radar, not committed:**

- **Transcribing as a plug-in.** Narration is transcribed on a computer with a
  graphics card, the desktop, and that stays as it is. The most Ribbon would
  do is lift the code that transcribes into a plug-in, so that other people
  could write their own. Something to think about, not for now.

## What success looks like

You put on your headphones in the car. The book starts where you left it in
the kitchen, rewinds just enough that you catch the sentence you were in the
middle of, at the speed you chose for this narrator, at the same volume as
the last book. At night you open the book instead, and it is on the page
where the narrator stopped, the page under your thumb before you have
finished reaching for it. You never opened the app to make any of that
happen. You have not thought about where the files are in months.

In January you choose a slow book you have meant to read for years, and a
day in March to finish it by. Most mornings, Home says what today asks:
twenty minutes, to the end of Book IV. You listen on a walk, and a line
stops you; you mark it without breaking stride. That evening the line is in
the book's notebook, and touching it opens the page with the sentence lit,
and the narrator saying it. You miss a week in February, and nothing scolds
you: the days left each ask a little more. In March the book is finished,
its calendar amber but for a week in February, and its notebook is yours.

The app disappears. The book is what is left.
