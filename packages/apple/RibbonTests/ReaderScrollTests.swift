import SwiftUI
import XCTest
@testable import Ribbon

/// The reader under a thumb, with real touches on the simulator's screen
/// (Support/Finger.swift): flick after flick to go far through a book, each
/// before the last has run down, and a touch that stops the column where it is.
@MainActor
final class ReaderScrollTests: XCTestCase {
    private var window: UIWindow!
    private var column: UIScrollView!
    private var session: ReadingSession!
    private var layout: BookLayout!
    private var listening: Listening!
    private var finger: Finger!
    /// How many times a finger has taken hold of the column.
    private var caught = 0

    /// A long book open in the reader halfway through, its narration playing on a stand-in, so nothing is heard.
    override func setUp() async throws {
        let text = Self.book(paragraphs: 800)
        let durationMs = text.blocks.last!.sentences!.last!.endMs
        let book = ServerBook(id: "long", title: "A Long Book", author: "", narrator: "", series: "", seriesIndex: nil, durationMs: durationMs, audio: true, ebook: true, ebookBytes: nil, words: nil, cover: nil, addedAt: nil)
        let detail = ServerBookDetail(
            files: [.init(path: "01.mp3", durationMs: durationMs)],
            chapters: [.init(startMs: 0, endMs: durationMs, title: "One")],
            book: .init(description: nil, year: nil, publisher: nil)
        )
        // A server nothing answers at.
        let server = RibbonServer(account: Account(url: URL(string: "http://127.0.0.1:9")!, name: "test", token: "", cookieName: "", cookieValue: ""))
        listening = Listening(book: book, detail: detail, startMs: durationMs / 2, placedAt: nil, server: server, player: FakePlayer(durationMs: durationMs))
        session = ReadingSession(book: book, server: server, listening: listening, readAlong: text, place: nil, keepsSessions: false)
        layout = BookLayout(text, measure: .forThisScreen)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        window = UIWindow(windowScene: scene)
        window.windowLevel = .alert
        window.rootViewController = UIHostingController(rootView: ReaderView(session: session, layout: layout, onClose: {}).environment(AppModel(people: [], shared: false)))
        window.makeKeyAndVisible()
        try await Task.sleep(for: .seconds(1))
        column = try XCTUnwrap(Self.column(in: window), "the reader has no column")
        caught = 0
        column.panGestureRecognizer.addTarget(self, action: #selector(panned))
        finger = try Finger(on: window)
        listening.play(from: durationMs / 2)
    }

    override func tearDown() async throws {
        session.close()
        listening.stop()
        window.isHidden = true
        window = nil
    }

    @objc private func panned(_ pan: UIPanGestureRecognizer) {
        if pan.state == .began { caught += 1 }
    }

    func testEveryFlickUpIsCaughtHoweverFastItMoves() async throws {
        await finger.make(flicks(5, up: true))
        XCTAssertEqual(caught, 5)
        try await rest()
        XCTAssertEqual(session.cursor, try sentenceAtTheEyeLine(), "where it comes to rest is the sentence you're on")
        XCTAssertFalse(session.following)
    }

    func testEveryFlickDownIsCaughtHoweverFastItMoves() async throws {
        await finger.make(flicks(5, up: false))
        XCTAssertEqual(caught, 5)
        try await rest()
        XCTAssertEqual(session.cursor, try sentenceAtTheEyeLine(), "where it comes to rest is the sentence you're on")
    }

    func testATouchThatStopsTheColumnIsNoTapOnASentence() async throws {
        let low = CGPoint(x: window.bounds.midX, y: window.bounds.height * 0.6)
        await finger.make(flicks(2, up: true) + [.init(from: low, to: low, at: 600, lasting: 60)])
        try await Task.sleep(for: .milliseconds(100))
        let stopped = column.contentOffset.y
        XCTAssertFalse(column.isDecelerating, "the touch stops it")
        try await rest()
        XCTAssertEqual(column.contentOffset.y, stopped, accuracy: 1, "and it stays there")
        XCTAssertEqual(session.cursor, try sentenceAtTheEyeLine())
        // On a column that's still, a tap is for the sentence under it, as ever.
        let tapped = try sentence(at: low.y, across: low.x - column.frame.minX)
        XCTAssertNotEqual(tapped, session.cursor)
        await finger.make([.init(from: low, to: low, at: 0, lasting: 60)])
        try await rest()
        XCTAssertEqual(session.cursor, tapped)
    }

    func testAFingerThatStopsTheColumnAndStaysBookmarksNothing() async throws {
        let low = CGPoint(x: window.bounds.midX, y: window.bounds.height * 0.6)
        await finger.make(flicks(2, up: true) + [.init(from: low, to: low, at: 600, lasting: 900)])
        XCTAssertNil(session.marking)
        try await rest()
        // On a column that's still, holding a sentence starts a bookmark, as ever.
        await finger.make([.init(from: low, to: low, at: 0, lasting: 900)])
        XCTAssertNotNil(session.marking)
    }

    // The hand, and the book ------------------------------------------------------

    /// Flicks a tenth of a second apart, the way a thumb goes far: 320 points in 80 ms. Up goes back through the book.
    private func flicks(_ count: Int, up: Bool) -> [Finger.Stroke] {
        let (x, height) = (window.bounds.midX, window.bounds.height)
        let from = CGPoint(x: x, y: height * (up ? 0.35 : 0.72))
        let to = CGPoint(x: x, y: from.y + (up ? 320 : -320))
        return (0..<count).map { .init(from: from, to: to, at: Double($0) * 190, lasting: 80) }
    }

    /// Until the column is still.
    private func rest() async throws {
        var before = CGFloat.nan
        for _ in 0..<80 where column.contentOffset.y != before || column.isDecelerating {
            before = column.contentOffset.y
            try await Task.sleep(for: .milliseconds(100))
        }
        // A glide to a sentence tapped takes 0.6 s, and is told of as it starts.
        try await Task.sleep(for: .milliseconds(700))
    }

    /// The sentence a third of the way down the screen, worked out apart from the reader.
    private func sentenceAtTheEyeLine() throws -> Int {
        try sentence(at: column.bounds.height * 0.32 + layout.measure.lineHeight / 2, across: layout.measure.width)
    }

    /// The sentence at a point of the screen, this far down it and across the column.
    private func sentence(at down: CGFloat, across x: CGFloat) throws -> Int {
        let y = column.contentOffset.y + down
        let block = try XCTUnwrap(layout.paragraph(at: y))
        let paragraph = layout.paragraphs[block]
        return try XCTUnwrap(session.sentences.at(paragraph.character(at: CGPoint(x: x, y: y - paragraph.top)), in: block))
    }

    private static func column(in view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView, scroll.delegate is ReaderViewController { return scroll }
        return view.subviews.lazy.compactMap { column(in: $0) }.first
    }

    /// Paragraphs of two to seven sentences, each placed in the narration.
    private static func book(paragraphs: Int) -> ReadAlong {
        let words = "the lamp was lit and nobody came to the door until long after the rain had stopped and the street was quiet again".split(separator: " ")
        var ms = 0
        let blocks = (0..<paragraphs).map { p -> ReadAlong.Block in
            var text = ""
            var sentences: [ReadAlong.Sentence] = []
            for s in 0..<(2 + p % 6) {
                let start = text.utf16.count
                let count = 8 + (p * 7 + s * 5) % 16
                text += (0..<count).map { words[(p + s + $0) % words.count] }.joined(separator: " ") + ". "
                sentences.append(.init(start: start, end: text.utf16.count, ms: ms, endMs: ms + count * 350, exact: true))
                ms += count * 350
            }
            return .init(k: .p, level: nil, runs: [.init(t: text, i: nil, b: nil)], indent: true, center: nil, space: nil, quote: nil, sentences: sentences)
        }
        return ReadAlong(contents: [.init(title: "One", block: 0)], blocks: blocks, check: nil, ready: true, off: nil, transcribed: nil)
    }
}
