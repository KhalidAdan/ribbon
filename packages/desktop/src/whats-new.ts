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
  {
    version: "0.53.0",
    points: [
      "The bookcase opens without loading your covers: only the cover of the book in hand is fetched, and it comes into focus as it arrives.",
      "On the bookcase the arrow keys go from book to book, and carry on from a shelf's end to the next shelf.",
    ],
  },
];
