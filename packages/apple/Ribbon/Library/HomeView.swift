import SwiftUI

/// Home (docs/NAVIGATION.md), as the desktop's (packages/desktop/src/ui/HomePane.tsx): what to read or hear now.
/// The book you're in, large, on a wash of its own cover's colour, with one button to carry on; then rows of covers:
/// the rest of what you're in the middle of, the next book of each series you've begun, the series, what came in
/// lately. On an iPhone, where Stats has no tab, the way to it; at the foot, the way into the bookcase. On the TV the
/// focus starts on the one button.
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var focused: Bool

    var body: some View {
        let library = model.library
        ScrollView {
            VStack(alignment: .leading, spacing: 72.scaled) {
                if let library, library.loaded {
                    if library.books.isEmpty {
                        Text("No books on \(model.host) yet. The server's admin adds them from a folder.").font(.ui(28)).foregroundStyle(Color.ink2).screenEdges(horizontal: 96, vertical: 56)
                    } else {
                        content(library)
                    }
                } else {
                    Text(library?.problem ?? "Asking \(model.host) for its books…").font(.ui(28)).foregroundStyle(Color.ink2).screenEdges(horizontal: 96, vertical: 56)
                }
            }
            // The whole width, whatever is in it: the canvas, not the TV's own blur, either side of a short line.
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Color.canvas.ignoresSafeArea())
        // The books, and how far through each, again each time Home shows: after the player, after another device.
        .task { await model.loadLibrary() }
        .onChange(of: model.library?.loaded, initial: true) { _, loaded in
            // The cards arrive after the screen is up: the focus goes to the one button, to carry on.
            if loaded == true { focused = true }
        }
    }

    @ViewBuilder
    private func content(_ library: Library) -> some View {
        let underway = library.inProgress
        let listening = model.listening
        // The book playing first; else the one you were in last; else the newest, to start.
        let hero = listening?.book ?? underway.first ?? library.newest(1).first
        if let hero {
            Hero(book: hero, focused: $focused)
        }
        VStack(alignment: .leading, spacing: 72.scaled) {
            let rest = underway.filter { $0.id != hero?.id }
            if !rest.isEmpty {
                CoverRow(title: "Continue", description: rest.count == 1 ? "One more book in progress." : "\(rest.count) more books in progress, most recent first.") {
                    ForEach(rest.prefix(20)) { book in BookCover(book: book) }
                }
            }
            let next = library.upNext
            if !next.isEmpty {
                CoverRow(title: "Up next", description: "The next book in each series you’ve started.") {
                    ForEach(next) { n in BookCover(book: n.book, note: "\(n.place) · \(n.series.name)", series: n.series) }
                }
            }
            let series = library.series
            if !series.isEmpty {
                CoverRow(title: "Series", description: "\(series.count) series, in the order you listen.", seeAll: { model.showSeries() }) {
                    ForEach(series.prefix(12)) { s in SeriesCover(series: s) }
                }
            }
            let newest = library.newest(12)
            if newest.count > 1 {
                CoverRow(title: "Recently added", description: "The newest on your shelf first.", seeAll: { model.showBooks() }) {
                    ForEach(newest) { book in BookCover(book: book) }
                }
            }
            if !Place.shown.contains(.stats) { StatsRow() }
            if !library.shelved.isEmpty { BookcaseInvitation(library: library) }
        }
        .screenEdges(horizontal: 96, vertical: 0)
        .padding(.bottom, 56.scaled)
    }
}

/// The book you're in, large: its cover, its title in the book's own face, who wrote and reads it, where you are, and
/// the one thing to do. Behind it, a wash of the cover's own colour, as a book's page has (docs/DESIGN.md, section 4).
/// Playing, it says so and pauses; a book begun carries on; with nothing begun, the newest, to start.
private struct Hero: View {
    @Environment(AppModel.self) private var model
    @Environment(\.narrow) private var narrow
    let book: ServerBook
    var focused: FocusState<Bool>.Binding

    var body: some View {
        let library = model.library
        let listening = model.listening?.book.id == book.id ? model.listening : nil
        let progress = library?.progress(of: book)
        let begun = listening != nil || (progress.map { $0.started && !$0.finished } ?? false)
        let fraction = listening.map { Double($0.positionMs) / Double(max(1, $0.durationMs)) } ?? library?.fraction(of: book) ?? 0
        // On a phone, the cover above the words, all of it centred.
        let along: HorizontalAlignment = narrow ? .center : .leading
        let edge: Alignment = narrow ? .center : .leading
        let layout = narrow ? AnyLayout(VStackLayout(alignment: .center, spacing: 40.scaled)) : AnyLayout(HStackLayout(alignment: .center, spacing: 72.scaled))
        layout {
            Button { model.open(book) } label: {
                CoverView(book: book, size: narrow ? 360 : 420)
            }
            .buttonStyle(CoverStyle())
            .accessibilityLabel("\(book.title): its page")
            VStack(alignment: along, spacing: 14.scaled) {
                Text(label(listening: listening, begun: begun)).font(.ui(24)).foregroundStyle(Color.ink2)
                Text(book.title).font(.book(narrow ? 46 : 64, weight: 500)).foregroundStyle(Color.ink).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                let byline = [book.author.isEmpty ? nil : "by \(book.author)", book.narrator.isEmpty ? nil : "read by \(book.narrator)"].compactMap { $0 }.joined(separator: " · ")
                if !byline.isEmpty { Text(byline).font(.ui(24)).foregroundStyle(Color.ink2).lineLimit(2) }
                if begun {
                    VStack(alignment: along, spacing: 12.scaled) {
                        Text(listening.map { "\(Format.left(Format.atSpeed($0.durationMs - $0.positionMs, $0.speed))) left" } ?? library?.standing(of: book) ?? "")
                            .font(.ui(24)).foregroundStyle(Color.ink).monospacedDigit()
                        ProgressLine(fraction: fraction)
                    }
                    .frame(maxWidth: 560.scaled, alignment: edge)
                    .padding(.top, 18.scaled)
                }
                HStack(spacing: 20.scaled) {
                    primary(listening: listening, begun: begun)
                    if listening != nil {
                        Button { model.showPlayer() } label: { Text("The player") }.buttonStyle(RibbonButtonStyle())
                    } else {
                        Button { model.open(book) } label: { Text("Its page") }.buttonStyle(RibbonButtonStyle())
                    }
                }
                .padding(.top, 28.scaled)
                #if os(tvOS)
                .focusSection()
                #endif
                if model.opening == book.id || model.problem != nil {
                    Text(model.problem ?? "Opening…").font(.ui(22)).foregroundStyle(Color.ink2)
                }
            }
            .multilineTextAlignment(narrow ? .center : .leading)
            .frame(maxWidth: 1000.scaled, alignment: edge)
        }
        .frame(maxWidth: .infinity, alignment: edge)
        .padding(.horizontal, narrow ? 20 : 96.scaled)
        .padding(.top, narrow ? 24 : 56.scaled)
        .padding(.bottom, narrow ? 32 : 64.scaled)
        .background { Wash(book: book) }
    }

    private func label(listening: Listening?, begun: Bool) -> String {
        if let listening { return listening.playing ? "Listening now" : "Paused" }
        guard begun else { return "New on your shelf" }
        return book.audio ? "Continue listening" : "Continue reading"
    }

    /// Play or pause what's playing; carry on with a book begun; start a new one. Read, for a book that's only read.
    @ViewBuilder
    private func primary(listening: Listening?, begun: Bool) -> some View {
        Group {
            if let listening {
                Button { if listening.playing { listening.pause() } else { Task { _ = await listening.carryOn() } } } label: {
                    Label(listening.playing ? "Pause" : "Play", systemImage: listening.playing ? "pause.fill" : "play.fill")
                }
            } else if book.audio {
                Button { Task { await model.listen(to: book) } } label: {
                    Label(begun ? "Continue" : "Listen", systemImage: "play.fill")
                }
            } else {
                Button { Task { await model.read(book) } } label: {
                    Label(begun ? "Continue reading" : "Read", systemImage: "book.fill")
                }
            }
        }
        .buttonStyle(RibbonButtonStyle(kind: .primary))
        .focused(focused)
    }
}

/// A wash of a book's cover behind Home's first band: the picture itself, blurred until only its colours are left,
/// fading into the canvas towards the foot and the far side, so the words sit on the canvas's own dark.
private struct Wash: View {
    let book: ServerBook

    var body: some View {
        GeometryReader { space in
            CoverView(book: book, size: 400)
                .scaleEffect(max(space.size.width, space.size.height) / 400.scaled * 1.2)
                .frame(width: space.size.width, height: space.size.height)
                .blur(radius: 90)
                .saturation(1.4)
                .opacity(0.55)
                .clipped()
        }
        .overlay {
            LinearGradient(colors: [Color.canvas.opacity(0.2), Color.canvas.opacity(0.75), Color.canvas], startPoint: .top, endPoint: .bottom)
        }
        .overlay {
            LinearGradient(colors: [Color.canvas.opacity(0.0), Color.canvas.opacity(0.6)], startPoint: .leading, endPoint: .trailing)
        }
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// On an iPhone, where the tab bar has room for five places and Stats has none, the way to it from Home: one row,
/// with today's minutes against the daily goal where there is one.
private struct StatsRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button { model.showStats() } label: {
            HStack(spacing: 20.scaled) {
                Image(systemName: "chart.bar.fill").font(.system(size: 26.scaled, weight: .medium)).foregroundStyle(Color.ink2)
                VStack(alignment: .leading, spacing: 4.scaled) {
                    Text("Your stats").font(.ui(26, weight: 500)).foregroundStyle(Color.ink)
                    Text("Your time with your books, your streaks, and what you finished.").font(.ui(22)).foregroundStyle(Color.ink2)
                }
                Spacer(minLength: 16.scaled)
                Image(systemName: "chevron.right").font(.system(size: 20.scaled, weight: .semibold)).foregroundStyle(Color.ink3)
            }
            .padding(24.scaled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 20.scaled).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: 20.scaled).stroke(Color.line))
        }
        .buttonStyle(LiftStyle(radius: 20))
    }
}
