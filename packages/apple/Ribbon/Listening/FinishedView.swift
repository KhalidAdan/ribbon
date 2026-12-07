import SwiftUI

/// The end of a book: a quiet card that says when it was started and
/// finished, and the time spent with it on every device, then what's next in
/// its series, for the person to start when they choose: there's no
/// countdown. A book in several series has the next in each other one under
/// the buttons, to start instead. Menu, or Done, goes back to where it ended.
struct FinishedView: View {
    @Environment(AppModel.self) private var model
    let listening: Listening
    @FocusState private var focused: Focus?
    @Environment(\.upright) private var upright

    private enum Focus: Hashable {
        case next, done
    }

    var body: some View {
        let book = listening.book
        let nexts = model.upNext(after: book)
        let next = nexts.first
        ZStack {
            Color.canvas.ignoresSafeArea()
            if Look.phone {
                GeometryReader { space in
                    ScrollView { phoneCard(book, nexts, height: space.size.height - 2 * 24).padding(.vertical, 24) }
                }
            } else {
                card(book, nexts)
            }
        }
        .defaultFocus($focused, next == nil ? .done : .next)
        #if os(tvOS)
        .onExitCommand { model.closeFinished() }
        #endif
    }

    /// The cover, the end, and what's next: beside each other, or one above the other when upright.
    private func card(_ book: ServerBook, _ nexts: [AppModel.NextInSeries]) -> some View {
        let next = nexts.first
        // Upright, the iPad has the cover above the rest.
        let side = upright ? AnyLayout(VStackLayout(alignment: .leading, spacing: 56.scaled)) : AnyLayout(HStackLayout(alignment: .center, spacing: 96.scaled))
        return side {
            CoverView(book: book, size: 420)
            VStack(alignment: .leading, spacing: 0) {
                Text("The end").font(.ui(24, weight: 500)).foregroundStyle(Color.ink3)
                Text(book.title).font(.book(64, weight: 500)).foregroundStyle(Color.ink).lineLimit(3).padding(.top, 10.scaled)
                Text(book.author.isEmpty ? "Author unknown" : book.author).font(.ui(26)).foregroundStyle(Color.ink2).padding(.top, 12.scaled)
                // Once the server has closed the listen-through, which takes a moment.
                Text(howItWent ?? " ")
                    .font(.ui(26)).foregroundStyle(Color.ink).lineSpacing(6.scaled).monospacedDigit()
                    .padding(.leading, 18.scaled)
                    .overlay(alignment: .leading) { Rectangle().fill(Color.lineStrong).frame(width: 2) }
                    .padding(.top, 40.scaled)
                    .opacity(howItWent == nil ? 0 : 1)
                    .animation(.easeOut(duration: 0.3), value: howItWent)

                if let next {
                    UpNext(book: next.book, series: next.series).padding(.top, 64.scaled)
                }
                HStack(spacing: 24.scaled) {
                    if let next { start(next) }
                    done
                }
                .padding(.top, (next == nil ? 56 : 32).scaled)
                // What's next in the other series the book is in.
                ForEach(nexts.dropFirst()) { other in
                    startInstead(other)
                        .padding(.top, 24.scaled)
                }
            }
            .frame(maxWidth: 1000.scaled, alignment: .leading)
        }
        .screenEdges(horizontal: 120, vertical: 0)
    }

    /// On a phone, all of it centred: the cover as large as the rest leaves room for on the screen (`CoverFirst`),
    /// the title a size down from the TV's, and what's next as a row under a hairline. The phone's screen is too short
    /// for a large cover with what's next under it, so the cover gives way; where it can give no more, they scroll.
    private func phoneCard(_ book: ServerBook, _ nexts: [AppModel.NextInSeries], height: CGFloat) -> some View {
        let next = nexts.first
        return CoverFirst(height: height) {
            CoverView(book: book, size: 420, fills: true)
            VStack(spacing: 0) {
                Text("The end").font(.ui(24, weight: 500)).foregroundStyle(Color.ink3)
                Text(book.title).font(.book(46, weight: 500)).foregroundStyle(Color.ink).lineLimit(3).padding(.top, 6)
                Text(book.author.isEmpty ? "Author unknown" : book.author).font(.ui(26)).foregroundStyle(Color.ink2).padding(.top, 8)
                Text(howItWent ?? " ")
                    .font(.ui(26)).foregroundStyle(Color.ink).monospacedDigit()
                    .padding(.top, 16)
                    .opacity(howItWent == nil ? 0 : 1)
                    .animation(.easeOut(duration: 0.3), value: howItWent)
                if let next {
                    UpNext(book: next.book, series: next.series, centred: true).padding(.top, 28)
                }
                HStack(spacing: 12) {
                    if let next { start(next) }
                    done
                }
                .padding(.top, 24)
                ForEach(nexts.dropFirst()) { other in
                    startInstead(other)
                        .padding(.top, 12)
                }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
        .padding(.horizontal, 20)
    }

    /// Start listening to what's next in the book's first series.
    private func start(_ next: AppModel.NextInSeries) -> some View {
        Button { Task { await model.listenToNext(next.book, in: next.series) } } label: {
            Label(model.opening == next.id ? "Opening…" : "Start listening", systemImage: "play.fill")
        }
        .buttonStyle(RibbonButtonStyle(kind: .primary))
        .focused($focused, equals: .next)
    }

    /// Start what's next in another series the book is in, instead, named.
    private func startInstead(_ other: AppModel.NextInSeries) -> some View {
        Button { Task { await model.listenToNext(other.book, in: other.series) } } label: {
            Label(model.opening == other.id ? "Opening…" : "Next in \(other.series.name): \(other.series.title(of: other.book))", systemImage: "play.fill")
        }
        .buttonStyle(RibbonButtonStyle())
    }

    private var done: some View {
        Button("Done") { model.closeFinished() }
            .buttonStyle(RibbonButtonStyle())
            .focused($focused, equals: .done)
    }

    /// "Started on 3 October, finished today. 11h 20m of listening, over 9 days."
    private var howItWent: String? {
        guard let read = listening.finishedRead, let started = Moment.read(read.started) else { return nil }
        let finished = Moment.read(read.finished) ?? Date()
        let calendar = Calendar.current
        let days = (calendar.dateComponents([.day], from: calendar.startOfDay(for: started), to: calendar.startOfDay(for: finished)).day ?? 0) + 1
        var words = days == 1 ? "Started and finished \(Self.day(finished))." : "Started \(Self.day(started)), finished \(Self.day(finished))."
        if read.listenedMs > 0 {
            words += " \(Format.left(read.listenedMs)) of listening\(days > 1 ? ", over \(days) days" : "")."
        }
        return words
    }

    /// A day as a sentence says it: "today", "yesterday", "on 3 October", with the year when it isn't this one.
    private static func day(_ date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return "today" }
        if calendar.isDateInYesterday(date) { return "yesterday" }
        let thisYear = calendar.isDate(date, equalTo: Date(), toGranularity: .year)
        return "on \(date.formatted(thisYear ? .dateTime.day().month(.wide) : .dateTime.day().month(.wide).year()))"
    }
}

/// The next book in the series, under a hairline: its number in the series, cover, title and length.
private struct UpNext: View {
    let book: ServerBook
    let series: Library.Series
    /// On a phone's centred card, the label is centred, and so is the row, as a whole; its words still read from the left.
    var centred = false

    var body: some View {
        let index = series.books.firstIndex { $0.id == book.id } ?? 0
        VStack(alignment: centred ? .center : .leading, spacing: 22.scaled) {
            Rectangle().fill(Color.line).frame(height: 1)
            Text("Up next in \(series.name)").font(.ui(24, weight: 500)).foregroundStyle(Color.ink3)
            HStack(spacing: 28.scaled) {
                CoverView(book: book, size: 150)
                VStack(alignment: .leading, spacing: 8.scaled) {
                    Text("Book \(series.number(of: book, at: index)) of \(series.books.count)").font(.ui(22)).foregroundStyle(Color.ink2)
                    Text(book.title).font(.book(40, weight: 500)).foregroundStyle(Color.ink).lineLimit(2)
                    Text("\(book.author.isEmpty ? "" : "\(book.author) · ")\(Format.left(book.durationMs))").font(.ui(22)).foregroundStyle(Color.ink2).monospacedDigit()
                }
                .multilineTextAlignment(.leading)
            }
        }
    }
}
