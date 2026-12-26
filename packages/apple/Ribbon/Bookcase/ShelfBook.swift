import Foundation
import Lamplit

// The bookcase's books are Lamplit's `ShelfBook`: what a spine says and how thick it stands. Ribbon makes each from its
// server's book, and keeps that book along as the shelf book's `source`, for the book's page.

extension ShelfBook {
    init(book: ServerBook, fraction: Double, finished: Bool) {
        self.init(
            id: book.id,
            title: book.title,
            author: book.author,
            words: Self.words(of: book),
            coverHash: book.cover?.hash,
            added: book.addedAt.flatMap { Self.withFraction.date(from: $0) ?? Self.plain.date(from: $0) },
            fraction: fraction,
            finished: finished,
            source: book
        )
    }

    /// The server's book, for its page. Every shelf book in Ribbon is made from one (`init(book:fraction:finished:)`).
    var book: ServerBook { source.base as! ServerBook }

    var hours: Double { Double(book.durationMs) / 3_600_000 }
    var textOnly: Bool { !book.audio }

    /// How long a book is in words, which is how thick it stands (`thickness`):
    /// - its EPUB's words, as the server counted them from its text;
    /// - for an audiobook with no EPUB, or one the server hasn't read yet, its narration's length at the pace narrators
    ///   read, which is right to about a fifth, as narrators' paces differ;
    /// - for an EPUB not counted yet (a server older than 0.32), its size at about five bytes a word;
    /// - and a novel's length when there's nothing to go by.
    static func words(of book: ServerBook) -> Double {
        if let counted = book.words, counted > 0 { return Double(counted) }
        // A comic is as thick as its pages: the shelf's page is 500 words (Lamplit's ShelfLayout.swift).
        if book.isComic, let pages = book.pages, pages > 0 { return Double(pages) * 500 }
        if book.audio, book.durationMs > 0 { return Double(book.durationMs) / 3_600_000 * wordsPerHour }
        if let bytes = book.ebookBytes { return min(400_000, max(20_000, Double(bytes) / 5)) }
        return 90_000
    }

    /// Narration runs about 9,350 words an hour: the median of 23 of the owner's books that have both editions (7,400 to 10,600).
    static let wordsPerHour: Double = 9_350

    private static let withFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()
    private static let plain = ISO8601DateFormatter()
}

extension Library {
    /// Every book on the shelf as the bookcase knows it, with how far you are in it.
    var shelfBooks: [ShelfBook] {
        shelved.map { ShelfBook(book: $0, fraction: fraction(of: $0), finished: progress[$0.id]?.finished ?? false) }
    }
}
