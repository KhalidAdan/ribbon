import SwiftUI

/// Series (docs/NAVIGATION.md): every series, as a grid of covers stacked by how many books each holds, with what's
/// finished and what's next, as the desktop's (packages/desktop/src/ui/SeriesListPane.tsx). In the order you listen,
/// or by name. Choosing one opens its next book's page, which lists the series.
struct SeriesListView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("series.byName") private var byName = false

    var body: some View {
        let listened = model.library?.series ?? []
        let series = byName ? listened.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending } : listened
        ScrollView {
            VStack(alignment: .leading, spacing: 36.scaled) {
                SectionHeader(title: series.count == 1 ? "1 series" : "\(series.count) series", description: byName ? "By name." : "In the order you listen.") {
                    if series.count > 1 {
                        Button { byName.toggle() } label: {
                            Label(byName ? "By name" : "As you listen", systemImage: "arrow.up.arrow.down").lineLimit(1).fixedSize()
                        }
                        .buttonStyle(RibbonButtonStyle())
                        .accessibilityLabel("Order: \(byName ? "by name" : "as you listen")")
                    }
                }
                if series.isEmpty {
                    Text("No series yet. Books numbered in their folders, or tagged with a series, gather here.").font(.ui(24)).foregroundStyle(Color.ink2)
                }
                CoverGrid(wide: true) {
                    ForEach(series) { s in SeriesCover(series: s, inRow: false) }
                }
            }
            .screenEdges(horizontal: 96, vertical: 56)
        }
        .background(Color.canvas.ignoresSafeArea())
        // How far through each book, again each time the place shows.
        .task { await model.loadLibrary() }
    }
}
