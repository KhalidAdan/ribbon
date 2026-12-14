import { describe, expect, it } from "vitest";
import { wordIndex } from "@ribbon/core/reading/anchors";
import { matchTranscript, narrationLanguage, placeStretch, stretchesOf, untranscribed } from "@ribbon/core/reading/transcript";
import { mergeTranscripts, transcriptFromRows, transcriptRows, withMinutesOf } from "@ribbon/core/reading/narration";
import { alignBook } from "@ribbon/core/reading/align";
import { EBOOK_FORMAT, type Ebook } from "@ribbon/core/ebook";
import { BookText } from "@ribbon/core/reading/booktext";

const paras = [
  "The waygate hung in the void before them. It was a giant circle of wraithbone, and at fully forty feet across it dwarfed the Aeldari who stood before it.",
  "Eluadhri watched the runes along its rim kindle one by one. ‘Is it ready?’ she asked. Jurilan did not answer at once.",
  "Somewhere beyond, the webway waited, older than any of them, patient as stone.",
];

function book(): Ebook {
  return {
    format: EBOOK_FORMAT,
    meta: { title: "T", authors: [], identifiers: [] },
    layout: "reflowable",
    sections: [{ href: "a.xhtml", linear: true, overlay: null, chars: paras.join("").length, blocks: paras.map((t) => ({ k: "p" as const, runs: [{ t }] })) }],
    toc: [],
  };
}

const at = (s: string) => paras.join("").indexOf(s);

describe("matching a transcribed stretch to the text", () => {
  it("puts a checkpoint where each phrase begins, through mishearings and skipped words", () => {
    const index = wordIndex(new BookText(book()));
    const said = [
      { startMs: 61_000, endMs: 64_200, words: " The waygate hung in the void before them." },
      { startMs: 64_200, endMs: 70_000, words: " It was a giant circle of wraith bone and at fully 40 feet across it dwarfed the Eldar who stood before it." },
      { startMs: 70_400, endMs: 74_000, words: " Eloadri watched the runes along its rim kindle one by one." },
      { startMs: 74_000, endMs: 76_500, words: " Is it ready, she asked." },
    ];
    const m = matchTranscript(index, said, 0, 10_000);
    expect(m.matched / m.heard).toBeGreaterThan(0.8);
    expect(m.anchors).toEqual([
      { ms: 61_000, chars: at("The waygate") },
      { ms: 64_200, chars: at("It was") },
      // Eloadri is too far from Eluadhri to be sure of: the phrase is placed by its next word, a share of the way in.
      { ms: 70_400 + Math.round(3600 / 11), chars: at("watched") },
      { ms: 74_000, chars: at("Is it ready") },
    ]);
  });

  it("places a phrase by a later word at that word's own time, when the model gave each word's", () => {
    const index = wordIndex(new BookText(book()));
    // "Eloadri" isn't sure enough to place by; "watched" is, at the moment it was said, not a share of the phrase in.
    const said = [{ startMs: 70_400, endMs: 74_000, words: " Eloadri watched the runes along its rim kindle one by one.", wordMs: [70_400, 71_150, 71_500, 71_700, 72_000, 72_200, 72_400, 72_700, 73_100, 73_300, 73_600] }];
    expect(matchTranscript(index, said, 0, 10_000).anchors).toEqual([{ ms: 71_150, chars: at("watched") }]);
    // Times that don't fit its words are a guess no better than its share of the phrase.
    expect(matchTranscript(index, [{ ...said[0]!, wordMs: [70_400, 71_150] }], 0, 10_000).anchors).toEqual([{ ms: 70_400 + Math.round(3600 / 11), chars: at("watched") }]);
  });

  it("finds nothing in text the stretch is not from", () => {
    const index = wordIndex(new BookText(book()));
    const m = matchTranscript(index, [{ startMs: 0, endMs: 9000, words: "This is Audible. Voidscarred, by Mike Brooks, narrated by somebody else entirely, copyright twenty twenty five." }], 0, 10_000);
    expect(m.anchors).toEqual([]);
  });
});

describe("the narration, a minute at a time", () => {
  it("is heard in the same minutes everywhere: from the start of each file, the last one shorter", () => {
    expect(stretchesOf([{ durationMs: 90_000 }, { durationMs: 60_500 }])).toEqual([
      { startMs: 0, endMs: 60_000, file: 0, offset: 0 },
      { startMs: 60_000, endMs: 90_000, file: 0, offset: 60_000 },
      // Under a second left over is no stretch of its own.
      { startMs: 90_000, endMs: 150_000, file: 1, offset: 0 },
    ]);
  });

  it("is placed in the text where the pairing puts it, each phrase found starting at its checkpoint", () => {
    const text = new BookText(book());
    const alignment = alignBook(text, [{ title: "One", startMs: 60_000, endMs: 80_000 }], 80_000, { generated: false, fixes: [], heard: new Map(), anchors: [] });
    const said = [
      { startMs: 61_000, endMs: 64_200, words: "The waygate hung in the void before them." },
      { startMs: 64_300, endMs: 65_000, words: "Uh." },
    ];
    const placed = placeStretch(wordIndex(text), alignment, { startMs: 60_000, endMs: 80_000 }, said);
    expect(placed.said).toEqual([
      { ...said[0], chars: at("The waygate") },
      { ...said[1], chars: null },
    ]);
    expect(placed.anchors).toEqual([{ ms: 61_000, chars: at("The waygate") }]);
  });

  it("is merged from every device that heard it: every stretch, each phrase once, nothing taken away", () => {
    const theirs = transcriptFromRows(transcriptRows({ spans: new Map([[0, 60_000]]), heardBy: new Map([[0, "ggml-small-q5_1"]]), said: [{ startMs: 1000, endMs: 2000, words: "Before", chars: 4 }] }));
    const ours = { spans: new Map([[60_000, 120_000]]), heardBy: new Map([[60_000, "ggml-small-q5_1"]]), said: [{ startMs: 1000, endMs: 2000, words: "Before", chars: 5 }, { startMs: 61_000, endMs: 62_000, words: "After", chars: 90 }] };
    const both = mergeTranscripts(theirs, ours);
    expect([...both.spans]).toEqual([
      [0, 60_000],
      [60_000, 120_000],
    ]);
    // The same phrase heard twice is one, and this device's word for where it is wins.
    expect(both.said).toEqual(ours.said);
    expect(transcriptRows(both).map((r) => r.start_ms)).toEqual(["0", "1000", "60000", "61000"]);
  });

  it("counts only the minutes a named model heard, one with nothing said in it too, and hears again every one from before (#152)", () => {
    const t = transcriptFromRows([
      // From before Ribbon named the model: one with something heard in it, one with nothing, perhaps a clip that failed.
      { start_ms: "0", end_ms: "60000", words: "", chars: "" },
      { start_ms: "1000", end_ms: "3000", words: "Chapter one.", chars: "0" },
      { start_ms: "60000", end_ms: "120000", words: "", chars: "" },
      // Heard by small, with nothing said in it: music.
      { start_ms: "120000", end_ms: "180000", words: "", chars: "", heard_by: "ggml-small-q5_1" },
      // Heard by small, with a phrase.
      { start_ms: "180000", end_ms: "240000", words: "", chars: "", heard_by: "ggml-small-q5_1" },
      { start_ms: "181000", end_ms: "183000", words: "Chapter two.", chars: "40" },
    ]);
    expect([...t.spans.keys()]).toEqual([120_000, 180_000]);
    expect([...t.heardBy]).toEqual([
      [120_000, "ggml-small-q5_1"],
      [180_000, "ggml-small-q5_1"],
    ]);
    // What was heard in a minute from before goes with it, so a minute heard again is never the old hearing and the new mixed.
    expect(t.said.map((x) => x.words)).toEqual(["Chapter two."]);
    // As its rows again, the model with each minute, and each word's time with its phrase.
    const rows = transcriptRows({ spans: new Map([[0, 60_000]]), heardBy: new Map([[0, "ggml-small-q5_1"]]), said: [{ startMs: 1000, endMs: 3000, words: "Chapter one.", chars: 0, wordMs: [1000, 1900] }] });
    expect(rows).toEqual([
      { start_ms: "0", end_ms: "60000", words: "", chars: "", heard_by: "ggml-small-q5_1", word_ms: "" },
      { start_ms: "1000", end_ms: "3000", words: "Chapter one.", chars: "0", heard_by: "", word_ms: "1000 1900" },
    ]);
    expect(transcriptFromRows(rows).said[0]!.wordMs).toEqual([1000, 1900]);
  });

  it("doesn't count a minute where whisper heard one line over and over, so it's heard again (#165)", () => {
    const loop = Array.from({ length: 14 }, (_, k) => ({ start_ms: String(70_000 + k * 2000), end_ms: String(72_000 + k * 2000), words: "Do not let your heart be broken!", chars: "" }));
    const t = transcriptFromRows([
      { start_ms: "0", end_ms: "60000", words: "", chars: "", heard_by: "ggml-small-q5_1" },
      { start_ms: "1000", end_ms: "3000", words: "Fire upon anything that comes within range!", chars: "40" },
      { start_ms: "60000", end_ms: "120000", words: "", chars: "", heard_by: "ggml-small-q5_1" },
      ...loop,
    ]);
    expect([...t.spans.keys()]).toEqual([0]);
    expect(t.said.map((x) => x.words)).toEqual(["Fire upon anything that comes within range!"]);
  });

  it("is a server's, with only the minutes it hasn't that this device heard: each minute one transcript's, never both", () => {
    const server = { spans: new Map([[0, 60_000]]), heardBy: new Map([[0, "ggml-small-q5_1"]]), said: [{ startMs: 1000, endMs: 2000, words: "Before", chars: 4 }] };
    const here = { spans: new Map([[0, 60_000], [60_000, 120_000]]), heardBy: new Map([[0, "ggml-base-q5_1"], [60_000, "ggml-base-q5_1"]]), said: [{ startMs: 1100, endMs: 2000, words: "Before it", chars: 4 }, { startMs: 61_000, endMs: 62_000, words: "After", chars: 90 }] };
    const both = withMinutesOf(server, here);
    expect([...both.spans]).toEqual([
      [0, 60_000],
      [60_000, 120_000],
    ]);
    expect([...both.heardBy]).toEqual([
      [0, "ggml-small-q5_1"],
      [60_000, "ggml-base-q5_1"],
    ]);
    // The first minute is the server's alone; the second, which it hasn't, this device's.
    expect(both.said.map((s) => s.words)).toEqual(["Before", "After"]);
  });

  it("takes another machine's minutes for the same ones when their files' lengths differ by a rounding (#328)", () => {
    // The first files of The Fellowship of the Ring, as the desktop's reader rounds them and as ffprobe does.
    const desktop = [3_708_921, 4_186_386, 3_402_975, 1_954_615, 1_741_743].map((durationMs) => ({ durationMs }));
    const server = [3_708_922, 4_186_387, 3_402_975, 1_954_615, 1_741_744].map((durationMs) => ({ durationMs }));
    const spans = new Map(stretchesOf(desktop).map((x) => [x.startMs, x.endMs]));
    expect(untranscribed(server, spans)).toEqual([]);
    // A minute never heard is still missing: its neighbours don't stand for it.
    const gone = stretchesOf(desktop)[100]!;
    spans.delete(gone.startMs);
    expect(untranscribed(server, spans).map((x) => [x.file, x.offset])).toEqual([[gone.file, gone.offset]]);
    // Nor does a file's last second and a bit stand for the start of the next file.
    const short = [{ durationMs: 61_001 }, { durationMs: 60_000 }];
    expect(untranscribed(short, new Map([[0, 60_000], [60_000, 61_001]])).map((x) => x.startMs)).toEqual([61_001]);
  });

  it("doesn't keep a minute twice when two machines start it a few milliseconds apart (#328)", () => {
    const server = { spans: new Map([[60_000, 120_000]]), heardBy: new Map([[60_000, "ggml-small-q5_1"]]), said: [{ startMs: 61_000, endMs: 62_000, words: "After", chars: 90 }] };
    const here = { spans: new Map([[59_998, 119_998]]), heardBy: new Map([[59_998, "ggml-small-q5_1"]]), said: [{ startMs: 60_998, endMs: 61_998, words: "After it", chars: 90 }] };
    expect(withMinutesOf(server, here)).toEqual(server);
  });

  it("is heard in the EPUB's language, else the audiobook's, as two letters", () => {
    expect(narrationLanguage("en-GB", "fr")).toBe("en");
    expect(narrationLanguage("", "eng")).toBe("en");
    expect(narrationLanguage(undefined, "")).toBeNull();
  });
});
