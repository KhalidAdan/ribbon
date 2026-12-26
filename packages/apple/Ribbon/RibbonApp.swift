import Lamplit
import Observation
import OSLog
import SwiftUI

/// Ribbon on the Apple TV: the books on your Ribbon server, a page for each,
/// the player, and the reader, where the text is on the screen and the
/// sentence being read is marked as the narration goes. Everything the TV
/// shows comes from the server (docs/SERVER.md, section 8): it keeps only who
/// has signed in on it. The iPad runs the same app, by touch (packages/apple/README.md).
@main
struct RibbonApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase
    #if os(iOS)
    @UIApplicationDelegateAdaptor(Turning.self) private var turning
    #endif

    init() {
        // Lamplit's shelves in Ribbon's colours and faces, before any is drawn: the library's invitation draws spines
        // before the bookcase is ever opened.
        LamplitStyle.current = LamplitStyle(
            canvas: Look.canvas,
            place: Look.place,
            text: { size, weight in Faces.text(size: size, weight: weight) },
            ui: { size, weight in Faces.ui(size: size, weight: weight) }
        )
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if model.server != nil {
                    Screens()
                } else if model.adding || model.people.isEmpty {
                    SignInView()
                } else {
                    PeopleView()
                }
            }
            // Every press and touch, seen first: who's awake, and what wakes the passages.
            .background(WatchTheRemote())
            .environment(model)
            .preferredColorScheme(.dark)
            #if os(iOS)
            .modifier(SaysWhichWayUp())
            .modifier(FollowsTextSize())
            #endif
            .onChange(of: phase, initial: true) { _, phase in
                model.inFront = phase == .active
                // Behind the home screen, or locked, nobody is reading.
                guard phase == .active else { return model.wentBehind() }
                // Coming back to the app took a press, which the home screen had.
                Remote.used()
                Task { await model.cameToFront() }
            }
            #if os(iOS)
            // Stopped for someone who may have fallen asleep with the screen locked: asked once they're back (Dozing).
            .alert("Still here?", isPresented: Binding(get: { model.inFront && model.listening?.dozing.askOnReturn == true }, set: { if !$0 { model.listening?.dozing.answered() } }), presenting: model.listening) { listening in
                if listening.dozedOffer != nil {
                    Button("Go back to where you dozed off") { listening.goBackToDozed() }
                }
                Button("Keep listening") { if !listening.playing { listening.playPause() } }
                Button("Not now", role: .cancel) {}
            } message: { listening in
                Text(StillHereWords.paused(after: model.stillHereMinutes, dozedAt: listening.dozedOffer))
            }
            #endif
        }
    }
}

#if os(iOS)
/// What "Still here?" says, on coming back to a book that paused with the screen locked.
enum StillHereWords {
    static func paused(after minutes: Int, dozedAt ms: Int?) -> String {
        let away = minutes % 60 == 0 ? (minutes == 60 ? "an hour" : "\(minutes / 60) hours") : "\(minutes) minutes"
        let dozed = ms.map { " You dozed off around \(Format.duration($0))." } ?? ""
        return "After \(away) with the screen locked, the book paused.\(dozed)"
    }
}

/// Tells every screen whether it's held upright (`upright`) and whether it's as narrow as a phone (`narrow`), and
/// again as it turns or its window changes.
private struct SaysWhichWayUp: ViewModifier {
    @State private var upright = false
    @State private var narrow = false

    func body(content: Content) -> some View {
        content
            .environment(\.upright, upright)
            .environment(\.narrow, narrow)
            .background {
                GeometryReader { space in
                    Color.clear.onChange(of: space.size, initial: true) { _, size in
                        upright = size.height > size.width
                        narrow = size.width < 500
                    }
                }
            }
    }
}
#endif

/// What the app is showing: who's reading, everyone who can, their library,
/// the book they're listening to, and the screens open over the library.
/// A TV and an iPad are shared, so they open on Who's reading, as Jellyfin
/// does, even with one person signed in. A phone is one person's: it goes
/// straight to their library, and asks only when several people use it.
/// Each person's library and places are their own, from their own sign-in.
@MainActor
@Observable
final class AppModel {
    /// A screen over the library.
    enum Screen: Hashable {
        /// A book's page, with the id of the series it was opened from, whose books it lists; nil when it wasn't
        /// opened from a series.
        case book(ServerBook, series: String? = nil)
        case player
        case search
        case reader
        /// A comic open to read (Comic/ComicView.swift).
        case comic
        case settings
        case stats
        case bookcase
        /// The list of every book, or of one person's (Library/BooksView.swift).
        case books(by: BookPerson? = nil)
    }

    struct Reading {
        let session: ReadingSession
        let layout: BookLayout
    }

    /// What the sign-in starts with: the server people here use, and a name when someone's sign-in ran out.
    struct SignInHint {
        var address = ""
        var name = ""
    }

    /// Everyone signed in on this TV.
    private(set) var people: [Account]
    /// Whether a household shares this device (`ThisDevice.shared`).
    @ObservationIgnored private let shared: Bool
    /// Who's reading: the server as they're signed in to it. Nil while choosing.
    private(set) var server: RibbonServer?
    /// Their books, and how far through each they are.
    private(set) var library: Library?
    /// Signing someone else in, from Who's reading.
    private(set) var adding = false
    private(set) var signInHint = SignInHint()
    /// The place on screen: the tab chosen (docs/NAVIGATION.md).
    var place: Place = .home
    /// Each place's screens open over it, the top one last. Each tab keeps its own, so coming back to one finds it
    /// as it was left.
    var paths: [Place: [Screen]] = [:]
    /// The screens open over the place on screen, the top one last.
    var path: [Screen] {
        get { paths[place] ?? [] }
        set { paths[place] = newValue }
    }
    /// The book being listened to: one at a time, which the player and the reader share.
    private(set) var listening: Listening?
    private(set) var reading: Reading?
    /// The comic open to read.
    private(set) var comic: ComicSession?
    /// The book being opened, and what went wrong opening one.
    private(set) var opening: String?
    private(set) var problem: String?
    /// Who read last on this TV, where Who's reading starts.
    private(set) var lastPerson = UserDefaults.standard.string(forKey: "ribbon.lastPerson")
    /// A book that has just played to its end, while its card shows.
    private(set) var finished: Listening?
    /// The person's bookmarked passages, drifting by while a book is paused; nil when they aren't.
    private(set) var passages: [Passage]?
    /// Whether the app is in front, rather than behind the home screen or the screen saver.
    var inFront = true
    /// Whether this person keeps their stretches of listening as sessions, on this TV (docs/POSITION-FORMAT.md, section 3.3).
    private(set) var keepsSessions = true
    /// Their daily goal, and today against it.
    private(set) var goal: DailyGoal?
    /// Their Still here? (packages/core/src/still-here.ts): the minutes a book plays on with nobody there before it
    /// pauses, 0 for never, the same on every device; their server's default until they choose.
    private(set) var stillHereMinutes = 45
    /// Whether the screen is locked (the iPhone's and the iPad's): out of sight, but Still here? counts.
    private(set) var screenLocked = false
    /// Whether they are the server's admin, who may delete its books from the iPad and the iPhone.
    private(set) var isAdmin = false

    /// Paused this long in the player or the reader with nothing pressed, the passages drift by.
    private static let stillFor = Waits.of(5 * 60, quick: 15)
    /// After drifting by this long, they let the TV's own screen saver and sleep have it.
    private static let passagesFor: TimeInterval = 60 * 60
    #if os(iOS)
    /// The book being set again at the Aa sheet's newest choice.
    @ObservationIgnored private var resetting: Task<Void, Never>?
    #endif
    @ObservationIgnored private var passagesSince: Date?
    @ObservationIgnored private var passagesKnown: (at: Date, passages: [Passage])?

    /// The app starting: everyone signed in here comes from the Keychain. A test says who, and on what kind of device.
    init(people: [Account] = People.load(), shared: Bool = ThisDevice.shared) {
        self.people = people
        self.shared = shared
        if people.count == 1, !asksWhoIsReading { choose(people[0]) }
        Task { [weak self] in await self?.watchStillness() }
        #if os(iOS)
        Task { [weak self] in await self?.watchTheLock(locks: true) }
        Task { [weak self] in await self?.watchTheLock(locks: false) }
        #endif
    }

    /// The server's name, as people know it.
    var host: String { server?.account.url.host() ?? "the server" }

    /// The screen under the one in front, which the iPad's way back names: the place, under the first screen over it.
    var beneath: String {
        guard path.count > 1 else { return place.name }
        switch path[path.count - 2] {
        case .book(let book, _): return book.title
        case .player: return "Player"
        case .search: return "Search"
        case .settings: return "Settings"
        case .stats: return "Stats"
        case .bookcase: return "Bookcase"
        case .books(let by): return by?.name ?? "Books"
        case .reader: return "Read along"
        case .comic: return comic?.book.title ?? "Comic"
        }
    }

    // Who's reading --------------------------------------------------------

    /// Whether this device asks who's reading: the app opens there, and the library's Menu goes back to it.
    var asksWhoIsReading: Bool { People.asksWhoIsReading(among: people.count, shared: shared) }

    func signedIn(_ account: Account) {
        people.removeAll { $0.id == account.id }
        people.append(account)
        People.save(people)
        adding = false
        signInHint = SignInHint()
        choose(account)
    }

    func choose(_ account: Account) {
        let server = RibbonServer(account: account)
        self.server = server
        library = Library(server: server)
        paths = [:]
        place = .home
        problem = nil
        lastPerson = account.id
        UserDefaults.standard.set(account.id, forKey: "ribbon.lastPerson")
        keepsSessions = UserDefaults.standard.object(forKey: Self.sessionsKey(account)) as? Bool ?? true
        passagesKnown = nil
        let goal = DailyGoal(server: server)
        self.goal = goal
        Task { await goal.load() }
        stillHereMinutes = 45
        Task { [weak self] in
            let kept = try? await server.stillHere()
            guard let self, let kept, self.server?.account.id == server.account.id else { return }
            self.keepStillHere(kept.minutes)
        }
        isAdmin = false
        #if os(iOS)
        Task { [weak self] in
            let me = try? await server.me()
            guard let self, self.server?.account.id == server.account.id else { return }
            self.isAdmin = me?.isAdmin == true
        }
        #endif
    }

    /// Keep this person's stretches of listening as sessions, or stop: the end of a book can then say how long it took.
    func keepSessions(_ on: Bool) {
        guard let server else { return }
        keepsSessions = on
        listening?.keepsSessions = on
        UserDefaults.standard.set(on, forKey: Self.sessionsKey(server.account))
    }

    /// The minutes there are to choose from for Still here?, as the desktop has them; 0 is never.
    static let stillHereChoices = [0, 15, 30, 45, 60, 90, 120]

    /// The next of the choices after the one now, round again after the last: how the TV's remote chooses.
    var nextStillHere: Int {
        let at = Self.stillHereChoices.firstIndex(of: stillHereMinutes) ?? 0
        return Self.stillHereChoices[(at + 1) % Self.stillHereChoices.count]
    }

    /// Choose Still here?, on every device: the server keeps it unless one was chosen later.
    func chooseStillHere(_ minutes: Int) async {
        guard let server else { return }
        keepStillHere(minutes)
        if let stands = try? await server.chooseStillHere(minutes: minutes), self.server?.account.id == server.account.id {
            keepStillHere(stands.minutes)
        }
    }

    private func keepStillHere(_ minutes: Int) {
        stillHereMinutes = minutes
        listening?.dozing.askAfter = Dozing.after(minutes: minutes)
    }

    #if os(iOS)
    /// The screen locking, or unlocking, as the phone's data protection says (a phone with no passcode never says):
    /// either is a press of the side button, someone there, so Still here? counts from the moment it locked.
    private func watchTheLock(locks: Bool) async {
        let name = locks ? UIApplication.protectedDataWillBecomeUnavailableNotification : UIApplication.protectedDataDidBecomeAvailableNotification
        for await _ in NotificationCenter.default.notifications(named: name) {
            screenLocked = locks
            Remote.used()
        }
    }
    #endif

    /// Back to Who's reading. The narration is the person's, so it stops, and their place is kept.
    func switchReader() {
        reading?.session.close()
        reading = nil
        listening?.stop()
        listening = nil
        finished = nil
        passagesKnown = nil
        paths = [:]
        place = .home
        server = nil
        library = nil
        goal = nil
        isAdmin = false
        problem = nil
    }

    /// Sign someone else in. Most people here use the same server, so its address is there already.
    func addSomeone() {
        signInHint = SignInHint(address: people.last?.url.absoluteString ?? "")
        adding = true
    }

    func cancelAdding() {
        adding = false
    }

    /// Take someone off this TV. Their places stay on the server, for their other devices and the next time.
    func remove(_ account: Account) {
        people.removeAll { $0.id == account.id }
        People.save(people)
        if server?.account.id == account.id { switchReader() }
    }

    /// Their sign-in ran out on the server: they sign in again, their server and name already filled in.
    func signInAgain(_ account: Account) {
        remove(account)
        signInHint = SignInHint(address: account.url.absoluteString, name: account.name)
        adding = true
    }

    // The library ----------------------------------------------------------

    /// Back in front, from the home screen or the lock screen: the person may have listened or read on another device
    /// meanwhile, so the book here goes to where they are, and the shelf says how far through each book they are now.
    func cameToFront() async {
        await listening?.lookAgain()
        await goal?.see(liveMs: liveMs, inFront: inFront)
        if library?.loaded == true { await library?.refreshProgress() }
    }

    /// Listening and reading going on now, not sent to the server yet.
    private var liveMs: Int {
        (listening?.stretchMs ?? 0) + (reading?.session.stretchMs ?? 0) + (comic?.stretchMs ?? 0)
    }

    /// Gone behind the home screen or the lock screen: a stretch of reading ends where it was.
    func wentBehind() {
        reading?.session.endStretch()
        comic?.endStretch()
    }

    /// The books and how far through each, again: the library is shown, or shown again.
    func loadLibrary() async {
        guard let library, let server else { return }
        do {
            try await library.load()
        } catch {
            signInAgain(server.account)
        }
    }

    /// The bookcase: a page of its own on every device. On an iPhone it asks to be turned on its side.
    func openBookcase() {
        if path.last != .bookcase { path.append(.bookcase) }
    }

    /// A book's page. From another book's page, as from its series list, it takes that page's place. Opened from a
    /// series, its card or its list, the page lists that series' books, whatever other series the book is in.
    func open(_ book: ServerBook, in series: Library.Series? = nil) {
        problem = nil
        let page = Screen.book(book, series: series?.id)
        if case .book = path.last {
            path[path.count - 1] = page
        } else {
            path.append(page)
        }
    }

    /// The series a book's page was opened from, the nearest such page on the way back; nil when it wasn't opened
    /// from one.
    func seriesOpened(for book: ServerBook) -> String? {
        for screen in path.reversed() {
            if case .book(let open, let series) = screen, open.id == book.id { return series }
        }
        return nil
    }

    /// Delete a book from the server, as its admin, as the desktop's "Delete from the server…" does: it goes from the
    /// server and from every device that downloaded it, everyone's places in it are kept, and the folder it was added
    /// from isn't touched. Here it goes from the shelf, and its page closes.
    func deleteFromServer(_ book: ServerBook) async {
        guard let server, isAdmin else { return }
        problem = nil
        do {
            try await server.deleteBook(book.id)
        } catch {
            problem = error.localizedDescription
            return
        }
        // Its narration can't play on with its files gone.
        if listening?.book.id == book.id {
            listening?.stop()
            listening = nil
            path.removeAll { $0 == .player }
        }
        path.removeAll { screen in
            if case .book(let open, _) = screen { return open.id == book.id }
            return false
        }
        await loadLibrary()
    }

    // Listening ------------------------------------------------------------

    /// Listen to a book, in the player: from your place, or, when it's finished, again from the start. From the bookcase,
    /// it plays where you are (`showingPlayer` false), so you can carry on looking along the shelf.
    func listen(to book: ServerBook, showingPlayer: Bool = true) async {
        if library?.progress(of: book)?.finished == true { return await startAgain(book, showingPlayer: showingPlayer) }
        await play(book, showingPlayer: showingPlayer) { listening in
            if !listening.playing { await listening.carryOn() }
        }
    }

    /// Start a book again from the beginning, as a new listen-through, as the desktop's Listen again and Start again
    /// from the beginning do; the one before stays in the history.
    func startAgain(_ book: ServerBook, showingPlayer: Bool = true) async {
        await play(book, showingPlayer: showingPlayer) { listening in
            // The stretch playing ends first, so the next one opens the new listen-through.
            if listening.playing { listening.pause() }
            listening.startingAgain = true
            listening.play(from: 0)
        }
    }

    /// Mark a book finished, or not finished after all, on every device, as the desktop's book page does.
    func mark(_ book: ServerBook, finished: Bool) async {
        guard let server else { return }
        problem = nil
        do {
            if finished { _ = try await server.finished(book.id) } else { _ = try await server.unfinished(book.id) }
            await library?.refreshProgress()
        } catch {
            problem = error.localizedDescription
        }
    }

    /// The person's history with a book cleared on every device, as the desktop's Clear history clears it: where they
    /// are, their listen-throughs and the time spent with it. Its bookmarks stay. Playing here, it stops first, and the
    /// last of it reaches the server before the clear does, or it would be the book's history again at once.
    func clearHistory(of book: ServerBook) async {
        guard let server else { return }
        problem = nil
        if let reading, reading.session.book.id == book.id {
            self.reading = nil
            for place in paths.keys { paths[place]?.removeAll { $0 == .reader } }
            await reading.session.closeAndWait()
        }
        if let listening, listening.book.id == book.id {
            self.listening = nil
            if finished?.book.id == book.id { finished = nil }
            for place in paths.keys { paths[place]?.removeAll { $0 == .player } }
            await listening.stopAndWait()
        }
        do {
            try await server.clear(book.id)
        } catch {
            problem = error.localizedDescription
            return
        }
        Dozing.forget(server.account, book)
        await library?.refreshProgress()
    }

    /// A book's narration made ready and started as asked, in the player unless `showingPlayer` is false.
    private func play(_ book: ServerBook, showingPlayer: Bool, _ start: (Listening) async -> Void) async {
        guard opening == nil else { return }
        opening = book.id
        problem = nil
        defer { opening = nil }
        do {
            await start(try await listening(for: book))
            if showingPlayer, path.last != .player { path.append(.player) }
        } catch {
            problem = error.localizedDescription
        }
    }

    /// The player, for the book playing.
    func showPlayer() {
        if listening != nil && path.last != .player { path.append(.player) }
    }

    // Reading along ----------------------------------------------------------

    /// The settings: listening sessions, and who's reading. A place of their own, always the last tab.
    func showSettings() {
        place = .settings
    }

    /// What you've been listening to: a place of its own, but on an iPhone, where the tab bar has room for five,
    /// a screen over Home, from the foot of Home.
    func showStats() {
        if Place.shown.contains(.stats) {
            place = .stats
        } else if path.last != .stats {
            path.append(.stats)
        }
    }

    /// Every book, the place; or everything with one person's name on it, a screen over the place you're in.
    func showBooks(by person: BookPerson? = nil) {
        guard let person else {
            place = .books
            return
        }
        if path.last != .books(by: person) { path.append(.books(by: person)) }
    }

    /// Every series.
    func showSeries() {
        place = .series
    }

    /// Search, by voice or by typing: a book by its details, or a line in any book.
    func showSearch() {
        place = .search
    }

    /// Read along with a book: its read-along and your place in it, from the server, and its text set in type. Opened at a
    /// sentence, as from a search, the remote is on that sentence and the narrator where it was.
    func readAlong(_ book: ServerBook, at sentence: Int? = nil) async {
        guard book.audio else { return await read(book, at: sentence) }
        guard let server, opening == nil else { return }
        opening = book.id
        problem = nil
        defer { opening = nil }
        do {
            let asked = ContinuousClock.now
            async let readAlong = server.readAlong(book.id)
            let place = try await server.place(in: book.id)
            let listening = try await listening(for: book, at: place?.ms, placedAt: Moment.read(place?.at))
            // The book was here already, paused: another device may have moved on in it since.
            if let place { listening.catchUp(to: place.ms, at: Moment.read(place.at)) }
            let text = try await readAlong
            let typeset = ContinuousClock.now
            let measure = BookLayout.Measure.forThisScreen
            let layout = await Task.detached(priority: .userInitiated) { BookLayout(text, measure: measure) }.value
            log.info("opened \(book.title, privacy: .public): the server answered in \(typeset - asked, privacy: .public), \(layout.paragraphs.count) paragraphs set in \(ContinuousClock.now - typeset, privacy: .public)")
            let session = ReadingSession(book: book, server: server, listening: listening, readAlong: text, place: place, keepsSessions: keepsSessions)
            if let sentence { session.show(sentence) }
            reading = Reading(session: session, layout: layout)
            path.append(.reader)
        } catch {
            problem = error.localizedDescription
        }
    }

    /// Read a book that is only its text: the reader with no narration, at your place in it, or at a sentence found.
    /// A book playing meanwhile plays on.
    func read(_ book: ServerBook, at sentence: Int? = nil) async {
        // A comic is read in a reader of its own.
        if book.isComic { return await readComic(book) }
        guard let server, opening == nil else { return }
        opening = book.id
        problem = nil
        defer { opening = nil }
        do {
            async let readAlong = server.readAlong(book.id)
            let place = try await server.place(in: book.id)
            let text = try await readAlong
            let measure = BookLayout.Measure.forThisScreen
            let layout = await Task.detached(priority: .userInitiated) { BookLayout(text, measure: measure) }.value
            let session = ReadingSession(book: book, server: server, listening: nil, readAlong: text, place: place, keepsSessions: keepsSessions)
            if let sentence { session.show(sentence) }
            reading?.session.close()
            reading = Reading(session: session, layout: layout)
            path.append(.reader)
        } catch {
            problem = error.localizedDescription
        }
    }

    #if os(iOS)
    /// The Aa sheet's choice: kept on this device, and the open book set again to it. A whole book takes a moment to
    /// set, so taps in quick succession set it once, at the last.
    func setText(_ settings: TextSettings) {
        settings.keep()
        guard let session = reading?.session else { return }
        resetting?.cancel()
        resetting = Task {
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            let text = session.readAlong
            let measure = BookLayout.Measure.forThisScreen
            let started = ContinuousClock.now
            let layout = await Task.detached(priority: .userInitiated) { BookLayout(text, measure: measure) }.value
            log.info("set again at \(measure.size, privacy: .public) pt in \(ContinuousClock.now - started, privacy: .public)")
            guard !Task.isCancelled, reading?.session === session else { return }
            reading = Reading(session: session, layout: layout)
        }
    }
    #endif

    /// Read a comic: its pages from the server, at your page in it. A book playing meanwhile plays on.
    func readComic(_ book: ServerBook) async {
        guard let server, opening == nil else { return }
        opening = book.id
        problem = nil
        defer { opening = nil }
        do {
            async let detail = server.book(book.id)
            let place = try await server.comicPlace(in: book.id)
            let whole = try await detail
            guard let pages = whole.pages, !pages.isEmpty else {
                problem = "This comic has no pages on the server."
                return
            }
            comic?.close()
            // Its panels, where someone has marked them. A server from before panels has none to give, and the comic opens all the same.
            let panels = (try? await server.panels(in: book.id)) ?? [:]
            comic = ComicSession(book: book, server: server, pages: pages, panels: panels, rightToLeft: whole.book.rightToLeft == true, place: place, keepsSessions: keepsSessions)
            path.append(.comic)
        } catch {
            problem = error.localizedDescription
        }
    }

    /// Out of the comic, back to the screen before, with its page kept and the shelf saying how far it is.
    func closeComic() {
        comic?.close()
        comic = nil
        if path.last == .comic { path.removeLast() }
        Task { await library?.refreshProgress() }
    }

    /// Out of the reader, back to the screen before. The narration plays on.
    func closeReader() {
        reading?.session.close()
        reading = nil
        if path.last == .reader { path.removeLast() }
    }

    // The end of a book --------------------------------------------------------

    /// Away from the end of a book's card, back to where it ended.
    func closeFinished() {
        finished = nil
    }

    /// A book to hear next, and the series it's next in.
    struct NextInSeries: Identifiable {
        let book: ServerBook
        let series: Library.Series
        var id: String { book.id }
    }

    /// The next book to hear in each series this one is in: the first after it not finished yet, the series its page
    /// was opened from first. A book next in two series is there once, for the first.
    func upNext(after book: ServerBook) -> [NextInSeries] {
        guard let library else { return [] }
        var found: [NextInSeries] = []
        for series in library.series(of: book, openedFrom: seriesOpened(for: book)) {
            guard let index = series.books.firstIndex(where: { $0.id == book.id }),
                  let next = series.books[(index + 1)...].first(where: { library.progress(of: $0)?.finished != true }),
                  !found.contains(where: { $0.book.id == next.id })
            else { continue }
            found.append(NextInSeries(book: next, series: series))
        }
        return found
    }

    /// Up next, chosen from the end of a book: its player, over its page where the book before's page was, listing
    /// the series it's next in.
    func listenToNext(_ book: ServerBook, in series: Library.Series) async {
        finished = nil
        if reading != nil {
            reading?.session.close()
            reading = nil
        }
        path.removeAll { $0 == .reader || $0 == .player }
        if case .book = path.last { path[path.count - 1] = .book(book, series: series.id) }
        await listen(to: book)
    }

    // While a book is paused -----------------------------------------------------

    /// Whether a chapter's card can show: the player or the reader is in front.
    private var bookOnScreen: Bool {
        inFront && (path.last == .player || path.last == .reader)
    }

    /// The passages drift by once a book has been paused for five minutes in the player or the reader with nothing
    /// pressed, unless it stopped on its own for someone asleep; any press brings back the screen. Until then the
    /// TV's own screen saver is held off, for a person with passages to show.
    private func watchStillness() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(5))
            // Today against the daily goal, with what's going on now.
            await goal?.see(liveMs: liveMs, inFront: inFront)
            let still = listening.map { !$0.playing && !$0.stoppedOnItsOwn } == true && bookOnScreen && finished == nil
            guard still else {
                if passages != nil { passages = nil }
                passagesSince = nil
                Remote.stopWaiting("passages")
                KeepAwake.set("passages", false)
                continue
            }
            let known = await knownPassages()
            let quiet = Date().timeIntervalSince(max(listening?.pausedAt ?? .distantPast, Remote.lastInput))
            if passages == nil && quiet >= Self.stillFor && !known.isEmpty {
                passages = known.shuffled()
                passagesSince = Date()
                Remote.wait("passages") { [weak self] in self?.passages = nil }
            } else if passages == nil && quiet < Self.stillFor {
                passagesSince = nil
            }
            // Held off while it waits for them, and while they drift by, for an hour at most.
            KeepAwake.set("passages", !known.isEmpty && Date().timeIntervalSince(passagesSince ?? Date()) < Self.passagesFor)
        }
    }

    /// The person's passages, from the server once every ten minutes at most: the words of their bookmarks.
    private func knownPassages() async -> [Passage] {
        if let passagesKnown, Date().timeIntervalSince(passagesKnown.at) < 600 { return passagesKnown.passages }
        guard let server else { return [] }
        let found = ((try? await server.passages()) ?? []).filter { $0.quote?.isEmpty == false }
        passagesKnown = (Date(), found)
        return found
    }

    // Inside -----------------------------------------------------------------

    /// The narration of a book: the one playing, when it's this book, else a new one from the person's place,
    /// or from the moment given, kept when given. Starting another book stops the one before; its place is kept.
    private func listening(for book: ServerBook, at ms: Int? = nil, placedAt: Date? = nil) async throws -> Listening {
        if let listening, listening.book.id == book.id { return listening }
        guard let server, let library else { throw ServerError(message: "Choose who's reading first.") }
        listening?.stop()
        listening = nil
        let detail = try await server.book(book.id)
        await library.refreshProgress()
        let start: (ms: Int, at: Date?)
        if let ms {
            start = (ms, placedAt)
        } else if library.progress(of: book)?.finished == true {
            start = (0, nil)
        } else {
            start = await newestPlace(of: book) ?? (0, nil)
        }
        let progress = library.progress(of: book)
        let heard = progress?.speed.flatMap { speed in Moment.read(progress?.speedAt).map { (speed: speed, at: $0) } }
        let made = Listening(book: book, detail: detail, startMs: start.ms, placedAt: start.at, heard: heard, server: server)
        made.newestPlace = { [weak self] in await self?.newestPlace(of: book) }
        made.keepsSessions = keepsSessions
        made.showsCards = { [weak self] in self?.bookOnScreen ?? false }
        made.inFront = { [weak self] in self?.inFront ?? true }
        made.screenLocked = { [weak self] in self?.screenLocked ?? false }
        made.dozing.askAfter = Dozing.after(minutes: stillHereMinutes)
        made.onFinish = { [weak self, weak made] in
            guard let self, let made else { return }
            self.passages = nil
            self.finished = made
            Task { await self.library?.refreshProgress() }
        }
        listening = made
        return made
    }

    /// Where the person is in a book, newest of every device. For a book with its text, the server's place, which
    /// counts their reading too, so listening carries on from where they read to, as the desktop's does
    /// (docs/READING.md, "pressing play outside the reader starts where the reading stopped"); else, or when that
    /// can't be had in a moment, their newest place listening.
    private func newestPlace(of book: ServerBook) async -> (ms: Int, at: Date?)? {
        guard let server, let library else { return nil }
        if book.ebook, let place = try? await server.place(in: book.id, waiting: 5) {
            return (place.ms, Moment.read(place.at))
        }
        await library.refreshProgress()
        return library.progress(of: book).map { ($0.ms, Moment.read($0.at)) }
    }

    private static func sessionsKey(_ account: Account) -> String {
        "ribbon.sessions.\(account.id)"
    }
}

/// What the app says about itself, in the system log: `log show --predicate 'subsystem == "app.ribbon.tv"'`.
let log = Logger(subsystem: "app.ribbon.tv", category: "app")
