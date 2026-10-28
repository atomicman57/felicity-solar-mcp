import SwiftUI

enum SolarTheme {
    static let ink = Color(red: 0.91, green: 0.94, blue: 0.97)
    static let muted = Color(red: 0.62, green: 0.68, blue: 0.75)
    static let paper = Color(red: 0.075, green: 0.09, blue: 0.115)
    static let sage = Color(red: 0.115, green: 0.17, blue: 0.185)
    static let line = Color(red: 0.16, green: 0.20, blue: 0.25)
    static let accent = Color(red: 0.43, green: 0.84, blue: 0.70)
    static let buttonInk = Color(red: 0.045, green: 0.10, blue: 0.09)
    static func number(_ value: Double?, digits: Int = 1) -> String {
        guard let value, value.isFinite else { return "—" }
        return String(format: "%.*f", digits, value)
    }
    static func duration(_ hours: Double?) -> String {
        guard let hours, hours.isFinite, hours >= 0 else { return "Unavailable" }
        let minutes = Int(hours * 60)
        return minutes < 1 ? "Less than 1 min" : "\(minutes / 60)h \(minutes % 60)m"
    }
}
struct SolarBrand: View {
    let snapshot: SolarSnapshot
    let failed: Bool
    var body: some View {
        HStack {
            Label("FELICITY", systemImage: "sun.max.fill").font(.system(size: 9, weight: .bold)).tracking(1).lineLimit(1).minimumScaleFactor(0.65)
            Spacer()
            Circle().fill(failed || snapshot.stale ? Color.orange : snapshot.gridOn == true ? Color.green : Color.red).frame(width: 5, height: 5)
            Text(failed ? "Offline" : snapshot.gridLabel).font(.system(size: 9))
        }.foregroundStyle(SolarTheme.muted)
    }
}
struct SolarSourceRow: View {
    let snapshot: SolarSnapshot
    let failed: Bool
    var energy = false
    private var values: [Double?] {
        let s = snapshot.supply
        return energy ? [s?.solarKwh ?? snapshot.todayKwh, s?.gridKwh, s?.totalKwh] :
            !failed && s?.fresh == true ? [s?.solarKw, s?.gridKw, s?.totalKw] : [nil,nil,nil]
    }
    private var visibleSources: [Int] {
        energy ? [0, 1, 2] : (0..<3).filter { !failed && snapshot.supply?.fresh == true && (values[$0] ?? 0) > 0 }
    }
    var body: some View {
        HStack(spacing: 8) {
            ForEach(visibleSources, id: \.self) { i in
                VStack(alignment: .leading, spacing: 5) {
                    Label(["Solar", "Grid", "Total"][i], systemImage: ["sun.max", "bolt", "sum"][i]).font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
                    (Text(SolarTheme.number(failed ? nil : values[i])).font(.system(size: energy ? 14 : 20, weight: .semibold, design: .rounded)) + Text(energy ? " kWh" : " kW").font(.system(size: 9)))
                        .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                }.frame(maxWidth: .infinity, alignment: .leading)
                if i != visibleSources.last { Rectangle().fill(SolarTheme.line).frame(width: 1, height: 33) }
            }
        }.foregroundStyle(SolarTheme.ink)
    }
}
struct SolarBankRow: View {
    let bank: SolarBatteryBank
    let failed: Bool
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "battery.100percent").foregroundStyle(SolarTheme.muted).frame(width: 22)
            VStack(alignment: .leading, spacing: 5) {
                Text(bank.name).font(.system(size: 11, weight: .semibold)).lineLimit(1)
                Text("\(SolarTheme.number(bank.soc, digits: 0))% · \(bank.measuredLabel)").font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
                GeometryReader { g in
                    Capsule().fill(SolarTheme.line).overlay(alignment: .leading) { Capsule().fill(SolarTheme.accent).frame(width: g.size.width * min(1, max(0, (bank.soc ?? 0) / 100))) }
                }.frame(height: 3)
            }
            Spacer(minLength: 3)
            VStack(alignment: .trailing, spacing: 5) {
                Text(SolarTheme.number(!failed && bank.fresh ? bank.chargingAmps : nil) + " A").font(.system(size: 12, weight: .semibold))
                Text(SolarTheme.number(failed ? nil : bank.currentKw) + " kW").font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
            }.monospacedDigit()
        }.foregroundStyle(SolarTheme.ink)
    }
}
struct SolarHistory: View {
    let snapshot: SolarSnapshot
    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text("NEXT LIKELY GRID WINDOW").font(.system(size: 8, weight: .bold)).foregroundStyle(SolarTheme.muted)
            if let date = snapshot.nextWindow.flatMap(SolarDate.parse) {
                Text(SolarDate.clock(date, includeDate: true)).font(.system(size: 12, weight: .semibold))
                Text(SolarTheme.number(snapshot.probability.map { $0 * 100 }, digits: 0) + "% historical availability").font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
            } else { Text("Still learning from your history").font(.system(size: 10)) }
            Text("POWER HOURS · LAST 7 DAYS").font(.system(size: 8, weight: .bold)).foregroundStyle(SolarTheme.muted).padding(.top, 3)
            ForEach(snapshot.recentDays, id: \.date) { day in
                HStack(spacing: 8) {
                    Text(SolarDate.day(day.date)).frame(width: 39, alignment: .leading)
                    GeometryReader { g in
                        Capsule().fill(SolarTheme.line).overlay(alignment: .leading) { Capsule().fill(SolarTheme.accent).frame(width: g.size.width * min(1, max(0, (day.hours ?? 0) / 24))) }
                    }.frame(height: 4)
                    Text(SolarTheme.number(day.hours) + "h").frame(width: 35, alignment: .trailing)
                }.font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
            }
            Text("A historical probability, not a guaranteed schedule.").font(.system(size: 8)).foregroundStyle(SolarTheme.muted)
        }
    }
}

struct SolarOfflineSummary: View {
    let snapshot: SolarSnapshot
    let failed: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(failed ? "Dashboard unavailable" : "Waiting for inverter data", systemImage: "wifi.slash")
                .font(.system(size: 13, weight: .semibold))
            Text("Last reading · " + snapshot.lastReadingLabel).font(.system(size: 10, weight: .medium))
            Text("Live readings will return automatically when the connection is restored.")
                .font(.system(size: 11)).fixedSize(horizontal: false, vertical: true).foregroundStyle(SolarTheme.muted)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
            .background(Color(red: 0.20, green: 0.17, blue: 0.10), in: RoundedRectangle(cornerRadius: 11))
    }
}
