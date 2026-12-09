import CryptoKit
import Foundation
import Security
import UIKit

/// A book on the server, as its library lists it (packages/server/src/library/books.ts, `ListedBook`).
struct ServerBook: Decodable, Identifiable, Hashable {
    struct Cover: Decodable, Hashable {
        let hash: String
        /// Width over height.
        let aspect: Double
        let colour: String
        /// The colour its book is bound in on the bookcase, `#rrggbb`, chosen by the server from the picture
        /// (packages/server/src/library/covers.ts). Absent from a server older than 0.53.
        var cloth: String? = nil
    }

    let id: String
    let title: String
    let author: String
    let narrator: String
    let series: String
    let seriesIndex: Double?
    let durationMs: Int
    let audio: Bool
    let ebook: Bool
    /// The EPUB's size in bytes, when there is one.
    let ebookBytes: Int?
    /// How many words its EPUB has, counted by the server from its text: how thick it stands on the bookcase. Absent
    /// until the server has read it, for a book with no EPUB, and from a server older than 0.32.
    let words: Int?
    let cover: Cover?
    /// When it came to the library, as ISO 8601: the bookcase stands the newest first.
    let addedAt: String?
    /// A comic (docs/COMICS.md): read, never heard. Absent from a server from before comics.
    var comic: Bool? = nil
    /// A comic's pages; nil for any other book.
    var pages: Int? = nil

    var isComic: Bool { comic == true }
}

/// A series of the library, as the server keeps it (packages/server/src/library/series.ts, `ServerSeries`): its books in order.
struct ServerSeries: Decodable {
    struct Book: Decodable {
        let id: String
        /// Its number in the series where one is known: 8 for "Book 8, Part 2".
        let number: Double?
        /// Its title as a list of the series shows it, without the series' name; nil to show its own.
        let title: String?
        /// False leaves it off the shelf.
        let shelved: Bool
        /// A comic's label in the series, "#7", "Vol. 1" or the issues a collection holds, where a book's is "Book 2";
        /// nil for any other book, a comic on its own, and from a server from before comics had details of their own.
        var label: String? = nil
    }

    let id: String
    let name: String
    let books: [Book]
}

/// A book in full: its audio files in order, each as long as the server measured, its chapters, and what it says about itself.
struct ServerBookDetail: Decodable {
    struct File: Decodable {
        let path: String
        let durationMs: Int
    }

    /// A chapter, on the book's timeline.
    struct Chapter: Decodable, Hashable {
        let startMs: Int
        let endMs: Int
        let title: String
    }

    /// What a book says about itself, edits laid over it. A comic's own details (docs/BOOK-DETAILS.md, section 2)
    /// are each absent when nothing says them, and from a server from before comics had them.
    struct About: Decodable {
        let description: String?
        let year: Int?
        let publisher: String?
        /// A comic read right to left, as it says of itself.
        var rightToLeft: Bool? = nil
        var credits: Credits? = nil
        /// A comic's issue number as printed: "14", "½", "1.MU".
        var issue: String? = nil
        /// A collection's volume number: "1".
        var volume: String? = nil
        /// The issues a collection holds: "1–6, Annual 1".
        var collects: String? = nil
        var imprint: String? = nil
        /// The month on the cover, "2024-07", or only its year, "2024".
        var coverDate: String? = nil
        /// The day it went on sale: "2024-07-10".
        var onSale: String? = nil
        var storyArcs: [String]? = nil
    }

    /// The people who made a book, by what they did (packages/core/src/types.ts, `Credits`): a comic's, each a list of names.
    struct Credits: Decodable, Equatable {
        var writers: [String]? = nil
        var pencils: [String]? = nil
        var inks: [String]? = nil
        var colours: [String]? = nil
        var letters: [String]? = nil
        var coverArtists: [String]? = nil
        var editors: [String]? = nil
        var translators: [String]? = nil
    }

    /// Where a comic's details came from ComicVine (docs/BOOK-DETAILS.md, section 7): its page there, which the
    /// book's page links back to, as ComicVine asks wherever its data shows. Nil for a comic nobody matched, and
    /// from a server that doesn't look comics up.
    struct Matched: Decodable {
        var address: String? = nil
    }

    /// One page of a comic: its entry in the archive, and its picture's size in pixels.
    struct Page: Decodable, Hashable {
        let name: String
        let width: Int
        let height: Int
    }

    /// What the server measured of the book once, as it came in (packages/server/src/library/prepare.ts).
    struct Analysis: Decodable {
        struct Measured: Decodable {
            let integratedLufs: Double
            let truePeakDbtp: Double?
        }

        let loudness: Measured?
    }

    let files: [File]
    let chapters: [Chapter]
    let book: About
    /// Nil until the server has measured it.
    var analysis: Analysis? = nil
    /// A comic's pages in reading order; nil for any other book.
    var pages: [Page]? = nil
    var matched: Matched? = nil

    /// The gain that brings the book to the library's loudness (Loudness), in dB: none before it's measured.
    var gainDb: Double {
        guard let measured = analysis?.loudness else { return 0 }
        return Loudness.gainDb(integratedLufs: measured.integratedLufs, truePeakDbtp: measured.truePeakDbtp)
    }
}

/// How far someone is through a book (packages/server/src/readalong-routes.ts, `GET /api/progress`).
struct BookProgress: Decodable {
    let ms: Int
    /// When, as the position log writes it: ISO 8601, so it sorts as written.
    let at: String
    let started: Bool
    let finished: Bool
    /// How far through its text, 0 to 1, for a book that is only its text; nil for one with a recording.
    var fraction: Double? = nil
    /// The speed it was last heard at, on any device, and when that listening ended; nil before any is kept.
    var speed: Double? = nil
    var speedAt: String? = nil
}

/// Where the person is in a book (packages/server/src/readalong-routes.ts, `BookPlace`).
struct BookPlace: Decodable {
    /// The sentence, counted across the book's read-along.
    let sentence: Int
    /// The moment of the recording.
    let ms: Int
    /// "listening" or "reading": what they last did, on any device.
    let from: String
    /// When, as the position log writes it; nil from a server from before it said.
    let at: String?
}

/// Where the person is in a comic: the page, counted from 1, of how many.
struct ComicPlace: Decodable {
    let page: Int
    let pages: Int
}

/// One panel of a comic's page (packages/core/src/comic/panels.ts): a rectangle in fractions of the page, `x` and `y`
/// its top left corner, `w` and `h` its size. A page's panels come in the order they are read.
struct ComicPanel: Decodable, Equatable {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

/// How one listen-through of a book went (packages/core/src/stats.ts, `ListenThrough`): the end of the book tells it.
struct ListenThrough: Decodable, Equatable {
    let started: String
    let finished: String?
    /// Wall-clock time spent listening in it, on every device.
    let listenedMs: Int
}

/// One listen-through of a book, as the desktop's book page lists them (packages/desktop/src/ui/ReadHistory.tsx): how it
/// went, and how it ended.
struct Listen: Decodable, Hashable {
    struct Ended: Decodable, Hashable {
        /// "finished"; "left", started again without finishing it; or "going".
        let how: String
        /// When, unless it's going.
        let at: String?
    }

    let started: String
    let finished: String?
    /// Wall-clock time spent listening in it, on every device.
    let listenedMs: Int
    let ended: Ended
}

/// What the person has been listening to, counted from every device's sessions as the desktop's Stats counts it
/// (packages/server/src/readalong-routes.ts, `GET /api/stats`).
struct ListeningStats: Decodable {
    struct Totals: Decodable {
        let todayMs: Int
        let weekMs: Int
        /// Over the last thirty days, a day: a fraction of a millisecond, as the server divides it.
        let dailyAverageMs: Double
        let streakDays: Int
        let longestStreakDays: Int
        let finishedThisYear: Int
        let totalMs: Int
        let sessions: Int
    }

    struct BookTime: Decodable {
        let book: String
        let ms: Int
    }

    struct PersonTime: Decodable {
        let name: String
        let ms: Int
    }

    struct Finished: Decodable {
        let book: String
        let finished: String
    }

    let totals: Totals
    /// The last year, a week a column, each day 0 (nothing) to 4 (the most).
    let days: [[Int]]
    let books: [BookTime]
    let authors: [PersonTime]
    let narrators: [PersonTime]
    let finished: [Finished]
    let finishedInAll: Int
}

/// The person's Still here? (packages/server/src/readalong-routes.ts, `GET /api/still-here`;
/// packages/core/src/still-here.ts): the minutes a book plays on with nobody there before it pauses, 0 for never, and
/// when they were chosen; nil for the server's own default.
struct StillHere: Decodable {
    let minutes: Int
    let chosenAt: String?
}

/// The person's daily goal, and today against it, on this device's days (packages/server/src/readalong-routes.ts,
/// `GET /api/goal`; packages/core/src/goal.ts).
struct GoalToday: Decodable {
    struct Goal: Decodable {
        /// Minutes a day with their books; 0 is off.
        let minutes: Int
        let chosenAt: String?
    }

    struct Today: Decodable {
        /// Time kept today, listening and reading, on every device.
        let todayMs: Int
        let met: Bool
        /// Days in a row the goal was met, ending today, or yesterday while today isn't met yet.
        let streakDays: Int
    }

    let goal: Goal
    let today: Today
}

/// A bookmarked passage from any of the person's books (packages/server/src/readalong-routes.ts, `GET /api/bookmarks`), for
/// the screen they drift by on while a book is paused.
struct Passage: Decodable, Identifiable {
    struct Book: Decodable {
        let id: String
        let title: String
        let author: String
    }

    let id: String
    let note: String
    /// The words, for a bookmark made of words in the text.
    let quote: String?
    let book: Book
}

/// A bookmark, as the server shows one to a device that only draws and plays
/// (packages/server/src/readalong-routes.ts, `ShownBookmark`): the same bookmarks the
/// desktop and the phone keep, by time or by words.
struct ServerBookmark: Decodable, Identifiable, Hashable {
    let id: String
    /// The moment it marks; nil for words in a book with no audio.
    let ms: Int?
    let note: String
    let created: String
    /// The words, for a bookmark made of words in the text.
    let quote: String?
    /// The sentences the words are in, counted across the read-along.
    let first: Int?
    let last: Int?

    /// The sentences it underlines, when it's made of words.
    var sentences: ClosedRange<Int>? {
        guard let first, let last else { return nil }
        return first...max(first, last)
    }
}

/// A sentence found by a search (packages/server/src/library/search.ts, `Found`): its book, where it is, and its words with the
/// ones searched for marked.
struct SearchResult: Decodable, Hashable {
    let book: String
    /// The sentence, counted across the book's read-along, as the reader counts them.
    let sentence: Int
    let ms: Int
    let chapter: String?
    let text: String
    /// The words that matched, as [start, length] in `text`, in UTF-16.
    let matches: [[Int]]
}

/// Why the TV says where it is, as the position log names it.
/// Someone signed in, as the server knows them (`GET /api/me`): only what the app needs of them.
struct ServerPerson: Decodable, Equatable {
    let name: String
    /// "admin" for the server's admin, who may delete its books; "user" for everyone else.
    let role: String

    var isAdmin: Bool { role == "admin" }
}

enum Why: String {
    case pause, seek, periodic, end, close
}

/// Something the server said no to, or couldn't be asked, in words to show.
struct ServerError: LocalizedError {
    let message: String
    var status = 0

    var errorDescription: String? { message }
}

/// A Ribbon server, as the TV talks to it (docs/SERVER.md, section 10, and
/// packages/server/src/readalong-routes.ts): JSON over HTTP, signed in with a token
/// in a header. Answers that rarely change (the library, a book, its
/// read-along) carry ETags, which URLSession's cache revalidates on its own.
struct RibbonServer {
    let account: Account

    private static let session: URLSession = {
        let config = URLSessionConfiguration.default
        // Signed in by the header alone; the cookie is only for the player, and only when asked.
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        return URLSession(configuration: config)
    }()

    /// Sign in with a name and a password, as the apps do (packages/desktop/src/app/server/client.ts).
    static func signIn(address: String, name: String, password: String) async throws -> Account {
        guard let url = serverURL(address) else { throw ServerError(message: "That doesn't look like a server's address.") }
        var request = URLRequest(url: url.appending(path: "api/auth/sign-in/username"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(["username": name, "password": password])
        let (data, response) = try await reach(request)
        if response.statusCode == 401 { throw ServerError(message: "That name and password don't match an account on this server.", status: 401) }
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: said(data) ?? "The server didn't take that sign-in.", status: response.statusCode) }
        let headers = response.allHeaderFields as? [String: String] ?? [:]
        let cookie = HTTPCookie.cookies(withResponseHeaderFields: headers, for: url).first { $0.name.hasSuffix("session_token") }
        guard let token = response.value(forHTTPHeaderField: "set-auth-token"), let cookie else { throw ServerError(message: "The server didn't hand back a sign-in. Is it a Ribbon server?") }
        return Account(url: url, name: name, token: token, cookieName: cookie.name, cookieValue: cookie.value)
    }

    /// How a server signs people in: this app asks for a name and a password, or they sign in on pages of whatever
    /// proves who its people are (Pocket ID), in a browser.
    enum SignInWay: Equatable {
        case password
        case browser(name: String)
    }

    /// How the server at an address signs people in (docs/SERVER.md, section 6). A server from before it could say
    /// takes a name and a password.
    static func howToSignIn(address: String) async throws -> SignInWay {
        guard let url = serverURL(address) else { throw ServerError(message: "That doesn't look like a server's address.") }
        struct Answer: Decodable { let kind: String; let name: String? }
        let (data, response) = try await reach(URLRequest(url: url.appending(path: "api/sign-in")))
        if response.statusCode == 404 { return .password }
        guard (200..<300).contains(response.statusCode), let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
            throw ServerError(message: said(data) ?? "That doesn't look like a Ribbon server.", status: response.statusCode)
        }
        return answer.kind == "browser" ? .browser(name: answer.name ?? "your browser") : .password
    }

    /// A session as the server hands one over, however the person signed in: its token, its cookie for the player,
    /// and who they are.
    private struct Session: Decodable {
        struct Cookie: Decodable { let name: String; let value: String }
        struct User: Decodable { let name: String }
        let token: String
        let cookie: Cookie
        let user: User

        func account(at url: URL) -> Account {
            Account(url: url, name: user.name, token: token, cookieName: cookie.name, cookieValue: cookie.value)
        }
    }

    /// Where the browser is sent to sign someone in, for an app that keeps `verifier` to itself and is come back to
    /// at `returnTo` (the iPhone and the iPad: SignInView). Nil for an address that isn't one.
    static func browserSignIn(address: String, verifier: String, returnTo: String) -> URL? {
        guard let url = serverURL(address) else { return nil }
        return url.appending(path: "sign-in/start").appending(queryItems: [URLQueryItem(name: "return", value: returnTo), URLQueryItem(name: "challenge", value: challenge(of: verifier))])
    }

    /// The hash of a secret the app keeps, which is all the server is told of it until the code is traded: SHA-256, in base64url.
    static func challenge(of verifier: String) -> String {
        Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
    }

    /// A secret nobody could guess, for one sign-in.
    static func newVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes).base64URL
    }

    /// Trade the one-time code the browser came back with, and the secret kept here, for a session.
    static func finishSignIn(address: String, code: String, verifier: String) async throws -> Account {
        guard let url = serverURL(address) else { throw ServerError(message: "That doesn't look like a server's address.") }
        return try await session(at: url, "api/sign-in/finish", ["code": code, "verifier": verifier, "device": ThisDevice.name])
    }

    /// A code for this device to show, for someone to sign in for it on their phone (the TV: SignInView).
    struct DeviceCode: Decodable, Equatable {
        /// Eight letters, as shown: `ABCD-EFGH`.
        let code: String
        /// What this device asks with; nobody else holds it.
        let secret: String
        /// The page to open, and the same with the code already in it, for a picture to scan.
        let url: String
        let complete: String
        /// Seconds the code is good for, and between askings.
        let expiresIn: Double
        let interval: Double
    }

    static func askForCode(address: String) async throws -> DeviceCode {
        guard let url = serverURL(address) else { throw ServerError(message: "That doesn't look like a server's address.") }
        var request = URLRequest(url: url.appending(path: "api/sign-in/device"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(["device": ThisDevice.name])
        let (data, response) = try await reach(request)
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: said(data) ?? "The server didn't give this \(ThisDevice.kind) a code.", status: response.statusCode) }
        return try JSONDecoder().decode(DeviceCode.self, from: data)
    }

    /// Whether someone has signed in for this device's code yet: their account once they have, nil while it waits.
    /// Throws once the code has run out.
    static func signedInByCode(address: String, secret: String) async throws -> Account? {
        guard let url = serverURL(address) else { throw ServerError(message: "That doesn't look like a server's address.") }
        var request = URLRequest(url: url.appending(path: "api/sign-in/device/poll"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(["secret": secret])
        let (data, response) = try await reach(request)
        if response.statusCode == 202 { return nil }
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: said(data) ?? "That code has run out.", status: response.statusCode) }
        return try JSONDecoder().decode(Session.self, from: data).account(at: url)
    }

    private static func session(at url: URL, _ path: String, _ body: [String: String]) async throws -> Account {
        var request = URLRequest(url: url.appending(path: path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await reach(request)
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: said(data) ?? "The server didn't finish that sign-in.", status: response.statusCode) }
        guard let session = try? JSONDecoder().decode(Session.self, from: data) else { throw ServerError(message: "The server didn't hand back a sign-in. Is it a Ribbon server?") }
        return session.account(at: url)
    }

    /// Every book: the ones with a narration, to listen to, and to read along with when they have their text too;
    /// the ones that are only their text, to read; and the comics.
    func books() async throws -> [ServerBook] {
        struct Answer: Decodable { let books: [ServerBook] }
        return try await get(Answer.self, "api/books").books.filter { $0.audio || $0.ebook || $0.isComic }
    }

    /// The library's series, each with its books in order.
    func series() async throws -> [ServerSeries] {
        struct Answer: Decodable { let series: [ServerSeries] }
        return try await get(Answer.self, "api/series").series
    }

    /// How far this person is through each book they've started, by book id.
    func progress() async throws -> [String: BookProgress] {
        struct Answer: Decodable { let books: [String: BookProgress] }
        return try await get(Answer.self, "api/progress").books
    }

    func book(_ id: String) async throws -> ServerBookDetail {
        try await get(ServerBookDetail.self, "api/books/\(id)")
    }

    func readAlong(_ id: String) async throws -> ReadAlong {
        try await get(ReadAlong.self, "api/books/\(id)/readalong")
    }

    /// Where the person is in a book, newest of every device, listening or reading; `waiting` gives up sooner than usual.
    func place(in id: String, waiting: TimeInterval? = nil) async throws -> BookPlace? {
        struct Answer: Decodable { let place: BookPlace? }
        return try await get(Answer.self, "api/books/\(id)/place", waiting: waiting).place
    }

    /// Say where this TV is in a book: the server keeps it in the TV's position log, for every other device.
    func tell(_ ms: Int, why: Why, in id: String) async throws {
        struct Answer: Decodable { let added: Int }
        _ = try await send("POST", "api/books/\(id)/place", ["ms": ms, "why": why.rawValue], answer: Answer.self)
    }

    /// A stretch of listening that just ended: a session for the person's history unless they keep none (`keep`), and
    /// the listen-through it's part of, opened by the first; a new one when the book was finished and is heard `again`.
    func listened(from start: Date, to end: Date, fromMs: Int, toMs: Int, speed: Double, again: Bool, keep: Bool, in id: String) async throws {
        struct Answer: Decodable { let added: Int }
        let body: [String: Any] = ["start": Moment.write(start), "end": Moment.write(end), "fromMs": fromMs, "toMs": toMs, "speed": speed, "again": again, "keep": keep]
        _ = try await send("POST", "api/books/\(id)/listened", body, answer: Answer.self)
    }

    /// A stretch of reading that just ended, from one sentence to another: kept as the desktop's reader keeps one, unless
    /// the person keeps no sessions here (`keep`).
    func read(from start: Date, to end: Date, sentences from: Int, to: Int, keep: Bool, in id: String) async throws {
        struct Answer: Decodable { let added: Int }
        let body: [String: Any] = ["start": Moment.write(start), "end": Moment.write(end), "from": from, "to": to, "keep": keep]
        _ = try await send("POST", "api/books/\(id)/reading", body, answer: Answer.self)
    }

    /// The book played to its end, or marked finished: the listen-through closes, and the server says how it went.
    func finished(_ id: String) async throws -> ListenThrough {
        struct Answer: Decodable { let read: ListenThrough }
        return try await send("POST", "api/books/\(id)/finished", [:], answer: Answer.self).read
    }

    /// Not finished after all: the latest listen-through opens again, as the desktop's Mark as not finished opens it.
    func unfinished(_ id: String) async throws -> ListenThrough {
        struct Answer: Decodable { let read: ListenThrough }
        return try await send("POST", "api/books/\(id)/unfinished", [:], answer: Answer.self).read
    }

    /// The person's history with a book taken back on every device: its places, listen-throughs, sessions and reading.
    /// Its bookmarks stay (docs/POSITION-FORMAT.md, section 3.9).
    func clear(_ id: String) async throws {
        struct Answer: Decodable { let added: Int }
        _ = try await send("POST", "api/books/\(id)/clear", [:], answer: Answer.self)
    }

    /// The person's daily goal, and today against it, on this device's days.
    func goal() async throws -> GoalToday {
        let offset = -TimeZone.current.secondsFromGMT() / 60
        return try await get(GoalToday.self, "api/goal", query: [URLQueryItem(name: "tz", value: String(offset))])
    }

    /// Choose a daily goal, for every device: the server keeps it unless one was chosen later, and says which stands.
    func chooseGoal(minutes: Int) async throws -> GoalToday.Goal {
        struct Answer: Decodable { let goal: GoalToday.Goal }
        return try await send("PUT", "api/goal", ["minutes": minutes, "chosenAt": Moment.write(Date())], answer: Answer.self).goal
    }

    /// The person's Still here?, the same on every device: the server's own default until they choose.
    func stillHere() async throws -> StillHere {
        struct Answer: Decodable { let stillHere: StillHere }
        return try await get(Answer.self, "api/still-here").stillHere
    }

    /// Choose Still here?, for every device: the server keeps it unless one was chosen later, and says which stands.
    func chooseStillHere(minutes: Int) async throws -> StillHere {
        struct Answer: Decodable { let stillHere: StillHere }
        return try await send("PUT", "api/still-here", ["minutes": minutes, "chosenAt": Moment.write(Date())], answer: Answer.self).stillHere
    }

    /// What the person has been listening to, on this device's days.
    func stats() async throws -> ListeningStats {
        let offset = -TimeZone.current.secondsFromGMT() / 60
        return try await get(ListeningStats.self, "api/stats", query: [URLQueryItem(name: "tz", value: String(offset))])
    }

    /// Every listen-through of a book, oldest first.
    func listens(in id: String) async throws -> [Listen] {
        struct Answer: Decodable { let listens: [Listen] }
        return try await get(Answer.self, "api/books/\(id)/listens").listens
    }

    /// Every passage the person has bookmarked, in every book, newest first.
    func passages() async throws -> [Passage] {
        struct Answer: Decodable { let bookmarks: [Passage] }
        return try await get(Answer.self, "api/bookmarks").bookmarks
    }

    /// Say where this device is reading in a book, as a sentence of its read-along: the server keeps it as a reading
    /// place, as the desktop's reader keeps one, for every other device.
    func tell(sentence: Int, why: Why, in id: String) async throws {
        struct Answer: Decodable { let added: Int }
        _ = try await send("POST", "api/books/\(id)/place", ["sentence": sentence, "why": why.rawValue], answer: Answer.self)
    }

    /// The sentences that best match words someone remembers, or says, in every book or in one; and, in every book,
    /// the books whose title, author, narrator or series have every word, best first.
    func search(_ words: String, in book: String? = nil) async throws -> (lines: [SearchResult], books: [String]) {
        struct Answer: Decodable {
            let results: [SearchResult]
            /// Nil from a server from before it found books.
            let books: [String]?
        }
        var query = [URLQueryItem(name: "q", value: words)]
        if let book { query.append(URLQueryItem(name: "book", value: book)) }
        let answer = try await get(Answer.self, "api/search", query: query)
        return (answer.results, answer.books ?? [])
    }

    /// The person's bookmarks in a book, from every device.
    func bookmarks(in id: String) async throws -> [ServerBookmark] {
        struct Answer: Decodable { let bookmarks: [ServerBookmark] }
        return try await get(Answer.self, "api/books/\(id)/bookmarks").bookmarks
    }

    /// Bookmark whole sentences, the first to the last, as the desktop bookmarks words selected in its reader.
    func bookmark(sentences first: Int, to last: Int, in id: String) async throws -> ServerBookmark {
        struct Answer: Decodable { let bookmark: ServerBookmark }
        return try await send("POST", "api/books/\(id)/bookmarks", ["first": first, "last": last], answer: Answer.self).bookmark
    }

    /// Bookmark a moment of the recording, as the desktop's player bookmarks one, with a note or none.
    func bookmark(at ms: Int, note: String = "", in id: String) async throws -> ServerBookmark {
        struct Answer: Decodable { let bookmark: ServerBookmark }
        return try await send("POST", "api/books/\(id)/bookmarks", ["ms": ms, "note": note], answer: Answer.self).bookmark
    }

    /// A bookmark's note, changed on every device; empty takes it away.
    func note(_ note: String, on mark: String, in id: String) async throws -> ServerBookmark {
        struct Answer: Decodable { let bookmark: ServerBookmark }
        return try await send("PUT", "api/books/\(id)/bookmarks/\(mark)", ["note": note], answer: Answer.self).bookmark
    }

    /// Take a bookmark back, on every device.
    func deleteBookmark(_ mark: String, in id: String) async throws {
        struct Answer: Decodable { let deleted: String }
        _ = try await send("DELETE", "api/books/\(id)/bookmarks/\(mark)", [:], answer: Answer.self)
    }

    /// One page of a comic, counted from 1, as its file: the server reads it out of the archive.
    func page(_ number: Int, of id: String) async throws -> Data {
        let (data, response) = try await Self.reach(authorized("api/books/\(id)/pages/\(number)"))
        if response.statusCode == 401 { throw ServerError(message: "This \(ThisDevice.kind)'s sign-in has run out. Sign in again.", status: 401) }
        guard response.statusCode == 200 else { throw ServerError(message: Self.said(data) ?? "The server couldn't send page \(number) (\(response.statusCode)).", status: response.statusCode) }
        return data
    }

    /// A page's small picture, counted from 1: a JPEG 300 pixels tall, which the server makes once and keeps, for the
    /// strip of pages (docs/COMICS.md, section 15).
    func smallPage(_ number: Int, of id: String) async throws -> Data {
        let (data, response) = try await Self.reach(authorized("api/books/\(id)/pages/\(number)", query: [URLQueryItem(name: "small", value: nil)]))
        guard response.statusCode == 200 else { throw ServerError(message: Self.said(data) ?? "The server couldn't send page \(number) small (\(response.statusCode)).", status: response.statusCode) }
        return data
    }

    /// Who is signed in, as the server knows them: whether they are its admin, who may delete its books.
    func me() async throws -> ServerPerson {
        struct Answer: Decodable { let user: ServerPerson }
        return try await get(Answer.self, "api/me").user
    }

    /// Delete a book from the server, as its admin: it goes from every device, and everyone's places in it are kept.
    func deleteBook(_ id: String) async throws {
        var request = authorized("api/books/\(id)")
        request.httpMethod = "DELETE"
        let (data, response) = try await Self.reach(request)
        if response.statusCode == 401 { throw ServerError(message: "This \(ThisDevice.kind)'s sign-in has run out. Sign in again.", status: 401) }
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: Self.said(data) ?? "The server couldn't delete it (\(response.statusCode)).", status: response.statusCode) }
    }

    /// Where the person is in a comic, newest of every device; nil when they haven't opened it.
    func comicPlace(in id: String) async throws -> ComicPlace? {
        struct Answer: Decodable { let place: ComicPlace? }
        return try await get(Answer.self, "api/books/\(id)/place").place
    }

    /// A comic's panels, for the pages that have them, by the page counted from 0 (the server counts from 1). Someone
    /// marked them, a person or an assistant they asked (docs/COMICS.md, section 14); most comics have none.
    func panels(in id: String) async throws -> [Int: [ComicPanel]] {
        struct Answer: Decodable {
            struct Page: Decodable {
                let page: Int
                let panels: [ComicPanel]
            }
            let pages: [Page]
        }
        let marked = try await get(Answer.self, "api/books/\(id)/panels").pages
        return Dictionary(marked.filter { !$0.panels.isEmpty }.map { ($0.page - 1, $0.panels) }, uniquingKeysWith: { first, _ in first })
    }

    /// Say which page of a comic this device is on, counted from 1: the server keeps it for every other device.
    func tell(page: Int, why: Why, in id: String) async throws {
        struct Answer: Decodable { let added: Int }
        _ = try await send("POST", "api/books/\(id)/place", ["page": page, "why": why.rawValue], answer: Answer.self)
    }

    /// A stretch of reading a comic that just ended, from one page to another, counted from 1.
    func read(from start: Date, to end: Date, pages from: Int, to: Int, keep: Bool, in id: String) async throws {
        struct Answer: Decodable { let added: Int }
        let body: [String: Any] = ["start": Moment.write(start), "end": Moment.write(end), "from": from, "to": to, "keep": keep]
        _ = try await send("POST", "api/books/\(id)/reading", body, answer: Answer.self)
    }

    /// A cover at one of the widths the server makes (200, 400 or 800).
    func cover(_ hash: String, width: Int) async throws -> UIImage {
        let (data, response) = try await Self.reach(authorized("covers/\(hash)-\(width).jpg"))
        guard response.statusCode == 200, let image = UIImage(data: data) else { throw ServerError(message: "No cover.", status: response.statusCode) }
        return image
    }

    /// Where a file of a book streams from.
    func fileURL(book id: String, path: String) -> URL {
        path.split(separator: "/").reduce(account.url.appending(path: "api/books/\(id)/files")) { $0.appending(path: String($1)) }
    }

    private func get<T: Decodable>(_ type: T.Type, _ path: String, query: [URLQueryItem] = [], waiting: TimeInterval? = nil) async throws -> T {
        var request = authorized(path, query: query)
        if let waiting { request.timeoutInterval = waiting }
        let (data, response) = try await Self.reach(request)
        if response.statusCode == 401 { throw ServerError(message: "This \(ThisDevice.kind)'s sign-in has run out. Sign in again.", status: 401) }
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: Self.said(data) ?? "The server couldn't answer (\(response.statusCode)).", status: response.statusCode) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Send something this TV did, signed by who it is, as the position log needs (docs/POSITION-FORMAT.md).
    private func send<T: Decodable>(_ method: String, _ path: String, _ body: [String: Any], answer: T.Type) async throws -> T {
        var request = authorized(path)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        let device = ["id": ThisDevice.id, "name": ThisDevice.name, "app": ThisDevice.app]
        request.httpBody = try JSONSerialization.data(withJSONObject: body.merging(["device": device]) { mine, _ in mine })
        let (data, response) = try await Self.reach(request)
        if response.statusCode == 401 { throw ServerError(message: "This \(ThisDevice.kind)'s sign-in has run out. Sign in again.", status: 401) }
        guard (200..<300).contains(response.statusCode) else { throw ServerError(message: Self.said(data) ?? "The server couldn't do that (\(response.statusCode)).", status: response.statusCode) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func authorized(_ path: String, query: [URLQueryItem] = []) -> URLRequest {
        var url = account.url.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query) }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(account.token)", forHTTPHeaderField: "authorization")
        return request
    }

    private static func reach(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            return (data, response as! HTTPURLResponse)
        } catch {
            throw ServerError(message: "Couldn't reach \(request.url?.host() ?? "the server"). Is it on, and is this \(ThisDevice.kind) on its network?")
        }
    }

    /// What the server said was wrong, from its `{ "error": … }`.
    private static func said(_ data: Data) -> String? {
        (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
    }

    /// An address as people type it: the scheme is HTTPS unless given, and trailing slashes go.
    private static func serverURL(_ address: String) -> URL? {
        var text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        if !text.contains("://") { text = "https://\(text)" }
        guard let url = URL(string: text), url.host() != nil else { return nil }
        return url
    }
}

/// A moment as the position log writes one: ISO 8601 in UTC, to the millisecond.
enum Moment {
    private static let withFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let plain = ISO8601DateFormatter()

    static func write(_ date: Date) -> String {
        withFraction.string(from: date)
    }

    static func read(_ text: String?) -> Date? {
        guard let text else { return nil }
        return withFraction.date(from: text) ?? plain.date(from: text)
    }
}

private extension Data {
    /// Base64 that's safe in an address: no `+`, `/` or padding.
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
