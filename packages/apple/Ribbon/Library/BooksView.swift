import SwiftUI

/// Books (docs/NAVIGATION.md): every book you have, as a grid of covers, with how many there are, as the desktop's
/// (packages/desktop/src/ui/BooksPane.tsx). Chips say which you're shown (every book, those in progress, not
/// started, finished) and the order is yours to choose; the app remembers both. The bookcase shows the same books as
/// a room to look at; this is where to find one.
///
/// Opened for a person (`by`), from their name on a book's page or in Search, it lists what they wrote, or what they
/// read aloud, over the place it was opened from.
struct BooksView: View {
    @Environment(AppModel.self) private var model
    let by: BookPerson?
    @AppStorage("books.order") private var order = BookOrder.title
    @AppStorage("books.standing") private var standing = Standing.all

    var body: some View {
        let library = model.library
        let all = by.map { (library?.books ?? []).by($0) } ?? (library?.shelved ?? [])
        let books = all.filter { standing.holds($0, library) }.inOrder(order)
        ScrollView {
            VStack(alignment: .leading, spacing: 36.scaled) {
                SectionHeader(title: title(shown: books.count, of: all.count), description: described) {
                    if all.count > 1 { orderMenu }
                }
                if all.count > 1 { chips(all, library) }
                if all.isEmpty {
                    Text(by == nil ? "No books on \(model.host) yet." : "Nothing \(by!.said) is in the library now.").font(.ui(24)).foregroundStyle(Color.ink2)
                } else if books.isEmpty {
                    Text("None \(standing.said).").font(.ui(24)).foregroundStyle(Color.ink2)
                }
                CoverGrid {
                    ForEach(books) { book in BookCover(book: book, inRow: false) }
                }
            }
            .screenEdges(horizontal: 96, vertical: 56)
        }
        .background(Color.canvas.ignoresSafeArea())
        // How far through each book, again each time the place shows.
        .task { await model.loadLibrary() }
    }

    /// "All 182 books", "12 of 182 books", or a person's name.
    private func title(shown: Int, of all: Int) -> String {
        if let by { return by.name }
        if standing != .all { return "\(shown) of \(all) books" }
        return all == 1 ? "1 book" : "All \(all) books"
    }

    /// "By title." or "Written by them, by title."
    private var described: String {
        let said = by.map { "Everything \($0.said), " } ?? ""
        return "\(said)\(said.isEmpty ? order.said.prefix(1).uppercased() + order.said.dropFirst() : order.said)."
    }

    /// Which books show: each chip with how many it holds, the one chosen lit.
    private func chips(_ all: [ServerBook], _ library: Library?) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 14.scaled) {
                ForEach(Standing.allCases) { s in
                    let count = all.filter { s.holds($0, library) }.count
                    Button { standing = s } label: {
                        HStack(spacing: 10.scaled) {
                            Text(s.name)
                            Text("\(count)").foregroundStyle(standing == s ? Color.canvas.opacity(0.6) : Color.ink3).monospacedDigit()
                        }
                    }
                    .buttonStyle(ChipStyle(chosen: standing == s))
                    .accessibilityValue("\(count) books")
                    .accessibilityAddTraits(standing == s ? .isSelected : [])
                }
            }
            .padding(16.scaled)
        }
        .padding(-16.scaled)
        .scrollClipDisabled()
        #if os(tvOS)
        .focusSection()
        #endif
    }

    private var orderMenu: some View {
        Menu {
            Picker("Order", selection: $order) {
                ForEach(BookOrder.allCases) { Text($0.name).tag($0) }
            }
        } label: {
            Label(order.name, systemImage: "arrow.up.arrow.down")
        }
        .menuStyle(.button)
        .buttonStyle(RibbonButtonStyle())
        .accessibilityLabel("Order: \(order.name)")
    }
}

/// Which books Books shows, by where you are in them, as the desktop's filter has them.
enum Standing: String, CaseIterable, Identifiable {
    case all, underway, new, finished

    var id: String { rawValue }

    var name: String {
        switch self {
        case .all: return "All"
        case .underway: return "In progress"
        case .new: return "Not started"
        case .finished: return "Finished"
        }
    }

    /// "in progress", for "None in progress."
    var said: String {
        switch self {
        case .all: return "here"
        case .underway: return "in progress"
        case .new: return "not started"
        case .finished: return "finished"
        }
    }

    @MainActor
    func holds(_ book: ServerBook, _ library: Library?) -> Bool {
        let p = library?.progress(of: book)
        switch self {
        case .all: return true
        case .underway: return p.map { $0.started && !$0.finished } ?? false
        case .new: return !(p?.started ?? false) && !(p?.finished ?? false)
        case .finished: return p?.finished ?? false
        }
    }
}

/// A chip: the one chosen in inverted ink, the others raised with a hairline, as the desktop's filters show.
struct ChipStyle: ButtonStyle {
    let chosen: Bool

    func makeBody(configuration: Configuration) -> some View {
        Lift(configuration: configuration, chosen: chosen)
    }

    private struct Lift: View {
        let configuration: Configuration
        let chosen: Bool
        @Environment(\.isFocused) private var focused

        var body: some View {
            let lit = chosen || focused
            configuration.label
                .font(.ui(22, weight: 500))
                .foregroundStyle(lit ? Color.canvas : Color.ink)
                .padding(.horizontal, 22.scaled)
                .padding(.vertical, 11.scaled)
                .background(Capsule().fill(lit ? Color.ink : Color.raised))
                .overlay(Capsule().stroke(lit ? Color.clear : Color.line))
                .scaleEffect(configuration.isPressed ? Pressed.button(settlingTo: 1.04) : focused ? 1.08 : 1)
                .lifts(focused: focused, pressed: configuration.isPressed)
        }
    }
}
