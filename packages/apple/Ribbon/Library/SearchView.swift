import SwiftUI

/// Find a book, or a line you remember in any book, by saying it: the field
/// has the focus when the screen opens, so holding the remote's microphone
/// button dictates straight into it (typing works too). On the iPad, the
/// keyboard is up when the screen opens, with its own microphone.
///
/// The server answers both. The books whose title, author, narrator or series
/// have every word come first, as the desktop's search finds them
/// (packages/core/src/search.ts); choosing one opens its page. Then the
/// sentences that best match, in every book's text
/// (packages/server/src/library/search.ts), as the book's own words with the
/// ones that matched lit; choosing one opens Read along on that sentence, the
/// narrator where it was: left listens from it, right goes back.
struct SearchView: View {
    @Environment(AppModel.self) private var model
    @State private var words = ""
    @State private var books: [ServerBook] = []
    @State private var results: [SearchResult] = []
    /// What the results are for, so they don't say "nothing found" for words still being typed.
    @State private var searched = ""
    @State private var problem: String?
    @FocusState private var fieldFocused: Bool

    var body: some View {
        ZStack(alignment: .top) {
            Color.canvas.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 40.scaled) {
                SectionHeader(title: "Search", description: Self.howTo)
                TextField("Say or type a title, an author, or words you remember", text: $words)
                    .font(.ui(30))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($fieldFocused)
                    .ribbonField()
                    .frame(maxWidth: 1100.scaled)
                ScrollView {
                    VStack(alignment: .leading, spacing: 6.scaled) {
                        let asked = words.trimmingCharacters(in: .whitespacesAndNewlines)
                        let series = matchingSeries(asked)
                        let people = matchingPeople(asked)
                        if asked.isEmpty {
                            Browse()
                        } else if let problem {
                            Text(problem).font(.ui(24)).foregroundStyle(Color.ink2)
                        } else if !searched.isEmpty && results.isEmpty && books.isEmpty && series.isEmpty && people.isEmpty {
                            Text("Nothing in your books matches “\(searched)”.").font(.ui(24)).foregroundStyle(Color.ink2)
                        }
                        if !asked.isEmpty && !series.isEmpty {
                            Label(words: "Series")
                            ForEach(series) { s in SeriesRow(series: s) }
                        }
                        if !asked.isEmpty && !people.isEmpty {
                            Label(words: "People").padding(.top, series.isEmpty ? 0 : 24.scaled)
                            PeopleGrid(people: people)
                        }
                        if !asked.isEmpty && !books.isEmpty {
                            Label(words: "Books").padding(.top, series.isEmpty && people.isEmpty ? 0 : 24.scaled)
                            ForEach(books) { book in BookRow(book: book) }
                        }
                        if !asked.isEmpty && !results.isEmpty {
                            Label(words: "Lines").padding(.top, books.isEmpty && series.isEmpty && people.isEmpty ? 0 : 24.scaled)
                        }
                        ForEach(asked.isEmpty ? [] : results, id: \.self) { result in
                            if let book = model.library?.books.first(where: { $0.id == result.book }) {
                                ResultRow(result: result, book: book)
                            }
                        }
                    }
                    .padding(24.scaled)
                }
                .padding(-24.scaled)
                .scrollClipDisabled()
            }
            .screenEdges(horizontal: 96, vertical: 72)
        }
        .defaultFocus($fieldFocused, true)
        #if os(iOS)
        // A place of its own, Search waits for a touch on its field before the keyboard comes up, so the people to
        // browse by show first; scrolling puts the keyboard away again.
        .scrollDismissesKeyboard(.immediately)
        #endif
        // Searched a moment after the words stop changing, so dictation and typing ask once, not at every letter.
        .task(id: words) {
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            await search()
        }
    }

    #if os(tvOS)
    private static let howTo = "Hold the remote's microphone button and say a book's title or author, or a line you remember. Ribbon finds the book, or the sentence in any of your books."
    #else
    private static let howTo = "Type a book's title or author, or a line you remember, or say it with the keyboard's microphone. Ribbon finds the book, or the sentence in any of your books."
    #endif

    /// The series whose names have every word typed.
    private func matchingSeries(_ asked: String) -> [Library.Series] {
        let words = Self.words(asked)
        guard !words.isEmpty else { return [] }
        return (model.library?.series ?? []).filter { s in words.allSatisfy { s.name.folded.contains($0) } }
    }

    /// Everyone who wrote or read a book here whose name has every word typed.
    private func matchingPeople(_ asked: String) -> [(person: BookPerson, books: Int)] {
        let words = Self.words(asked)
        guard !words.isEmpty, let library = model.library else { return [] }
        let all = library.people(BookPerson.author, of: \.author) + library.people(BookPerson.narrator, of: \.narrator)
        return all.filter { p in words.allSatisfy { p.person.name.folded.contains($0) } }
    }

    private static func words(_ asked: String) -> [String] {
        asked.folded.split(whereSeparator: \.isWhitespace).map(String.init)
    }

    private func search() async {
        let asked = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !asked.isEmpty, let server = model.server else {
            books = []
            results = []
            searched = ""
            return
        }
        do {
            let found = try await server.search(asked)
            // The library's own books, in the server's order: the ones there are to listen to.
            let shelf = Dictionary(model.library?.books.map { ($0.id, $0) } ?? [], uniquingKeysWith: { first, _ in first })
            books = found.books.compactMap { shelf[$0] }
            results = found.lines
            searched = asked
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
    }
}

extension String {
    /// Without case or accents, to match typed words against: "Brontë" is found by "bronte".
    var folded: String { folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }
}

/// Before anything is typed: everyone who wrote or read your books, the most books first, to browse by. Choosing one
/// lists everything of theirs.
private struct Browse: View {
    @Environment(AppModel.self) private var model
    @State private var everyone = false

    var body: some View {
        let library = model.library
        let authors = library?.people(BookPerson.author, of: \.author) ?? []
        let narrators = library?.people(BookPerson.narrator, of: \.narrator) ?? []
        VStack(alignment: .leading, spacing: 6.scaled) {
            if !authors.isEmpty {
                Label(words: "Authors")
                PeopleGrid(people: everyone ? authors : Array(authors.prefix(12)))
            }
            if !narrators.isEmpty {
                Label(words: "Narrators").padding(.top, 24.scaled)
                PeopleGrid(people: everyone ? narrators : Array(narrators.prefix(12)))
            }
            if !everyone && (authors.count > 12 || narrators.count > 12) {
                Button("Everyone") { everyone = true }.buttonStyle(RibbonButtonStyle()).padding(.top, 24.scaled).padding(.horizontal, 20.scaled)
            }
        }
    }
}

/// People in columns, each with what they did: choosing one lists everything of theirs (BooksView).
private struct PeopleGrid: View {
    @Environment(AppModel.self) private var model
    @Environment(\.narrow) private var narrow
    let people: [(person: BookPerson, books: Int)]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: narrow ? 300 : 440.scaled), spacing: 12.scaled)], alignment: .leading, spacing: 6.scaled) {
            ForEach(people, id: \.person) { p in
                Button { model.showBooks(by: p.person) } label: {
                    HStack(spacing: 16.scaled) {
                        Text(p.person.name).font(.ui(24, weight: 500)).foregroundStyle(Color.ink).lineLimit(1)
                        Spacer(minLength: 12.scaled)
                        Text(role(p)).font(.ui(20)).foregroundStyle(Color.ink3).monospacedDigit()
                    }
                    .padding(.vertical, 16.scaled)
                    .padding(.horizontal, 20.scaled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(LiftStyle.row(radius: 12))
            }
        }
        #if os(tvOS)
        .focusSection()
        #endif
    }

    private func role(_ p: (person: BookPerson, books: Int)) -> String {
        switch p.person {
        case .author: return "wrote \(p.books)"
        case .narrator: return "read \(p.books)"
        }
    }
}

/// A series found by its name: its next book's cover, its name and how many books. It opens the next book's page,
/// listing the series.
private struct SeriesRow: View {
    @Environment(AppModel.self) private var model
    let series: Library.Series

    var body: some View {
        let next = series.books.first { model.library?.progress(of: $0)?.finished != true } ?? series.books[0]
        Button { model.open(next, in: series) } label: {
            HStack(alignment: .center, spacing: 24.scaled) {
                CoverView(book: next, size: 72)
                VStack(alignment: .leading, spacing: 6.scaled) {
                    Text(series.name).font(.ui(26, weight: 500)).foregroundStyle(Color.ink).lineLimit(1)
                    Text("\(series.books.count) \(series.books.count == 1 ? "book" : "books") · up next \(series.title(of: next))").font(.ui(20)).foregroundStyle(Color.ink3).lineLimit(1)
                }
                Spacer(minLength: 24.scaled)
            }
            .padding(.vertical, 16.scaled)
            .padding(.horizontal, 20.scaled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(LiftStyle.row(radius: 12))
    }
}

/// What a group of what was found is: "Books", "Lines".
private struct Label: View {
    let words: String

    var body: some View {
        Text(words).font(.ui(22, weight: 500)).foregroundStyle(Color.ink3).padding(.horizontal, 20.scaled).padding(.bottom, 4.scaled)
    }
}

/// A book in a list (a search's, or the list of books): its cover, its title in the book's face, who wrote and reads
/// it, and how far through it you are.
struct BookRow: View {
    @Environment(AppModel.self) private var model
    let book: ServerBook

    var body: some View {
        Button { model.open(book) } label: {
            HStack(alignment: .center, spacing: 24.scaled) {
                CoverView(book: book, size: 72)
                VStack(alignment: .leading, spacing: 6.scaled) {
                    Text(book.title).font(.book(28, weight: 500)).foregroundStyle(Color.ink).lineLimit(2).multilineTextAlignment(.leading)
                    // At a large text size a byline takes a second line before it is cut short.
                    Text(byline).font(.ui(20)).foregroundStyle(Color.ink3).lineLimit(Look.typeScale > 1.15 ? 2 : 1).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 24.scaled)
                Text(model.library?.standing(of: book) ?? "").font(.ui(20)).foregroundStyle(Color.ink2).monospacedDigit().lineLimit(1)
            }
            .padding(.vertical, 16.scaled)
            .padding(.horizontal, 20.scaled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(LiftStyle.row(radius: 12))
    }

    private var byline: String {
        let author = book.author.isEmpty ? "Author unknown" : book.author
        return book.narrator.isEmpty ? author : "\(author), read by \(book.narrator)"
    }
}

/// A sentence found: its words in the book's face, the matched ones lit, and where it is.
private struct ResultRow: View {
    @Environment(AppModel.self) private var model
    let result: SearchResult
    let book: ServerBook

    var body: some View {
        Button { Task { await model.readAlong(book, at: result.sentence) } } label: {
            HStack(alignment: .top, spacing: 24.scaled) {
                CoverView(book: book, size: 72)
                VStack(alignment: .leading, spacing: 10.scaled) {
                    Text(words).lineLimit(3).multilineTextAlignment(.leading)
                    Text(model.opening == book.id ? "Opening…" : place)
                        .font(.ui(20)).foregroundStyle(Color.ink3).monospacedDigit().lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 16.scaled)
            .padding(.horizontal, 20.scaled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(LiftStyle.row(radius: 12))
    }

    /// The sentence, in Newsreader, the words that matched in full ink and the rest a step back.
    private var words: AttributedString {
        let text = result.text
        let utf16 = text.utf16
        var out = AttributedString()
        var at = 0
        func piece(_ from: Int, _ to: Int, matched: Bool) {
            guard to > from, let start = utf16.index(utf16.startIndex, offsetBy: from, limitedBy: utf16.endIndex),
                  let end = utf16.index(utf16.startIndex, offsetBy: to, limitedBy: utf16.endIndex) else { return }
            var part = AttributedString(String(text[start..<end]))
            part.font = .book(28, weight: matched ? 600 : 400)
            part.foregroundColor = matched ? .ink : .ink2
            out += part
        }
        for match in result.matches where match.count == 2 && match[0] >= at {
            piece(at, match[0], matched: false)
            piece(match[0], match[0] + match[1], matched: true)
            at = match[0] + match[1]
        }
        piece(at, utf16.count, matched: false)
        return out
    }

    /// "The Wonderful Wizard of Oz · Chapter XVI The Magic Art of the Great Humbug · 3:12:40"; no time in a book that is
    /// only its text.
    private var place: String {
        [book.title, result.chapter, book.audio ? Format.duration(result.ms) : nil].compactMap { $0 }.joined(separator: " · ")
    }
}
