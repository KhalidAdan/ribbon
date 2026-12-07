import SwiftUI

/// The places always on screen, as tabs, in the same order on every device (docs/NAVIGATION.md): what to read now,
/// every book, every series, search, your stats, and the settings, always last. The iPhone's tab bar has room for
/// five, so there Stats is on Home, at the foot, as DC's app has five tabs on a phone and six on an iPad.
enum Place: String, CaseIterable, Hashable, Identifiable {
    case home, books, series, search, stats, settings

    var id: String { rawValue }

    /// The places this device shows as tabs.
    static var shown: [Place] {
        Look.phone ? [.home, .books, .series, .search, .settings] : allCases
    }

    /// Its name, as its tab says it, and the way back from a screen over it.
    var name: String {
        switch self {
        case .home: return "Home"
        case .books: return "Books"
        case .series: return "Series"
        case .search: return "Search"
        case .stats: return "Stats"
        case .settings: return "Settings"
        }
    }

    /// Its glyph in the tab bar. The TV's bar is words alone.
    var glyph: String {
        switch self {
        case .home: return "house.fill"
        case .books: return "books.vertical.fill"
        case .series: return "square.stack.fill"
        case .search: return "magnifyingglass"
        case .stats: return "chart.bar.fill"
        case .settings: return "gearshape.fill"
        }
    }
}

/// The places as tabs, each with its own screens one over the other: a book's page, the player, the reader. Menu
/// goes back a screen on the TV, and the focus comes back to what opened it; the iPad's and iPhone's way back is at
/// the top of each screen. Over them all, what the narration brings up on its own: a chapter's card, Still
/// listening?, the end of the book, and the passages while it's paused.
struct Screens: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        let listening = model.listening
        TabView(selection: $model.place) {
            ForEach(Place.shown) { place in
                PlaceStack(place: place)
                    .tabItem { Label(place.name, systemImage: place.glyph) }
                    .tag(place)
            }
        }
        // The tab you're on in ink, the others a step back: amber is your place in a book, never a tab.
        .tint(Color.ink)
        #if os(tvOS)
        // Menu on a place goes back to Who's reading, on a TV that asks who's reading, as the library's did.
        .onExitCommand(perform: model.asksWhoIsReading && model.path.isEmpty ? { model.switchReader() } : nil)
        #endif
        #if MEASURE
        .task { await SpeedPass.shared.run(model) }
        #endif
        #if os(iOS)
        // The iPhone may lie on its side on the bookcase's page and in a comic, and nowhere else (Turning.swift).
        .onChange(of: model.path.last == .bookcase || model.path.last == .comic, initial: true) { _, mayTurn in Turning.allowSideways(mayTurn) }
        .onDisappear { Turning.allowSideways(false) }
        #endif
        .overlay(alignment: .bottom) {
            if let listening, listening.dozing.asked != nil {
                StillListening().padding(.bottom, 72.scaled).transition(.opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .overlay {
            if let listening, let index = listening.card {
                ChapterCard(listening: listening, index: index).transition(.wipe)
            }
        }
        .overlay {
            if let passages = model.passages {
                PassagesView(passages: passages).transition(.opacity)
            }
        }
        .overlay(alignment: .top) {
            if let met = model.goal?.met {
                GoalNote(met: met)
                    .padding(.top, 24.scaled)
                    .onTapGesture { model.goal?.dismiss() }
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.3), value: model.goal?.met)
        .animation(.easeInOut(duration: 0.5), value: listening?.card)
        .animation(.easeOut(duration: 0.4), value: listening?.dozing.asked)
        .animation(.easeInOut(duration: 1.2), value: model.passages == nil)
        .fullScreenCover(isPresented: Binding(get: { model.finished != nil }, set: { if !$0 { model.closeFinished() } })) {
            if let finished = model.finished { FinishedView(listening: finished) }
        }
    }
}

/// One place and the screens opened over it. The player, the reader, a comic and the bookcase take the whole
/// screen, the tab bar with it; a book's page keeps it, so the places are a press away from there too. On the
/// iPhone and the iPad, what's playing is a bar along the foot of every screen of the place, over the tab bar.
private struct PlaceStack: View {
    @Environment(AppModel.self) private var model
    let place: Place

    var body: some View {
        NavigationStack(path: Binding(get: { model.paths[place] ?? [] }, set: { model.paths[place] = $0 })) {
            root
                #if os(iOS)
                // Scrolled, a place goes under the status bar, which stays on the canvas.
                .overlay(alignment: .top) {
                    Color.canvas.ignoresSafeArea(edges: .top).frame(height: 0).allowsHitTesting(false)
                }
                #endif
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: AppModel.Screen.self) { screen in
                    Group {
                        switch screen {
                        case .book(let book, let series): BookView(book: book, openedFrom: series, kept: model.library?.details[book.id]).wayBack()
                        case .player: PlayerView().wayBack()
                        case .search: SearchView().wayBack()
                        case .settings: SettingsView().wayBack()
                        case .stats: StatsView().wayBack()
                        case .books(let by): BooksView(by: by).wayBack()
                        // The bookcase puts its own way back where it wants it: on an iPhone on its side, beside the shelf.
                        case .bookcase: BookcaseView()
                        case .reader:
                            if let reading = model.reading {
                                ReaderView(session: reading.session, layout: reading.layout) { model.closeReader() }
                            }
                        case .comic:
                            // By touch on the iPad and the iPhone (ComicView.swift), by the remote on the TV (ComicViewTV.swift).
                            if let comic = model.comic {
                                ComicView(session: comic) { model.closeComic() }
                            }
                        }
                    }
                    .toolbar(.hidden, for: .navigationBar)
                    .toolbar(Self.coversAll(screen) ? .hidden : .automatic, for: .tabBar)
                }
        }
        #if os(iOS)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let listening = model.listening, !(model.paths[place]?.last.map(Self.coversAll) ?? false) {
                NowPlayingBar(listening: listening)
            }
        }
        #endif
    }

    @ViewBuilder
    private var root: some View {
        switch place {
        case .home: HomeView()
        case .books: BooksView(by: nil)
        case .series: SeriesListView()
        case .search: SearchView()
        case .stats: StatsView()
        case .settings: SettingsView()
        }
    }

    /// A screen that takes the whole screen, tab bar and all. On the TV every screen over a place does, as a TV app's
    /// pages do.
    static func coversAll(_ screen: AppModel.Screen) -> Bool {
        #if os(tvOS)
        return true
        #else
        switch screen {
        case .player, .reader, .comic, .bookcase: return true
        default: return false
        }
        #endif
    }
}

#if os(iOS)
/// What's playing, along the foot of every place above the tab bar: its cover, its title and how long is left, and
/// play or pause. Pressed, it opens the player.
private struct NowPlayingBar: View {
    @Environment(AppModel.self) private var model
    let listening: Listening

    var body: some View {
        HStack(spacing: 16.scaled) {
            Button { model.showPlayer() } label: {
                HStack(spacing: 18.scaled) {
                    CoverView(book: listening.book, size: 64)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(listening.book.title).font(.ui(22, weight: 500)).foregroundStyle(Color.ink).lineLimit(1)
                        Text("\(Format.left(Format.atSpeed(listening.durationMs - listening.positionMs, listening.speed))) left")
                            .font(.ui(19)).foregroundStyle(Color.ink2).monospacedDigit().lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(listening.book.title), \(listening.playing ? "playing" : "paused"). Opens the player.")
            Button { if listening.playing { listening.pause() } else { Task { _ = await listening.carryOn() } } } label: {
                Image(systemName: listening.playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(Color.ink)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(listening.playing ? "Pause" : "Play")
        }
        .padding(.leading, 10)
        .padding(.trailing, 6)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color.raised))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lineStrong))
        // How far through, as a hairline along its foot, in amber: your place.
        .overlay(alignment: .bottom) {
            GeometryReader { space in
                Capsule().fill(Color.place)
                    .frame(width: space.size.width * min(1, Double(listening.positionMs) / Double(max(1, listening.durationMs))), height: 2)
            }
            .frame(height: 2)
            .padding(.horizontal, 14)
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }
}
#endif
