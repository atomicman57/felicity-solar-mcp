#if os(macOS)
import SwiftUI
import AppKit

struct SolarMenuCard: View {
    let snapshot: SolarSnapshot
    let failed: Bool
    @State private var showMore = false
    private var unavailable: Bool { failed || snapshot.stale }
    var body: some View {
        Group {
            if showMore {
                ScrollView { contents }.frame(height: min(640, (NSScreen.main?.visibleFrame.height ?? 950) - 160))
            } else { contents }
        }.frame(width: 360).fixedSize(horizontal: false, vertical: true).background(SolarTheme.paper).foregroundStyle(SolarTheme.ink).preferredColorScheme(.dark)
    }
    private var contents: some View {
        VStack(alignment: .leading, spacing: 16) {
            SolarBrand(snapshot: snapshot, failed: failed)
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Home energy").font(.system(size: 18, weight: .semibold))
                    Text(snapshot.plant).font(.system(size: 9)).foregroundStyle(SolarTheme.muted).lineLimit(1)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text(SolarTheme.number(snapshot.battery, digits: 0) + "%").font(.system(size: 34, weight: .semibold, design: .rounded)).monospacedDigit()
                    Text(unavailable ? "Last reported battery" : "Battery reserve").font(.system(size: 8)).foregroundStyle(SolarTheme.muted)
                }
            }
            if unavailable { SolarOfflineSummary(snapshot: snapshot, failed: failed) }
            else {
                HStack(spacing: 9) {
                    metric("HOME LOAD", value: snapshot.currentLoadLabel ?? "—")
                    metric("BACKUP TO 1%", value: snapshot.batteryRuntimeLabel.replacingOccurrences(of: "About ", with: ""))
                }
                if snapshot.gridOn == false {
                    HStack {
                        VStack(alignment: .leading, spacing: 5) {
                            caption("LAST GRID POWER")
                            Text(snapshot.gridOutageElapsedLabel ?? "Time unknown")
                                .font(.system(size: 24, weight: .bold, design: .rounded)).monospacedDigit()
                        }
                        Spacer()
                        Image(systemName: "bolt.slash").font(.system(size: 20)).foregroundStyle(SolarTheme.muted)
                    }.padding(12).background(SolarTheme.line.opacity(0.35), in: RoundedRectangle(cornerRadius: 9))
                }
                if snapshot.hasSolarProduction {
                    detail("Solar now", value: snapshot.currentPvLabel ?? "—")
                }
            }
            if showMore {
                VStack(alignment: .leading, spacing: 12) {
                    caption("BATTERY RESERVES")
                    ForEach(snapshot.batteryCharge?.banks ?? []) { bank in
                        detail(bank.name, value: SolarTheme.number(bank.soc, digits: 0) + "%")
                    }
                    caption("INVERTER LOADS")
                    ForEach(snapshot.inverterLoads ?? []) { load in
                        detail(load.name, value: unavailable ? "Unavailable" : load.loadLabel)
                    }
                    if !unavailable {
                        caption("ENERGY TODAY")
                        SolarSourceRow(snapshot: snapshot, failed: failed, energy: true)
                        detail("Grid hours today", value: SolarTheme.number(snapshot.gridHours) + " h")
                    }
                    Text(snapshot.gridTimingLabel).font(.system(size: 10)).foregroundStyle(SolarTheme.muted)
                    Divider().overlay(SolarTheme.line)
                    SolarHistory(snapshot: snapshot)
                }
            }
            // Charging belongs after the everyday overview and optional history.
            if !unavailable && snapshot.isActivelyCharging {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Label("Charging", systemImage: "bolt.batteryblock.fill").font(.system(size: 12, weight: .semibold)).foregroundStyle(SolarTheme.accent)
                        Spacer()
                        Text(SolarTheme.number(snapshot.chargingKw) + " kW · " + SolarTheme.number(snapshot.chargingAmps) + " A").font(.system(size: 12, weight: .semibold)).monospacedDigit()
                    }
                    ForEach(snapshot.activeChargingBanks) { bank in SolarBankRow(bank: bank, failed: false) }
                    if snapshot.batteryCharge?.status == "charging", let label = snapshot.chargingLabel {
                        detail("To 100%", value: label)
                    }
                    if showMore {
                        Text("Time to full uses the slowest battery’s current rate. Solar and home load can change it.").font(.system(size: 9)).foregroundStyle(SolarTheme.muted)
                    }
                }.padding(12).background(SolarTheme.sage, in: RoundedRectangle(cornerRadius: 11))
            }
            HStack {
                Button { showMore.toggle() } label: {
                    Label(showMore ? "Show less" : "Show more", systemImage: showMore ? "chevron.up" : "chevron.down")
                        .font(.system(size: 10, weight: .medium))
                }.buttonStyle(.plain).foregroundStyle(SolarTheme.accent)
                Spacer()
                Text(snapshot.observedDate.map { SolarDate.clock($0, includeDate: unavailable) + " WAT" } ?? "No reading")
                    .font(.system(size: 8)).foregroundStyle(SolarTheme.muted)
            }
        }.padding(18).fixedSize(horizontal: false, vertical: true)
    }
    private func caption(_ label: String) -> some View {
        Text(label).font(.system(size: 8, weight: .bold)).tracking(0.8).foregroundStyle(SolarTheme.muted)
    }
    private func detail(_ label: String, value: String) -> some View {
        HStack { Text(label).foregroundStyle(SolarTheme.muted); Spacer(); Text(value).fontWeight(.semibold).multilineTextAlignment(.trailing) }.font(.system(size: 10))
    }
    private func metric(_ label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            caption(label)
            Text(value).font(.system(size: 17, weight: .semibold, design: .rounded)).lineLimit(1).minimumScaleFactor(0.7)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(12).background(SolarTheme.line.opacity(0.35), in: RoundedRectangle(cornerRadius: 9))
    }
}
struct SolarPopoverView: View {
    let snapshot: SolarSnapshot
    let failed: Bool
    let refresh: () -> Void
    let openApp: () -> Void
    let connection: () -> Void
    let quit: () -> Void
    var onSizeChange: (CGSize) -> Void = { _ in }
    var body: some View {
        VStack(spacing: 0) {
            SolarMenuCard(snapshot: snapshot, failed: failed)
            HStack(spacing: 8) {
                Link(destination: URL(string: SolarConnection.server)!) {
                    Text("Dashboard ↗").frame(maxWidth: .infinity).padding(.vertical, 9).foregroundStyle(SolarTheme.buttonInk).background(SolarTheme.accent, in: RoundedRectangle(cornerRadius: 8))
                }
                Link(destination: URL(string: SolarConnection.server + "/#settings")!) {
                    Text("Inverter settings").frame(maxWidth: .infinity).padding(.vertical, 9).foregroundStyle(SolarTheme.ink).background(SolarTheme.sage, in: RoundedRectangle(cornerRadius: 8))
                }
                Menu {
                    Button("Refresh readings", action: refresh)
                    Button("Open app", action: openApp)
                    Button("Connection settings…", action: connection)
                    Divider()
                    Button("Quit Felicity Solar", action: quit)
                } label: { Image(systemName: "ellipsis.circle").font(.system(size: 17)).foregroundStyle(SolarTheme.muted) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel("More actions")
            }.font(.system(size: 11, weight: .medium)).padding(.horizontal, 18).padding(.bottom, 16)
        }.frame(width: 360).fixedSize(horizontal: false, vertical: true).background(SolarTheme.paper).buttonStyle(.plain).preferredColorScheme(.dark)
        .background(GeometryReader { geometry in
            Color.clear.onAppear { onSizeChange(geometry.size) }
                .onChange(of: geometry.size) { _, size in onSizeChange(size) }
        })
    }
}
#endif
