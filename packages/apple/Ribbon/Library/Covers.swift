import SwiftUI

/// The covers every place is made of (docs/NAVIGATION.md), as the desktop's are
/// (packages/desktop/src/ui/shelf-cards.tsx): a book as its cover with its name
/// under it, a series as the next book's cover on a stack of the others, in a
/// grid (Books, Series) or a row that scrolls sideways (Home). Your place in a
/// book is a hairline in amber along the foot of its cover, and nothing else
/// marks it.

/// How wide a cover is in a row, at the TV's size: on a phone about 43% of the screen's width, so two and a bit
/// show and the cut one says there's more, as DC's app does.
let rowCover: CGFloat = 260

/// A book's cover, square as the desktop draws covers, cropped to fill, in
/// its own colour before the picture arrives so nothing moves when it does;
/// the title's initials when there's no picture. Its size is the TV's; in a
/// grid it fills the width it's given (`fills`).
struct CoverView: View {
    @Environment(AppModel.self) private var model
    let book: ServerBook
    let size: CGFloat
    var fills = false
    @State private var image: UIImage?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: max(4, min(size, 400) * 0.025).scaled)
        Color(uiColor: UIColor(hex: book.cover?.colour) ?? Look.raised)
            .frame(width: fills ? nil : size.scaled, height: fills ? nil : size.scaled)
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
                } else if book.cover == nil {
                    Text(initials).font(.ui(size * 0.2, weight: 500)).foregroundStyle(Color.ink3)
                }
            }
            .clipShape(shape)
            .overlay(shape.stroke(Color.line))
            // The book is named in words wherever its cover is shown.
            .accessibilityHidden(true)
            .task(id: book.cover?.hash) {
                guard let hash = book.cover?.hash, let server = model.server else { return }
                let found = try? await server.cover(hash, width: size > 200 ? 800 : 400)
                withAnimation(.easeOut(duration: 0.2)) { image = found }
            }
    }

    /// The first letters of the title's first two words, as the desktop's cover does when it has no picture
    /// (packages/desktop/src/ui/Cover.tsx): words that start with a letter, so "07. Legion" reads L, not 0L.
    private var initials: String {
        let words = book.title.split(whereSeparator: \.isWhitespace)
        let lettered = words.filter { $0.first?.isLetter == true }
        let initials = (lettered.isEmpty ? words : lettered).prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
        return initials.isEmpty ? "?" : initials
    }
}

extension UIColor {
    /// A colour as the server writes one: `#7c7251`.
    convenience init?(hex: String?) {
        guard let hex, hex.hasPrefix("#"), let value = UInt32(hex.dropFirst(), radix: 16) else { return nil }
        self.init(rgb: value)
    }
}

/// A book as its cover, with how far through it you are along the cover's foot, a check when it's finished, and its
/// title, who wrote it (or `note`, "2 of 5 · Barsoom") and how far or how long under it. It opens the book's page.
/// In a row it's `rowCover` wide; in a grid, as wide as its column.
struct BookCover: View {
    @Environment(AppModel.self) private var model
    let book: ServerBook
    var note: String?
    var series: Library.Series?
    var inRow = true

    var body: some View {
        let library = model.library
        let progress = library?.progress(of: book)
        let underway = progress.map { $0.started && !$0.finished } ?? false
        Button { model.open(book, in: series) } label: {
            VStack(alignment: .leading, spacing: 14.scaled) {
                CoverView(book: book, size: rowCover, fills: !inRow)
                    .overlay(alignment: .bottom) {
                        if underway { PlaceAlongFoot(fraction: library?.fraction(of: book) ?? 0) }
                    }
                    .overlay(alignment: .topTrailing) {
                        if progress?.finished == true { FinishedMark().padding(10.scaled) }
                    }
                VStack(alignment: .leading, spacing: 4.scaled) {
                    Text(book.title).font(.ui(24, weight: 500)).foregroundStyle(Color.ink).lineLimit(2).multilineTextAlignment(.leading)
                    Text(note ?? (book.author.isEmpty ? "Author unknown" : book.author)).font(.ui(20)).foregroundStyle(Color.ink2).lineLimit(1)
                    Text(library?.standing(of: book) ?? "").font(.ui(20)).foregroundStyle(Color.ink3).monospacedDigit().lineLimit(1)
                }
                .padding(.horizontal, 2.scaled)
            }
            .frame(width: inRow ? rowCover.scaled : nil, alignment: .leading)
            .frame(maxWidth: inRow ? nil : .infinity, alignment: .topLeading)
            .contentShape(Rectangle())
        }
        .buttonStyle(CoverStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(book.title)
        .accessibilityValue([note ?? book.author, library?.standing(of: book) ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
    }
}

/// A series as a cover: the next book's, with the edges of the others standing up behind it, its name, how many
/// books and how far, a mark per book, and what's next. It opens the next book's page, listing the series.
struct SeriesCover: View {
    @Environment(AppModel.self) private var model
    let series: Library.Series
    var inRow = true

    var body: some View {
        let library = model.library
        let finished = series.books.filter { library?.progress(of: $0)?.finished == true }.count
        let next = series.books.first { library?.progress(of: $0)?.finished != true } ?? series.books[0]
        let started = library?.progress(of: next)?.started == true
        let allDone = finished == series.books.count
        let count = series.books.count
        Button { model.open(next, in: series) } label: {
            VStack(alignment: .leading, spacing: 14.scaled) {
                CoverView(book: next, size: rowCover, fills: !inRow)
                    .padding(.top, count > 1 ? 18.scaled : 0)
                    .background(alignment: .top) {
                        // The books behind, each a little narrower and higher, as a stack seen from the front.
                        GeometryReader { space in
                            let w = space.size.width
                            ZStack(alignment: .top) {
                                if count > 2 { RoundedRectangle(cornerRadius: 6.scaled).fill(Color.raised).overlay(RoundedRectangle(cornerRadius: 6.scaled).stroke(Color.line)).frame(width: w * 0.76, height: w * 0.5) }
                                if count > 1 { RoundedRectangle(cornerRadius: 6.scaled).fill(Color.raised).overlay(RoundedRectangle(cornerRadius: 6.scaled).stroke(Color.lineStrong)).frame(width: w * 0.88, height: w * 0.5).offset(y: 9.scaled) }
                            }
                            .frame(width: w)
                        }
                    }
                VStack(alignment: .leading, spacing: 4.scaled) {
                    Text(series.name).font(.ui(24, weight: 500)).foregroundStyle(Color.ink).lineLimit(1)
                    Text("\(count) \(count == 1 ? "book" : "books")\(standing(finished: finished, allDone: allDone))").font(.ui(20)).foregroundStyle(Color.ink2).monospacedDigit().lineLimit(1)
                    SegmentedProgress(parts: series.books.map { library?.fraction(of: $0) ?? 0 }).padding(.vertical, 8.scaled)
                    Text(allDone ? "Every book finished" : started ? "\(next.audio ? "Listening to" : "Reading") \(series.title(of: next))" : "Up next: \(series.title(of: next))")
                        .font(.ui(20)).foregroundStyle(Color.ink3).lineLimit(1)
                }
                .padding(.horizontal, 2.scaled)
            }
            .frame(width: inRow ? rowCover.scaled : nil, alignment: .leading)
            .frame(maxWidth: inRow ? nil : .infinity, alignment: .topLeading)
            .contentShape(Rectangle())
        }
        .buttonStyle(CoverStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(series.name)
    }

    /// What follows the count: what's finished and how long is left to hear. A series only read has no hours.
    private func standing(finished: Int, allDone: Bool) -> String {
        if allDone { return " · all finished" }
        let library = model.library
        let left = series.books.reduce(0) { sum, book in
            let p = library?.progress(of: book)
            return sum + (p?.finished == true ? 0 : book.durationMs - (p?.ms ?? 0))
        }
        let hours = left > 0 ? Format.left(left).replacingOccurrences(of: #" \d+m$"#, with: "", options: .regularExpression) : ""
        if finished > 0 { return " · \(finished) finished\(hours.isEmpty ? "" : " · \(hours) to go")" }
        return hours.isEmpty ? "" : " · \(hours)"
    }
}

/// Your place in a book, as a hairline in amber along the foot of its cover, on a darkened track.
struct PlaceAlongFoot: View {
    let fraction: Double

    var body: some View {
        GeometryReader { space in
            ZStack(alignment: .leading) {
                Rectangle().fill(Color.black.opacity(0.45))
                Rectangle().fill(Color.place).frame(width: space.size.width * max(0.02, min(1, fraction)))
            }
        }
        .frame(height: 5.scaled)
        .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: 6.scaled, bottomTrailingRadius: 6.scaled))
        .accessibilityHidden(true)
    }
}

/// A finished book's check, in a small round badge on its cover's corner.
struct FinishedMark: View {
    var body: some View {
        Image(systemName: "checkmark")
            .font(.system(size: 16.scaled, weight: .bold))
            .foregroundStyle(Color.ink)
            .frame(width: 34.scaled, height: 34.scaled)
            .background(Circle().fill(Color.canvas.opacity(0.8)))
            .overlay(Circle().stroke(Color.line))
            .accessibilityHidden(true)
    }
}

/// A row of covers that scrolls sideways under a title and one line, with the way to see them all on the right.
struct CoverRow<Content: View>: View {
    let title: String
    var description: String?
    var seeAll: (() -> Void)?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 24.scaled) {
            SectionHeader(title: title, description: description) {
                if let seeAll {
                    Button("See all", action: seeAll).buttonStyle(RibbonButtonStyle())
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 32.scaled) { content }
                    .padding(24.scaled)
            }
            .padding(-24.scaled)
            .scrollClipDisabled()
        }
        #if os(tvOS)
        .focusSection()
        #endif
    }
}

/// Covers in a grid: two across on a phone, as many as fit elsewhere, the same gap down as across.
struct CoverGrid<Content: View>: View {
    var wide = false
    @ViewBuilder var content: Content
    @Environment(\.narrow) private var narrow

    var body: some View {
        let gap = narrow ? 16 : 40.scaled
        LazyVGrid(columns: [GridItem(.adaptive(minimum: narrow ? 140 : (wide ? 260 : 200).scaled, maximum: 420.scaled), spacing: gap, alignment: .top)], alignment: .leading, spacing: gap * 1.4) {
            content
        }
    }
}

/// How a cover lifts: on the TV with the focus, the whole card a little larger with a shadow, as the system's own
/// posters do; under a finger, a press shrinks it.
struct CoverStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Lift(configuration: configuration)
    }

    private struct Lift: View {
        let configuration: Configuration
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .scaleEffect(configuration.isPressed ? Pressed.card(settlingTo: 1.06) : focused ? 1.08 : 1, anchor: .top)
                .shadow(color: .black.opacity(focused ? 0.55 : 0), radius: 24, y: 16)
                .lifts(focused: focused, pressed: configuration.isPressed)
        }
    }
}
