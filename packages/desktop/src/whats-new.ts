import type { ReleaseNotes } from "@ribbon/core/whats-new";

/**
 * What changed in each version, the newest first: what Ribbon shows after it
 * has updated itself, and under Settings (ui/WhatsNew.tsx). A release adds
 * its own at the top (docs/RELEASING.md, section 3), in the words of its
 * notes on GitHub, cut to the lines someone would notice. Only the last few
 * versions are kept.
 */
export const RELEASES: readonly ReleaseNotes[] = [
  {
    version: "0.59.0",
    points: [
      "The year on a calendar: every book with a pace as a bar across the months, its days gone filled in where you did that day's share. Open it from Calendar on Today, on Stats, or in a book's pace.",
      "Drag a bar's end to move the day you'll finish by, or drag a book you haven't begun to another week or month. Undo puts it back; the arrow keys move a day, Shift a week.",
      "Under the calendar, what each day asks of you, all your paces together, beside what you've spent lately: a month that asks too much shows before you're in it. Plan a book from there, to begin today or on a day to come.",
    ],
  },
  {
    version: "0.58.0",
    points: [
      "A pace for a book you mean to finish: from a book's menu, Finish by… Choose a day, or minutes a day, and the days of the week that count, and Ribbon works out each day's share, to the end of a chapter where it can.",
      "Home has Today: every book with a pace and what today asks of it, with a tick once it's done. Several books can have one at once. Miss a day and what's left is shared over the days still to come.",
      "When your paces ask much more than you've spent with your books lately, Today says so, plainly, and leaves the choice to you.",
    ],
  },
  {
    version: "0.57.0",
    points: [
      "Add a book, in Settings beside Add a folder: a folder that is one book's own goes onto the server as that one book. Added as a folder, each audio file loose in it became a book of its own, so an audiobook in thirty MP3s became thirty books.",
    ],
  },
  {
    version: "0.56.2",
    points: [
      "Books play their chapters in the right order when their files are tagged wrong: a book put together from several releases, like The Two Towers and The Return of the King, and an intro that played at the end. Read along follows them all the way through.",
    ],
  },
  {
    version: "0.56.1",
    points: [
      "Read along works on every device for a book in several MP3s. Some, like The Lord of the Rings, read along on the computer that transcribed them and nowhere else, because the server turned their transcripts away.",
      "A book whose transcript the server won't take no longer keeps the books behind it waiting.",
    ],
  },
  {
    version: "0.56.0",
    points: [
      "Still here?: when a book plays on with nobody there for 45 minutes, Ribbon pauses it and asks Still here? when you're back, with a way back to where you dozed off. On the iPhone and the iPad it counts while the screen is locked; on the desktop, while nobody touches the computer. Choose the minutes, or Never, in Settings: the same on every device.",
      "Clear history, from a book's menu: where you are, every listen-through and the time you spent with it go from every device, and the book starts again as one you haven't begun. Bookmarks stay.",
      "On the iPhone and the iPad, Read along has the previous and next chapter beside play, and the chapter's name opens every chapter to jump to.",
    ],
  },
  {
    version: "0.55.1",
    points: [
      "PDFs read from a server have their photos again. Magazines like White Dwarf keep theirs in a form the server drew as nothing; their pages and covers are drawn again.",
      "On the iPhone, the player fills the screen, centred, and so do Home's book and the end of a book.",
    ],
  },
  {
    version: "0.55.0",
    points: [
      "Ribbon finds its way by places, always at the top: Home, Books, Series, Search, Stats and Settings.",
      "Home leads with the book you're in, large, then rows of covers: what's in progress, the next book in each series you've started, your series, and what came in lately.",
      "Books is every book you have, as covers, with the filters always in reach. Series is every series.",
      "Search is a place of its own: browse by author, narrator or genre before you type, and find series and people as well as books and lines. / still goes straight to it.",
      "On the iPhone, the iPad and the TV, the same places in the tab bar; while a book plays, a bar above the tabs opens the player.",
    ],
  },
  {
    version: "0.54.1",
    points: ["Reading a comic by its panels, the page no longer flashes when it changes: the page you're on stays until the next is ready."],
  },
];
