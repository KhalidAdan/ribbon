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
  {
    version: "0.54.0",
    points: [
      "Press ? for every key Ribbon answers to.",
      "After Ribbon updates itself, it says what changed. That's this, and Settings keeps the last few versions.",
      "An author's or a narrator's name on a book's page leads to everything of theirs you have.",
      "A server's admin has People under Settings: who is on the server, a link to invite someone, and a way to sign someone out everywhere.",
      "On the iPhone, the iPad and the TV: a list of every book, type that follows your device's text size, and comics read with the iPhone on its side.",
    ],
  },
];
