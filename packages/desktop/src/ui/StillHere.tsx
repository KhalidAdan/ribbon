import { formatDuration } from "@ribbon/core/speed";
import { useAppState, useController } from "./store";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { useKept } from "./modal";

/** Still here?'s minutes in words: "45 minutes", "an hour", "2 hours". */
export function stillHereWords(minutes: number): string {
  if (minutes === 60) return "an hour";
  if (minutes % 60 === 0) return `${minutes / 60} hours`;
  if (minutes === 90) return "an hour and a half";
  return `${minutes} minutes`;
}

/**
 * Still here? (core/still-here.ts): a book paused after playing on with
 * nobody touching the computer, asking once someone is back. It offers to
 * go back to where it was when they were last there, as the Apple app
 * offers to go back to where they dozed off, or to keep listening from
 * where it paused. Put away, the book stays paused.
 */
export function StillHereAsk() {
  const c = useController();
  const live = useAppState((s) => s.stillHereAsked);
  const title = useAppState((s) => (s.stillHereAsked && s.books.find((b) => b.book.id === s.stillHereAsked!.bookId)?.book.title) || "The book");
  const pausedMs = useAppState((s) => (s.current?.book.book.id === s.stillHereAsked?.bookId ? s.player.positionMs : null));
  // Kept while it leaves, so its words don't change on the way out.
  const [asked, closed] = useKept(live);
  if (!asked) return null;
  // Worth going back to only when it's well behind where the book paused.
  const back = asked.awakeMs !== null && pausedMs !== null && asked.awakeMs < pausedMs - 30_000 ? asked.awakeMs : null;

  return (
    <Dialog
      open={live !== null}
      onClose={() => c.dismissStillHere()}
      onClosed={closed}
      labelId="still-here-title"
      title="Still here?"
      description={`Nobody touched the computer for ${stillHereWords(asked.minutes)}, so ${title} paused.${back !== null ? ` You were last here at ${formatDuration(back)}.` : ""}`}
      actions={
        <>
          {back !== null && (
            <Button variant="ghost" onClick={() => void c.answerStillHere("there")}>
              Go back to {formatDuration(back)}
            </Button>
          )}
          <Button variant="primary" onClick={() => void c.answerStillHere("paused")}>
            Keep listening
          </Button>
        </>
      }
    >
      {/* Nothing more to say than the description: room before the footer. */}
      <div className="h-5 shrink-0" />
    </Dialog>
  );
}
