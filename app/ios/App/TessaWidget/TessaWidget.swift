import WidgetKit
import SwiftUI
import Security

/// TES ONSITE home-screen widget (iOS, WIDGETS_PLAN Drop 2).
///
/// Renders the same snapshot JSON the Android widget renders: the web
/// pages build {role, title, line1, line2, line3} and the TessaWidget
/// plugin stores it for us. The plan called for an App Group defaults
/// suite, but Apple's App Store Connect API cannot attach a specific
/// App Group to an App ID (group assignment is Developer-Portal-only),
/// so the snapshot travels through a shared keychain access group
/// instead — both provisioning profiles already carry the team's
/// keychain wildcard, so CI signing covers it with no portal step.
/// Constants must match TessaWidgetPlugin.swift.
private let kService = "com.traveleventstaffing.tessa.widget"
private let kAccount = "snapshot"
private let kAccessGroup = "JXS987CYG7.com.traveleventstaffing.tessa.shared"

private struct Snapshot: Decodable {
    var title: String?
    var line1: String?
    var line2: String?
    var line3: String?
}

struct TessaEntry: TimelineEntry {
    let date: Date
    var heading: String = "TES ONSITE"
    var line1: String = "Open the app to load your snapshot"
    var line2: String = ""
    var line3: String = ""
}

private func readSnapshotJSON() -> String? {
    let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: kService,
        kSecAttrAccount as String: kAccount,
        kSecAttrAccessGroup as String: kAccessGroup,
        kSecReturnData as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data else { return nil }
    return String(data: data, encoding: .utf8)
}

private func loadEntry() -> TessaEntry {
    var entry = TessaEntry(date: Date())
    guard let raw = readSnapshotJSON(),
          let data = raw.data(using: .utf8),
          let snap = try? JSONDecoder().decode(Snapshot.self, from: data) else {
        return entry
    }
    if let t = snap.title, !t.isEmpty { entry.heading = "TES ONSITE — " + t }
    if let l = snap.line1, !l.isEmpty { entry.line1 = l }
    entry.line2 = snap.line2 ?? ""
    entry.line3 = snap.line3 ?? ""
    return entry
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> TessaEntry { loadEntry() }

    func getSnapshot(in context: Context, completion: @escaping (TessaEntry) -> Void) {
        completion(loadEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TessaEntry>) -> Void) {
        // Mirror Android: re-read the snapshot at least every 30 min;
        // the plugin also reloads timelines on every fresh write.
        let next = Calendar.current.date(byAdding: .minute, value: 30, to: Date()) ?? Date()
        completion(Timeline(entries: [loadEntry()], policy: .after(next)))
    }
}

private let gold = Color(red: 0.91, green: 0.79, blue: 0.42)       // #E8C96A
private let goldBorder = Color(red: 0.79, green: 0.64, blue: 0.15) // #C9A227
private let bodyGray = Color(red: 0.93, green: 0.93, blue: 0.93)   // #EDEDED
private let dimGray = Color(red: 0.72, green: 0.72, blue: 0.72)    // #B8B8B8

private extension View {
    /// The widget's black must fill the ENTIRE widget bounds. On
    /// iOS 17+ the system paints its own default background (white in
    /// light mode) behind the content unless the widget supplies a
    /// container background — that default, showing around the card
    /// because of the system's default content margins, was the thick
    /// white frame in Bismark's Dec 5 screenshot. Earlier iOS takes a
    /// plain full-bleed background (no system margins there).
    @ViewBuilder
    func tessaWidgetBackground() -> some View {
        if #available(iOS 17.0, *) {
            containerBackground(Color(red: 0.07, green: 0.07, blue: 0.07), for: .widget)
        } else {
            background(Color(red: 0.07, green: 0.07, blue: 0.07))
        }
    }
}

struct TessaWidgetView: View {
    var entry: TessaEntry

    var body: some View {
        ZStack {
            Color(red: 0.07, green: 0.07, blue: 0.07) // #111111, as Android
            VStack(alignment: .leading, spacing: 0) {
                Text(entry.heading)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(gold)
                    .kerning(0.9)
                    .lineLimit(1)
                Text(entry.line1)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundColor(.white)
                    .lineLimit(2)
                    .padding(.top, 6)
                if !entry.line2.isEmpty {
                    Text(entry.line2)
                        .font(.system(size: 13))
                        .foregroundColor(bodyGray)
                        .lineLimit(1)
                        .padding(.top, 2)
                }
                if !entry.line3.isEmpty {
                    Text(entry.line3)
                        .font(.system(size: 12))
                        .foregroundColor(dimGray)
                        .lineLimit(2)
                        .padding(.top, 4)
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(12)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .tessaWidgetBackground()
        .overlay(
            // The card now runs edge to edge, so the gold line is
            // inset a hair (1.5pt, radius opened to match) to keep it
            // clear of the system's rounded-corner clipping.
            RoundedRectangle(cornerRadius: 20)
                .stroke(goldBorder, lineWidth: 1)
                .padding(1.5)
        )
    }
}

struct TessaWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "TessaWidget", provider: Provider()) { entry in
            TessaWidgetView(entry: entry)
        }
        .configurationDisplayName("TES ONSITE")
        .description("Who's working and what we owe — or your next shift and what's owed to you.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@available(iOS 17.0, *)
struct TessaWidgetEdgeToEdge: Widget {
    // iOS 17+ insets widget content with default margins, which left
    // the black card floating in the system's white frame — this twin
    // disables them so the card fills the widget edge to edge. Same
    // kind, provider and view; the bundle picks it on iOS 17+.
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "TessaWidget", provider: Provider()) { entry in
            TessaWidgetView(entry: entry)
        }
        .configurationDisplayName("TES ONSITE")
        .description("Who's working and what we owe — or your next shift and what's owed to you.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

@main
struct TessaWidgetBundle: WidgetBundle {
    var body: some Widget {
        if #available(iOS 17.0, *) {
            TessaWidgetEdgeToEdge()
        } else {
            TessaWidget()
        }
    }
}
