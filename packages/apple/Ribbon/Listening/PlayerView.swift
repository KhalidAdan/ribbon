import SwiftUI

/// The full player, as the desktop's (packages/desktop/src/ui/PlayerPane.tsx), laid out
/// across the TV: where you are as a sentence at the top; the book, the
/// chapter's progress and the transport on the left; what you can change
/// about listening, and the book's chapters, on the right. The focus starts
/// on play; Menu goes back where you came from, and the narration plays on.
/// An iPad held upright has the settings under the book, scrolling with it.
/// A phone gives the book its first screenful, centred, and the settings are
/// a scroll away (`PhoneNowPlaying`).
struct PlayerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.upright) private var upright
    @Environment(\.narrow) private var narrow
    @State private var chapters = false
    @State private var bookmarks = false
    /// A bookmark just made, its note being written.
    @State private var noting: ServerBookmark?
    @FocusState private var playFocused: Bool

    var body: some View {
        ZStack {
            Color.canvas.ignoresSafeArea()
            if let listening = model.listening {
                let settings = VStack(alignment: .leading, spacing: 40.scaled) {
                    ListeningGroup(listening: listening)
                    ThisBookGroup(listening: listening, chapters: $chapters, bookmarks: $bookmarks, noting: $noting)
                }
                Group {
                    if narrow {
                        GeometryReader { space in
                            ScrollView {
                                VStack(spacing: 24) {
                                    // The first screenful, less its edges and the peek at the settings' label under it.
                                    PhoneNowPlaying(listening: listening, playFocused: $playFocused, height: space.size.height - 2 * 16 - PhoneNowPlaying.peek)
                                    settings
                                }
                                .screenEdges(horizontal: 96, vertical: 56)
                            }
                        }
                    } else if upright {
                        ScrollView {
                            VStack(alignment: .leading, spacing: 48.scaled) {
                                Header(listening: listening)
                                NowPlaying(listening: listening, playFocused: $playFocused)
                                settings
                            }
                            .screenEdges(horizontal: 96, vertical: 56)
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 48.scaled) {
                            Header(listening: listening)
                            HStack(alignment: .top, spacing: 96.scaled) {
                                NowPlaying(listening: listening, playFocused: $playFocused)
                                    .frame(width: 660.scaled)
                                ScrollView {
                                    settings.padding(24.scaled)
                                }
                                .padding(-24.scaled)
                                .scrollClipDisabled()
                            }
                        }
                        .screenEdges(horizontal: 96, vertical: 56)
                    }
                }
                .defaultFocus($playFocused, true)
                // Come to from the end of the book before, the focus would stay where that card's button was.
                .onAppear { playFocused = true }
                .sheet(isPresented: $chapters) { ChapterSheet(listening: listening) { chapters = false } }
                .sheet(isPresented: $bookmarks) { BookmarkSheet(listening: listening) { bookmarks = false } }
                .sheet(item: $noting) { bookmark in NoteSheet(listening: listening, bookmark: bookmark) { noting = nil } }
                // Bookmarks made on other devices since.
                .task(id: listening.book.id) { await listening.bookmarks.load() }
            } else {
                Text("Choose a book from your library to start listening.").font(.ui(28)).foregroundStyle(Color.ink2)
            }
        }
    }
}

/// The way back, and where you are, in one sentence beside a rule. The iPad's way back is a button above it.
private struct Header: View {
    let listening: Listening

    var body: some View {
        VStack(alignment: .leading, spacing: 14.scaled) {
            #if os(tvOS)
            HStack(spacing: 10) {
                Text("Library").foregroundStyle(Color.ink3)
                Text("›").foregroundStyle(Color.ink3)
                Text(listening.book.title).foregroundStyle(Color.ink2)
            }
            .font(.ui(22))
            .lineLimit(1)
            #endif
            Text(listening.whereYouAre(namingTheChapter: true))
                .font(.ui(26)).foregroundStyle(Color.ink).monospacedDigit()
                .padding(.leading, 18.scaled)
                .overlay(alignment: .leading) { Rectangle().fill(Color.lineStrong).frame(width: 2) }
        }
    }
}

extension Listening {
    /// "Chapter 4, 12% through, 9h 40m left at 1.25×." A chapter by its own name, never its place among the
    /// markers, which count the credits too; left out where the chapter is named just above.
    fileprivate func whereYouAre(namingTheChapter: Bool) -> String {
        let percent = durationMs > 0 ? positionMs * 100 / durationMs : 0
        let left = Format.left(Format.atSpeed(durationMs - positionMs, speed))
        let where_ = namingTheChapter && chapters.count > 1 ? chapter.map { "\($0.title), " } ?? "" : ""
        return "\(where_)\(percent)% through, \(left) left\(speed != 1 ? " at \(Format.speed(speed))" : "")."
    }

    /// Who wrote the book and who reads it, in one line.
    fileprivate var byline: String {
        "\(book.author.isEmpty ? "Unknown author" : book.author)\(book.narrator.isEmpty ? "" : ", read by \(book.narrator)")"
    }

    /// Whether an offer is waiting to be taken or let go (`Offers`).
    fileprivate var offering: Bool { dozedOffer != nil || resumeOffer != nil }
}

/// The book in the middle, on the TV and the iPad: its cover with its title and who wrote and reads it beside it, the
/// chapter's progress, and the transport.
private struct NowPlaying: View {
    let listening: Listening
    var playFocused: FocusState<Bool>.Binding

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 36.scaled) {
                CoverView(book: listening.book, size: 300)
                VStack(alignment: .leading, spacing: 10.scaled) {
                    Text(listening.book.title).font(.ui(36, weight: 600)).foregroundStyle(Color.ink).lineLimit(3)
                    Text(listening.byline).font(.ui(24)).foregroundStyle(Color.ink2).lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            ChapterProgress(listening: listening)
                .padding(.top, 56.scaled)
            Transport(listening: listening, playFocused: playFocused)
                .padding(.top, 40.scaled)
            if listening.offering {
                Offers(listening: listening)
                    .padding(.top, 28.scaled)
            } else {
                Text(listening.playing ? " " : "Paused").font(.ui(22)).foregroundStyle(Color.ink3).padding(.top, 20.scaled)
            }
        }
    }
}

/// The book on a phone, its first screenful: the cover as large as the screen leaves room for, everything centred
/// under it, and where you are in the book as a sentence at the foot. `height` is the screenful, less its edges.
private struct PhoneNowPlaying: View {
    let listening: Listening
    var playFocused: FocusState<Bool>.Binding
    let height: CGFloat

    /// How much of what's under the first screenful shows at its foot: the label of the settings, so they can be
    /// found by scrolling.
    static let peek: CGFloat = 52

    var body: some View {
        CoverFirst(height: height) {
            CoverView(book: listening.book, size: 300, fills: true)
            VStack(spacing: 24) {
                VStack(spacing: 6) {
                    Text(listening.book.title).font(.ui(36, weight: 600)).foregroundStyle(Color.ink).lineLimit(2)
                    Text(listening.byline).font(.ui(24)).foregroundStyle(Color.ink2).lineLimit(2)
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                ChapterProgress(listening: listening)
                Transport(listening: listening, playFocused: playFocused)
                VStack(spacing: 16) {
                    // The chapter is named over the progress line.
                    let whereYouAre = listening.whereYouAre(namingTheChapter: false)
                    Text(listening.playing ? whereYouAre : "Paused, \(whereYouAre)")
                        .font(.ui(22)).foregroundStyle(Color.ink2).monospacedDigit()
                        .multilineTextAlignment(.center)
                    if listening.offering { Offers(listening: listening) }
                }
            }
        }
    }
}

/// The phone player's first screenful, as two views: the cover, and the rest. The rest keeps its own height at the
/// foot; the cover is as large as the room above it allows, never wider than the screen, and centred in that room.
/// Where the person's type is so large that the cover would be smaller than `smallest`, it stays that size and the
/// screenful grows, to be scrolled.
private struct CoverFirst: Layout {
    let height: CGFloat
    var spacing: CGFloat = 28
    var smallest: CGFloat = 120

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 0
        guard subviews.count == 2 else { return CGSize(width: width, height: height) }
        let (side, rest) = measure(width, subviews)
        return CGSize(width: width, height: max(height, side + spacing + rest))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard subviews.count == 2 else { return }
        let (side, rest) = measure(bounds.width, subviews)
        let room = bounds.height - rest - spacing
        subviews[0].place(at: CGPoint(x: bounds.midX, y: bounds.minY + (room - side) / 2), anchor: .top, proposal: ProposedViewSize(width: side, height: side))
        subviews[1].place(at: CGPoint(x: bounds.minX, y: bounds.maxY - rest), anchor: .topLeading, proposal: ProposedViewSize(width: bounds.width, height: rest))
    }

    /// The cover's side and the rest's height, at this width.
    private func measure(_ width: CGFloat, _ subviews: Subviews) -> (side: CGFloat, rest: CGFloat) {
        let rest = subviews[1].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
        return (max(smallest, min(width, height - spacing - rest)), rest)
    }
}

/// The chapter's progress: its name and what's left of it, a line, and the time into it and its length. The timeline
/// is the chapter: books run ten hours and more, and a whole-book line barely moves.
private struct ChapterProgress: View {
    let listening: Listening

    var body: some View {
        let chapter = listening.chapter
        let start = chapter?.startMs ?? 0
        let length = chapter.map { $0.endMs - $0.startMs } ?? listening.durationMs
        let inChapter = min(length, max(0, listening.positionMs - start))
        VStack(alignment: .leading, spacing: 12.scaled) {
            if let chapter {
                HStack(alignment: .firstTextBaseline) {
                    Text(chapter.title).font(.ui(26, weight: 500)).foregroundStyle(Color.ink).lineLimit(1)
                    Spacer()
                    Text("-\(Format.duration(Format.atSpeed(length - inChapter, listening.speed)))").font(.ui(22)).foregroundStyle(Color.ink3).monospacedDigit()
                }
            }
            ProgressLine(fraction: length > 0 ? Double(inChapter) / Double(length) : 0).frame(height: 6.scaled)
            HStack {
                Text(Format.duration(inChapter))
                Spacer()
                Text(Format.duration(length))
            }
            .font(.ui(20)).foregroundStyle(Color.ink3).monospacedDigit()
        }
        // Read aloud as one thing: the chapter, and how far through it the narration is.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(chapter?.title ?? "The book")
        .accessibilityValue("\(Format.spoken(inChapter)) of \(Format.spoken(length))")
    }
}

/// Back a chapter, back thirty seconds, play or pause, on thirty seconds, on a chapter. On a phone they spread across
/// its width, the outer two at the progress line's ends.
private struct Transport: View {
    let listening: Listening
    var playFocused: FocusState<Bool>.Binding
    @Environment(\.narrow) private var narrow

    var body: some View {
        if narrow {
            HStack(spacing: 0) {
                previous
                Spacer(minLength: 8)
                back
                Spacer(minLength: 8)
                play
                Spacer(minLength: 8)
                forward
                Spacer(minLength: 8)
                next
            }
        } else {
            HStack(spacing: 36.scaled) {
                previous
                back
                play
                forward
                next
            }
        }
    }

    private var previous: some View {
        Button { listening.chapter(by: -1) } label: { Image(systemName: "backward.end.fill") }
            .buttonStyle(RoundButtonStyle(size: 72))
            .accessibilityLabel("Previous chapter")
    }

    private var back: some View {
        Button { listening.skip(by: -Listening.skipMs) } label: { Image(systemName: "gobackward.30") }
            .buttonStyle(RoundButtonStyle(size: 80))
            .accessibilityLabel("Back 30 seconds")
    }

    private var play: some View {
        Button { listening.playPause() } label: { Image(systemName: listening.playing ? "pause.fill" : "play.fill") }
            .buttonStyle(RoundButtonStyle(size: 112, primary: true))
            .focused(playFocused)
            .accessibilityLabel(listening.playing ? "Pause" : "Play")
    }

    private var forward: some View {
        Button { listening.skip(by: Listening.skipMs) } label: { Image(systemName: "goforward.30") }
            .buttonStyle(RoundButtonStyle(size: 80))
            .accessibilityLabel("Forward 30 seconds")
    }

    private var next: some View {
        Button { listening.chapter(by: 1) } label: { Image(systemName: "forward.end.fill") }
            .buttonStyle(RoundButtonStyle(size: 72))
            .accessibilityLabel("Next chapter")
    }
}

/// What's offered on coming back, if anything: to go back to where you dozed off, or to start the chapter over.
private struct Offers: View {
    let listening: Listening

    var body: some View {
        if let ms = listening.dozedOffer {
            Offer(words: "You dozed off around \(Format.duration(ms))\(chapterOf(ms).map { ", in \(listening.chapters[$0].title)" } ?? "").", take: "Go back to where you dozed off", action: listening.goBackToDozed, dismiss: listening.dozing.forget)
        } else if let offer = listening.resumeOffer {
            Offer(words: "You were away for \(Format.away(offer.awayMs)). Start this chapter over?", take: "Start it over", action: listening.restartChapter, dismiss: listening.dismissResumeOffer)
        }
    }

    private func chapterOf(_ ms: Int) -> Int? {
        listening.chapters.count > 1 ? listening.chapters.lastIndex { $0.startMs <= ms } : nil
    }
}

/// Something offered on resuming, once, quietly, as the desktop's (packages/desktop/src/ui/ResumeOffer.tsx): a line, the way to take
/// it, and Keep going, which lets it go. Down from the transport reaches it. On a phone, one above the other.
private struct Offer: View {
    let words: String
    let take: String
    let action: () -> Void
    let dismiss: () -> Void
    @Environment(\.narrow) private var narrow

    var body: some View {
        VStack(spacing: 16.scaled) {
            Text(words).font(.ui(22)).foregroundStyle(Color.ink2).multilineTextAlignment(.center).monospacedDigit()
            let choices = narrow ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 14.scaled))
            choices {
                Button(take, action: action).buttonStyle(SmallButtonStyle())
                Button("Keep going", action: dismiss).buttonStyle(SmallButtonStyle())
            }
        }
        .padding(.horizontal, 24.scaled)
        .padding(.vertical, 18.scaled)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 14.scaled).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: 14.scaled).stroke(Color.line))
    }
}

/// Speed and the sleep timer, as the desktop's Listening group.
private struct ListeningGroup: View {
    let listening: Listening

    var body: some View {
        Rows(label: "Listening") {
            Row(title: "Speed", description: listening.speed != 1 ? "Kept for this book, on every device. \(Format.left(Format.atSpeed(listening.durationMs - listening.positionMs, listening.speed))) left at this speed." : "Kept for this book, on every device.") {
                HStack(spacing: 18.scaled) {
                    Button { listening.setSpeed(listening.speed - Listening.speedStep) } label: { Image(systemName: "minus") }
                        .buttonStyle(RoundButtonStyle(size: 52))
                        .accessibilityLabel("Slower")
                    Text(Format.speed(listening.speed)).font(.ui(26, weight: 500)).foregroundStyle(Color.ink).frame(width: 90.scaled)
                    Button { listening.setSpeed(listening.speed + Listening.speedStep) } label: { Image(systemName: "plus") }
                        .buttonStyle(RoundButtonStyle(size: 52))
                        .accessibilityLabel("Faster")
                }
            }
            SleepRow(listening: listening)
        }
    }
}

/// The sleep timer as one row: the choices, or what is left with a way to add time or stop (packages/desktop/src/ui/SleepControl.tsx).
/// On a phone the choices take two rows.
private struct SleepRow: View {
    let listening: Listening
    @Environment(\.narrow) private var narrow

    var body: some View {
        VStack(alignment: .leading, spacing: 18.scaled) {
            HStack(alignment: .firstTextBaseline, spacing: 14.scaled) {
                Image(systemName: "moon.fill").font(.system(size: 22.scaled)).foregroundStyle(listening.sleep == nil ? Color.ink3 : Color.ink)
                VStack(alignment: .leading, spacing: 4.scaled) {
                    Text("Sleep timer").font(.ui(26, weight: 500)).foregroundStyle(Color.ink)
                    // Counting down by the second while it's on.
                    TimelineView(.periodic(from: .now, by: 1)) { _ in
                        Text(status).font(.ui(22)).foregroundStyle(Color.ink2).monospacedDigit()
                    }
                }
            }
            HStack(spacing: 12.scaled) {
                if listening.sleep == nil && narrow {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) { minutes([15, 30, 45]) }
                        HStack(spacing: 8) {
                            minutes([60])
                            endOfChapter
                        }
                    }
                } else if listening.sleep == nil {
                    minutes([15, 30, 45, 60])
                    endOfChapter
                } else {
                    Button("+15 min") { listening.extendSleep(by: 15) }.buttonStyle(SmallButtonStyle())
                    Button("Turn off") { listening.sleep(after: nil) }.buttonStyle(SmallButtonStyle())
                }
            }
            .padding(.leading, narrow ? 0 : 36.scaled)
        }
        .padding(.horizontal, 22.scaled)
        .padding(.vertical, 18.scaled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10.scaled).fill(Color.raised))
    }

    private func minutes(_ choices: [Int]) -> some View {
        ForEach(choices, id: \.self) { minutes in
            Button("\(minutes) min") { listening.sleep(after: minutes) }.buttonStyle(SmallButtonStyle())
        }
    }

    private var endOfChapter: some View {
        Button("End of chapter") { listening.sleepAtChapterEnd() }.buttonStyle(SmallButtonStyle())
    }

    private var status: String {
        switch listening.sleep {
        case nil: "Fades out, and stops at a chapter's end if you like."
        case .endOfChapter: "At the end of this chapter"
        case .at: "\(Format.duration(listening.sleepLeftMs ?? 0)) left\(listening.playing ? "" : ", waiting while paused")"
        }
    }
}

/// The book's chapters, reading along, and what it says about itself.
private struct ThisBookGroup: View {
    @Environment(AppModel.self) private var model
    let listening: Listening
    @Binding var chapters: Bool
    @Binding var bookmarks: Bool
    @Binding var noting: ServerBookmark?
    @State private var moreAbout = false
    @State private var marking = false

    var body: some View {
        let count = listening.chapters.count
        Rows(label: "This book") {
            Button { chapters = true } label: {
                Row(title: "Chapters") { Text(count > 1 ? listening.chapter?.title ?? "" : String(count)) }
            }
            .buttonStyle(LiftStyle.row())
            Button {
                guard !marking else { return }
                marking = true
                Task {
                    // Kept at once, then a note offered for it, as the desktop's player offers one.
                    noting = await listening.bookmarkHere()
                    marking = false
                }
            } label: {
                Row(title: "Bookmark this moment", description: "Kept on every device, with a note if you like.") { Image(systemName: "bookmark") }
            }
            .buttonStyle(LiftStyle.row())
            Button { bookmarks = true } label: {
                Row(title: "Bookmarks", description: listening.bookmarks.all.isEmpty ? Self.howToBookmark : nil) { Text(String(listening.bookmarks.all.count)) }
            }
            .buttonStyle(LiftStyle.row())
            if listening.book.ebook {
                Button { Task { await model.readAlong(listening.book) } } label: {
                    Row(title: model.opening == listening.book.id ? "Opening…" : "Read along", description: "The text, with the sentence being read marked.") { Image(systemName: "book") }
                }
                .buttonStyle(LiftStyle.row())
            }
            if let about = listening.detail.book.description, !about.isEmpty {
                Button { withAnimation(.easeOut(duration: 0.2)) { moreAbout.toggle() } } label: {
                    VStack(alignment: .leading, spacing: 8.scaled) {
                        Text("About").font(.ui(26, weight: 500)).foregroundStyle(Color.ink)
                        Text(about).font(.ui(22)).foregroundStyle(Color.ink2).lineSpacing(6.scaled).lineLimit(moreAbout ? nil : 4).multilineTextAlignment(.leading)
                        Text(moreAbout ? "Less" : "More").font(.ui(20, weight: 500)).foregroundStyle(Color.ink3)
                    }
                    .padding(.horizontal, 22.scaled)
                    .padding(.vertical, 18.scaled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 10.scaled).fill(Color.raised))
                }
                .buttonStyle(LiftStyle.row())
            }
        }
    }

    #if os(tvOS)
    static let howToBookmark = "Bookmark this moment, or hold Select on the words in Read along to keep them."
    #else
    static let howToBookmark = "Bookmark this moment, or hold the words in Read along to keep them."
    #endif
}

/// Every chapter, the one playing marked in amber: choosing one plays from its start.
private struct ChapterSheet: View {
    let listening: Listening
    let onDone: () -> Void
    @FocusState private var focused: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 28.scaled) {
            SectionHeader(title: "Chapters", description: "\(listening.chapters.count) in \(listening.book.title).") {
                SheetDone(action: onDone)
            }
            ScrollView {
                VStack(spacing: 4.scaled) {
                    ForEach(Array(listening.chapters.enumerated()), id: \.offset) { index, chapter in
                        let now = index == listening.chapterIndex
                        Button {
                            listening.play(from: chapter.startMs)
                            onDone()
                        } label: {
                            HStack(spacing: 24.scaled) {
                                Text(String(index + 1)).font(.ui(22)).foregroundStyle(Color.ink3).monospacedDigit().frame(width: 56.scaled, alignment: .trailing)
                                Text(chapter.title).font(.ui(26, weight: now ? 500 : 400)).foregroundStyle(Color.ink).lineLimit(1)
                                Spacer(minLength: 24.scaled)
                                Text(Format.duration(chapter.endMs - chapter.startMs)).font(.ui(22)).foregroundStyle(Color.ink3).monospacedDigit()
                            }
                            .padding(.vertical, 16.scaled)
                            .padding(.leading, 16.scaled)
                            .padding(.trailing, 24.scaled)
                            .background(RoundedRectangle(cornerRadius: 12.scaled).fill(now ? Color.raised : Color.clear))
                            .overlay(alignment: .leading) {
                                if now { Capsule().fill(Color.place).frame(width: 4.scaled).padding(.vertical, 14.scaled) }
                            }
                        }
                        .buttonStyle(LiftStyle.row(radius: 12))
                        .focused($focused, equals: index)
                    }
                }
                .padding(24.scaled)
            }
            .padding(-24.scaled)
        }
        .screenEdges(horizontal: 64, vertical: 64)
        #if os(tvOS)
        .frame(width: 1100)
        #endif
        .background(Color.surface.ignoresSafeArea())
        .defaultFocus($focused, listening.chapterIndex)
    }
}

/// The book's bookmarks from every device, in the order of the book, as the desktop lists them
/// (packages/desktop/src/ui/BookmarkList.tsx): the words, or the note, with the chapter and the time. Choosing one
/// listens from it; holding Select on one offers its note and to delete it.
private struct BookmarkSheet: View {
    let listening: Listening
    let onDone: () -> Void
    @State private var noting: ServerBookmark?

    var body: some View {
        let all = listening.bookmarks.all
        VStack(alignment: .leading, spacing: 28.scaled) {
            SectionHeader(title: "Bookmarks", description: all.isEmpty ? Self.none : "\(all.count) in \(listening.book.title), on every device.") {
                SheetDone(action: onDone)
            }
            ScrollView {
                VStack(spacing: 4.scaled) {
                    ForEach(all) { bookmark in
                        Button {
                            if let ms = bookmark.ms { listening.play(from: ms) }
                            onDone()
                        } label: {
                            HStack(alignment: .top, spacing: 20.scaled) {
                                Image(systemName: "bookmark.fill").font(.system(size: 20.scaled)).foregroundStyle(Color.place).padding(.top, 4.scaled)
                                VStack(alignment: .leading, spacing: 6.scaled) {
                                    Text(words(of: bookmark)).font(.ui(24)).foregroundStyle(Color.ink).lineLimit(3).multilineTextAlignment(.leading)
                                    // The words, with a note under them.
                                    if bookmark.quote != nil && !bookmark.note.isEmpty {
                                        Text(bookmark.note).font(.ui(22)).foregroundStyle(Color.ink2).lineLimit(3).multilineTextAlignment(.leading)
                                    }
                                    Text(whereIs(bookmark.ms, in: listening)).font(.ui(20)).foregroundStyle(Color.ink3).monospacedDigit().lineLimit(1)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.vertical, 16.scaled)
                            .padding(.horizontal, 20.scaled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(LiftStyle.row(radius: 12))
                        .contextMenu {
                            Button(bookmark.note.isEmpty ? "Add a note" : "Change the note") { noting = bookmark }
                            Button("Delete bookmark", role: .destructive) {
                                Task { try? await listening.bookmarks.remove(bookmark) }
                            }
                        }
                    }
                }
                .padding(24.scaled)
            }
            .padding(-24.scaled)
        }
        .screenEdges(horizontal: 64, vertical: 64)
        #if os(tvOS)
        .frame(width: 1100)
        #endif
        .background(Color.surface.ignoresSafeArea())
        .sheet(item: $noting) { bookmark in NoteSheet(listening: listening, bookmark: bookmark) { noting = nil } }
    }

    #if os(tvOS)
    private static let none = "None yet. Bookmark this moment in the player, or in Read along hold Select on a sentence to keep it."
    #else
    private static let none = "None yet. Bookmark this moment in the player, or in Read along hold a sentence to keep it."
    #endif

    /// The words it marks, or its note, or that it's a moment.
    private func words(of bookmark: ServerBookmark) -> String {
        if let quote = bookmark.quote { return "\u{201C}\(quote.replacingOccurrences(of: "\n\n", with: " "))\u{201D}" }
        if !bookmark.note.isEmpty { return bookmark.note }
        return "Bookmark at \(Format.duration(bookmark.ms ?? 0))"
    }

}

/// Where a bookmark is: "Chapter II The Council with the Munchkins · 11:03", as the desktop's list says it.
@MainActor
private func whereIs(_ ms: Int?, in listening: Listening) -> String {
    guard let ms else { return "In the text" }
    let chapter = listening.chapters.last { $0.startMs <= ms }?.title
    return [chapter, Format.duration(ms)].compactMap { $0 }.joined(separator: " · ")
}

/// A bookmark's note, typed or said (the TV's keyboard listens, as Search's field does), kept on every device.
/// Empty takes it away.
private struct NoteSheet: View {
    let listening: Listening
    let bookmark: ServerBookmark
    let onDone: () -> Void
    @State private var note = ""
    @State private var problem: String?
    @State private var keeping = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 28.scaled) {
            SectionHeader(title: bookmark.note.isEmpty ? "Add a note" : "Change the note", description: "Bookmarked: \(whereIs(bookmark.ms, in: listening)).") {
                SheetDone(action: onDone)
            }
            TextField("Say or type a note", text: $note, axis: .vertical)
                .font(.ui(28))
                .lineLimit(1...4)
                .focused($focused)
                .ribbonField()
            if let problem {
                Text(problem).font(.ui(22)).foregroundStyle(Color.ink2)
            }
            HStack(spacing: 24.scaled) {
                Button(keeping ? "Keeping…" : "Keep note") { keep() }
                    .buttonStyle(RibbonButtonStyle(kind: .primary))
                Button("Cancel", action: onDone)
                    .buttonStyle(RibbonButtonStyle())
            }
            Spacer(minLength: 0)
        }
        .screenEdges(horizontal: 64, vertical: 64)
        #if os(tvOS)
        .frame(width: 1100)
        #endif
        .background(Color.surface.ignoresSafeArea())
        .onAppear {
            note = bookmark.note
            focused = true
        }
    }

    private func keep() {
        guard !keeping else { return }
        keeping = true
        Task {
            do {
                try await listening.bookmarks.setNote(note, on: bookmark)
                onDone()
            } catch {
                problem = error.localizedDescription
            }
            keeping = false
        }
    }
}

/// A small raised button, as the sleep timer's choices are: lit in inverted ink with the focus.
struct SmallButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Lift(configuration: configuration)
    }

    private struct Lift: View {
        let configuration: Configuration
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .font(.ui(22, weight: 500))
                .lineLimit(1)
                .fixedSize()
                .foregroundStyle(focused ? Color.canvas : Color.ink)
                .padding(.horizontal, 20.scaled)
                .padding(.vertical, 10.scaled)
                .background(RoundedRectangle(cornerRadius: 10.scaled).fill(focused ? Color.ink : Color.white.opacity(0.06)))
                .overlay(RoundedRectangle(cornerRadius: 10.scaled).stroke(focused ? Color.clear : Color.line))
                .scaleEffect(configuration.isPressed ? Pressed.button(settlingTo: 1.02) : focused ? 1.08 : 1)
                .lifts(focused: focused, pressed: configuration.isPressed)
        }
    }
}

/// Done, at the top of a sheet on the iPad, which has no Menu to close it with; on the TV, nothing.
private struct SheetDone: View {
    let action: () -> Void

    var body: some View {
        #if os(iOS)
        Button("Done", action: action).buttonStyle(RibbonButtonStyle())
        #endif
    }
}
