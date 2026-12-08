import SwiftUI

/// The TV's settings, as the desktop keeps its own in Settings: whether this
/// TV keeps listening sessions, the daily goal and Still here?, what is behind a comic's page, and who's
/// reading on which server, with the way back to Who's reading. Reached from
/// the person's name at the top of the library; Menu goes back.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(ComicGround.key) private var ground = ComicGround.ribbon

    var body: some View {
        let name = model.server?.account.name ?? ""
        ZStack {
            Color.canvas.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 56.scaled) {
                    VStack(alignment: .leading, spacing: 10.scaled) {
                        Text("Settings").font(.book(56, weight: 500)).foregroundStyle(Color.ink)
                        Text("On this \(ThisDevice.kind), for \(name).").font(.ui(26)).foregroundStyle(Color.ink2)
                    }
                    VStack(alignment: .leading, spacing: 40.scaled) {
                        Rows(label: "Listening") {
                            Button { model.keepSessions(!model.keepsSessions) } label: {
                                Row(
                                    title: "Keep listening sessions",
                                    description: model.keepsSessions
                                        ? "The end of a book says when you started and finished it, and how long it took."
                                        : "Off on this \(ThisDevice.kind): the end of a book won't count the time spent here."
                                ) {
                                    HStack(spacing: 10.scaled) {
                                        Text(model.keepsSessions ? "On" : "Off")
                                        Image(systemName: model.keepsSessions ? "checkmark.circle.fill" : "circle")
                                            .foregroundStyle(model.keepsSessions ? Color.place : Color.ink3)
                                    }
                                }
                            }
                            .buttonStyle(LiftStyle.row())
                            if let goal = model.goal {
                                Button { Task { await goal.choose(goal.next) } } label: {
                                    Row(
                                        title: "Daily goal",
                                        description: "Minutes a day with your books, listening or reading, the same on every device. Met, a note says so for a moment, with how many days in a row."
                                    ) {
                                        Text(goal.minutes == 0 ? "Off" : "\(goal.minutes) min").monospacedDigit()
                                    }
                                }
                                .buttonStyle(LiftStyle.row())
                            }
                            Button { Task { await model.chooseStillHere(model.nextStillHere) } } label: {
                                Row(title: "Still here?", description: Self.stillHere) {
                                    Text(Self.minutes(model.stillHereMinutes)).monospacedDigit()
                                }
                            }
                            .buttonStyle(LiftStyle.row())
                        }
                        Rows(label: "Comics") {
                            Button { ground = ground.next } label: {
                                Row(
                                    title: "Behind the page",
                                    description: "What a comic's page sits on, on this \(ThisDevice.kind): Ribbon's own ground, or black, grey or white."
                                ) {
                                    HStack(spacing: 10.scaled) {
                                        Text(ground.name)
                                        // Its colour, beside its name.
                                        RoundedRectangle(cornerRadius: 4.scaled).fill(ground.color)
                                            .overlay(RoundedRectangle(cornerRadius: 4.scaled).stroke(Color.lineStrong))
                                            .frame(width: 26.scaled, height: 26.scaled)
                                    }
                                }
                            }
                            .buttonStyle(LiftStyle.row())
                            .accessibilityValue(ground.name)
                        }
                        Rows(label: "Reader") {
                            Row(title: name, description: "Signed in to \(model.host).")
                            Button { model.switchReader() } label: {
                                Row(title: "Switch reader", description: "Back to Who's reading. Your place in every book is kept.") {
                                    Image(systemName: "person.2")
                                }
                            }
                            .buttonStyle(LiftStyle.row())
                        }
                    }
                    .frame(maxWidth: 1100.scaled, alignment: .leading)
                }
                .screenEdges(horizontal: 96, vertical: 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    #if os(tvOS)
    private static let stillHere = "With nothing pressed this long while a book plays, the TV asks if you're still listening, and stops at the end of the sentence when nobody answers. The same on every device."
    #else
    private static let stillHere = "With the screen locked this long while a book plays, it pauses, and asks Still here? when you're back. In front of you with nothing touched, it asks first. The same on every device."
    #endif

    /// Still here?'s minutes, as the row shows them.
    private static func minutes(_ minutes: Int) -> String {
        switch minutes {
        case 0: "Never"
        case 90: "1½ hr"
        case let m where m % 60 == 0: "\(m / 60) hr"
        default: "\(minutes) min"
        }
    }
}
