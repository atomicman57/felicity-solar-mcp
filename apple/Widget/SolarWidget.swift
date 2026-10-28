import SwiftUI
import WidgetKit
import AppIntents

struct SolarEntry: TimelineEntry { let date: Date; let snapshot: SolarSnapshot; let failed: Bool; var page: String = "overview" }
struct SolarProvider: TimelineProvider {
    func placeholder(in context: Context) -> SolarEntry { SolarEntry(date: Date(), snapshot: .empty, failed: false) }
    func getSnapshot(in context: Context, completion: @escaping (SolarEntry) -> Void) {
        completion(SolarEntry(date: Date(), snapshot: SolarConnection.cached, failed: false, page: SolarConnection.defaults.string(forKey: "widgetPage") ?? "overview"))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<SolarEntry>) -> Void) {
        Task {
            let snapshot: SolarSnapshot; var failed = false
            do { snapshot = try await SolarConnection.fetch() } catch { snapshot = SolarConnection.cached; failed = true }
            let entry = SolarEntry(date: Date(), snapshot: snapshot, failed: failed, page: SolarConnection.defaults.string(forKey: "widgetPage") ?? "overview")
            completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(15 * 60))))
        }
    }
}
struct SelectSolarPage: AppIntent {
    static var title: LocalizedStringResource = "Show energy widget section"
    static var openAppWhenRun: Bool = false
    @Parameter(title: "Section") var page: String
    init() { self.page = "overview" }
    init(page: String) { self.page = page }
    func perform() async throws -> some IntentResult {
        if ["overview", "charging", "history"].contains(page) {
            SolarConnection.defaults.set(page, forKey: "widgetPage")
            WidgetCenter.shared.reloadTimelines(ofKind: "FelicitySolarWidget")
        }
        return .result()
    }
}
struct SolarWidgetView: View {
    let entry: SolarEntry
    @Environment(\.widgetFamily) var family
    private var s: SolarSnapshot { entry.snapshot }
    private var invalid: Bool { entry.failed || s.stale }
    var body: some View {
        VStack(alignment: .leading, spacing: family == .systemLarge ? 8 : 4) {
            SolarBrand(snapshot: s, failed: entry.failed)
            if family == .systemLarge { large } else if invalid { offlineCompact } else { compact }
        }
        .foregroundStyle(SolarTheme.ink)
        .preferredColorScheme(.dark)
        .containerBackground(SolarTheme.paper, for: .widget)
        .widgetURL(URL(string: SolarConnection.server + "/#overview"))
    }
    private var offlineCompact: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(SolarTheme.number(s.battery, digits: 0) + "%").font(.system(size: 29, weight: .semibold, design: .rounded))
            Text("Last reported battery").font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
            Label("Waiting for inverter data", systemImage: "wifi.slash").font(.system(size: 10, weight: .medium))
            if family != .systemSmall { Text("Readings resume automatically when the connection returns.").font(.system(size: 9)).foregroundStyle(SolarTheme.muted) }
            Text(s.lastReadingLabel).font(.system(size: 8)).foregroundStyle(SolarTheme.muted)
        }
    }
    private var compact: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(SolarTheme.number(s.battery, digits: 0) + "%").font(.system(size: family == .systemSmall ? 27 : 31, weight: .semibold, design: .rounded)).monospacedDigit()
                Spacer()

            }
            row("Load now", invalid ? "—" : s.currentLoadLabel ?? "—", size: 10)
            row("Backup to 1%", invalid ? "Unavailable" : s.batteryRuntimeLabel.replacingOccurrences(of: "About ", with: ""), size: 9)
            if s.hasSolarProduction { row("Solar now", s.currentPvLabel ?? "—", size: 9) }
            if let elapsed = s.gridOutageElapsedLabel {
                Text("Last grid · " + elapsed).font(.system(size: family == .systemSmall ? 12 : 15, weight: .bold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.75)
            }
            if s.isActivelyCharging {
                row("Charging", SolarTheme.number(s.chargingKw) + " kW · " + SolarTheme.number(s.chargingAmps) + " A", size: 9)
            }
            measured
        }
    }
    private var large: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(SolarTheme.number(s.battery, digits: 0) + "%").font(.system(size: 32, weight: .semibold, design: .rounded))
                    Text(invalid ? "Last reported reserve" : "Battery reserve").font(.system(size: 8)).foregroundStyle(SolarTheme.muted)
                }
                Spacer()
                if invalid {
                    Text("No live data").font(.system(size: 11, weight: .medium)).foregroundStyle(SolarTheme.muted)
                }
            }
            HStack(spacing: 3) {
                ForEach(["overview", "charging", "history"], id: \.self) { page in
                    Button(intent: SelectSolarPage(page: page)) {
                        Text(page == "overview" ? "Overview" : page == "charging" ? (s.isActivelyCharging ? "Charging & energy" : "Energy today") : "Grid history")
                            .font(.system(size: 8, weight: .medium)).frame(maxWidth: .infinity).padding(.vertical, 6)
                            .foregroundStyle(entry.page == page ? SolarTheme.ink : SolarTheme.muted)
                            .background(entry.page == page ? SolarTheme.paper : Color.clear, in: RoundedRectangle(cornerRadius: 5))
                    }.buttonStyle(.plain)
                }
            }.padding(3).background(SolarTheme.line.opacity(0.6), in: RoundedRectangle(cornerRadius: 7))
            if entry.page == "history" {
                SolarHistory(snapshot: s)
            } else if invalid {
                SolarOfflineSummary(snapshot: s, failed: entry.failed)
                if let load = s.loadWatts { row("Last recorded load", SolarTheme.number(load / 1000) + " kW") }
                Text(s.gridTimingLabel).font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
            } else if entry.page == "charging" {
                SolarSourceRow(snapshot: s, failed: entry.failed).padding(8).background(SolarTheme.sage, in: RoundedRectangle(cornerRadius: 9))
                Text("RECORDED ENERGY TODAY").font(.system(size: 8, weight: .bold)).foregroundStyle(SolarTheme.muted)
                SolarSourceRow(snapshot: s, failed: entry.failed, energy: true)
                if s.isActivelyCharging {
                    ForEach(s.activeChargingBanks) { bank in SolarBankRow(bank: bank, failed: entry.failed) }
                    row("Charging", SolarTheme.number(s.chargingKw) + " kW · " + SolarTheme.number(s.chargingAmps) + " A")
                    if s.batteryCharge?.status == "charging" { row("To 100%", s.chargingStatusLabel) }
                }
            } else {
                HStack(spacing: 8) {
                    metric("HOUSEHOLD LOAD", invalid ? "—" : s.currentLoadLabel ?? "—")
                    metric("BACKUP TO 1%", invalid ? "Unavailable" : s.batteryRuntimeLabel.replacingOccurrences(of: "About ", with: ""))
                }
                ForEach(s.inverterLoads ?? []) { load in row(load.name, entry.failed ? "—" : load.loadLabel) }
                if s.hasSolarProduction { row("Solar now", s.currentPvLabel ?? "—") }
                row("Solar today", SolarTheme.number(s.todayKwh) + " kWh")
                row("Grid hours today", SolarTheme.number(s.gridHours) + " h")
                if let elapsed = s.gridOutageElapsedLabel {
                    Text("LAST GRID POWER").font(.system(size: 8, weight: .bold)).foregroundStyle(SolarTheme.muted)
                    Text(elapsed).font(.system(size: 23, weight: .bold, design: .rounded))
                } else {
                    Text(s.gridTimingLabel).font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
                }
            }
            if !invalid && entry.page == "overview" && s.isActivelyCharging {
                row("Charging", SolarTheme.number(s.chargingKw) + " kW · " + SolarTheme.number(s.chargingAmps) + " A")
            }
            Spacer(minLength: 0)
            measured
        }
    }
    private var measured: some View {
        Text(s.observedDate.map { "Measured " + SolarDate.clock($0, includeDate: s.stale) + " WAT" } ?? "Measurement time unavailable")
            .font(.system(size: 7)).foregroundStyle(SolarTheme.muted).lineLimit(1).minimumScaleFactor(0.7)
    }
    private func row(_ label: String, _ value: String, size: CGFloat = 10) -> some View {
        HStack { Text(label).foregroundStyle(SolarTheme.muted); Spacer(minLength: 3); Text(value).fontWeight(.semibold) }
            .font(.system(size: size)).lineLimit(1).minimumScaleFactor(0.65)
    }
    private func metric(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(.system(size: 7, weight: .medium)).foregroundStyle(SolarTheme.muted)
            Text(value).font(.system(size: 15, weight: .semibold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.65)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(9).background(SolarTheme.sage.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
    }
}
@main
struct FelicitySolarWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "FelicitySolarWidget", provider: SolarProvider()) { SolarWidgetView(entry: $0) }
            .configurationDisplayName("Felicity Solar")
            .description("Grid timing, battery backup, inverter loads, charging, solar and grid energy, and historical power patterns.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
