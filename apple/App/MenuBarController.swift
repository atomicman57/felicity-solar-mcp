#if os(macOS)
import AppKit
import SwiftUI
import WidgetKit

private final class SolarStatusPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class MenuBarController: NSObject, NSApplicationDelegate {
    private var item: NSStatusItem!
    private var popover: SolarStatusPanel?
    private var popoverHost: NSHostingController<SolarPopoverView>?
    private var panelCard: NSHostingView<SolarMenuCard>?
    private var refreshTimer: Timer?
    private var snapshot = SolarConnection.cached
    private var failed = false
    private var fetching = false
    private var outsideClickMonitor: Any?
    private var localClickMonitor: Any?
    private var window: NSWindow?
    private var backend: Process?
    private var connectionWindow: NSWindow?
    private let cloudServer = NSTextField(string: "")
    private let cloudPlant = NSTextField(string: "")
    private let connectionMessage = NSTextField(wrappingLabelWithString: "")

    func applicationDidFinishLaunching(_ notification: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.autosaveName = "FelicitySolarGrid"
        item.button?.target = self
        item.button?.action = #selector(togglePopover)
        item.button?.sendAction(on: [.leftMouseUp])
        createWindow()
        render()
        Task { await refresh(); WidgetCenter.shared.reloadAllTimelines() }
        refreshTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window?.deminiaturize(nil); window?.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true); return true
    }
    func applicationWillTerminate(_ notification: Notification) {
        refreshTimer?.invalidate()
        if let outsideClickMonitor { NSEvent.removeMonitor(outsideClickMonitor) }
        if let localClickMonitor { NSEvent.removeMonitor(localClickMonitor) }
    }
    private func render() {
        let unknown = failed || snapshot.stale || snapshot.gridOn == nil
        let on = !unknown && snapshot.gridOn == true
        let color: NSColor = unknown ? .secondaryLabelColor : on ? .systemGreen : .systemRed
        let label = unknown ? "Grid ?" : on ? "Grid ON" : "Grid OFF"
        if let button = item?.button {
            button.title = " " + (snapshot.battery.map { String(format: "%.0f%%", $0) } ?? "—%")
            if !failed, snapshot.hasSolarProduction, let pv = snapshot.currentPvLabel { button.title += " · ☀ " + pv }
            if !failed, let load = snapshot.currentLoadLabel { button.title += " · ⌂ " + load }
            button.font = .monospacedDigitSystemFont(ofSize: 11, weight: .medium)
            let image = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { rect in
                color.setFill(); NSBezierPath(ovalIn: rect.insetBy(dx: 2, dy: 2)).fill(); return true
            }
            image.isTemplate = false; button.image = image
            button.imagePosition = .imageLeading
            button.toolTip = unknown ? "Grid status unavailable: readings are missing, stale or the dashboard is offline." : on ? "Grid electricity is available." : "Grid electricity is off."
            button.setAccessibilityLabel(label + ", battery " + button.title)
        }
        let card = SolarMenuCard(snapshot: snapshot, failed: failed)
        let contents = SolarPopoverView(snapshot: snapshot, failed: failed,
            refresh: { [weak self] in self?.refreshNow() },
            openApp: { [weak self] in self?.popover?.orderOut(nil); self?.openApp() },
            connection: { [weak self] in self?.popover?.orderOut(nil); self?.openConnection() },
            quit: { [weak self] in self?.quit() },
            onSizeChange: { [weak self] size in self?.resizeStatusPanel(size) })
        if let host = popoverHost {
            host.rootView = contents
        } else {
            let host = NSHostingController(rootView: contents)
            host.sizingOptions = [.preferredContentSize]
            let panel = SolarStatusPanel(contentRect: NSRect(x: 0, y: 0, width: 360, height: 360), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            panel.contentViewController = host
            panel.isFloatingPanel = true
            panel.hidesOnDeactivate = false
            panel.level = .popUpMenu
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            panel.isReleasedWhenClosed = false
            host.view.wantsLayer = true
            host.view.layer?.cornerRadius = 14
            host.view.layer?.masksToBounds = true
            self.popoverHost = host; self.popover = panel
            installDismissMonitors()
        }
        resizeStatusPanel(popoverHost?.view.fittingSize ?? NSSize(width: 360, height: 360))
        panelCard?.rootView = card
        window?.setContentSize(NSSize(width: 396, height: (panelCard?.fittingSize.height ?? 420) + 92))

    }
    private func createWindow() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 396, height: 510), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Felicity Solar"; window.isReleasedWhenClosed = false; window.center()
        let stack = NSStackView(); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 10; stack.translatesAutoresizingMaskIntoConstraints = false
        let panel = NSHostingView(rootView: SolarMenuCard(snapshot: snapshot, failed: failed)); panel.sizingOptions = [.intrinsicContentSize]; panelCard = panel
        stack.addArrangedSubview(panel)
        let buttons = NSStackView(); buttons.orientation = .horizontal; buttons.spacing = 10
        buttons.addArrangedSubview(NSButton(title: "Dashboard", target: self, action: #selector(openDashboard)))
        buttons.addArrangedSubview(NSButton(title: "Refresh", target: self, action: #selector(refreshNow)))
        buttons.addArrangedSubview(NSButton(title: "Menu bar", target: self, action: #selector(showMenu)))
        stack.addArrangedSubview(buttons)
        let note = NSTextField(wrappingLabelWithString: "Battery estimates adapt to your latest readings.")
        note.font = .systemFont(ofSize: 11); note.textColor = .secondaryLabelColor; stack.addArrangedSubview(note)
        window.contentView!.addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: window.contentView!.leadingAnchor, constant: 18), stack.trailingAnchor.constraint(equalTo: window.contentView!.trailingAnchor, constant: -18), stack.topAnchor.constraint(equalTo: window.contentView!.topAnchor, constant: 18)])
        self.window = window; window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
    private func refresh() async {
        guard !fetching else { return }; fetching = true
        do { snapshot = try await SolarConnection.fetch(); failed = false } catch { failed = true; startLocalBackendIfNeeded() }
        render(); fetching = false
    }
    @objc private func showMenu() { togglePopover() }
    @objc private func togglePopover() {
        guard let panel = popover else { return }
        if panel.isVisible { panel.orderOut(nil); return }
        resizeStatusPanel(popoverHost?.view.fittingSize ?? NSSize(width: 360, height: 360))
        // A nonactivating panel opens directly above the foreground app, without
        // waiting for application activation or transient-popover dismissal events.
        panel.orderFrontRegardless()
        panel.makeKey()
    }
    private func resizeStatusPanel(_ size: CGSize) {
        guard let panel = popover, let button = item?.button, let statusWindow = button.window else { return }
        let screen = statusWindow.screen ?? NSScreen.main
        guard let screen else { return }
        let anchor = statusWindow.convertToScreen(button.convert(button.bounds, to: nil))
        let bounds = screen.visibleFrame
        let width: CGFloat = 360
        let height = min(max(1, size.height), bounds.height - 16)
        let x = min(max(anchor.midX - width / 2, bounds.minX + 8), bounds.maxX - width - 8)
        let y = max(bounds.minY + 8, min(anchor.minY - height - 5, bounds.maxY - height))
        let frame = NSRect(x: x, y: y, width: width, height: height)
        if panel.frame != frame { panel.setFrame(frame, display: panel.isVisible) }
    }
    private func installDismissMonitors() {
        outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            MainActor.assumeIsolated { self?.popover?.orderOut(nil) }
        }
        localClickMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyDown]) { [weak self] event in
            MainActor.assumeIsolated {
                guard let self, let panel = self.popover, panel.isVisible else { return event }
                if event.type == .keyDown {
                    if event.keyCode == 53 { panel.orderOut(nil); return nil }
                } else if event.window !== panel && event.window !== self.item.button?.window {
                    panel.orderOut(nil)
                }
                return event
            }
        }
    }
    @objc private func refreshNow() { Task { await refresh() } }
    @objc private func openDashboard() { if let url = URL(string: SolarConnection.server) { NSWorkspace.shared.open(url) } }
    @objc private func openInverterSettings() { if let url = URL(string: SolarConnection.server + "/#settings") { NSWorkspace.shared.open(url) } }
    @objc private func openApp() { NSApp.activate(ignoringOtherApps: true); window?.makeKeyAndOrderFront(nil) }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func openConnection() {
        cloudServer.stringValue = SolarConnection.server; cloudPlant.stringValue = SolarConnection.plant
        if connectionWindow == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 280), styleMask: [.titled, .closable], backing: .buffered, defer: false)
            w.title = "Felicity Solar connection"; w.isReleasedWhenClosed = false; w.center()
            let stack = NSStackView(); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 10; stack.translatesAutoresizingMaskIntoConstraints = false
            let intro = NSTextField(wrappingLabelWithString: "Enter your cloud dashboard address, then sign in. Collection and history continue when your Mac is off.")
            cloudServer.placeholderString = "https://your-dashboard.workers.dev"; cloudServer.setAccessibilityLabel("Cloud dashboard address")
            cloudPlant.placeholderString = "Plant ID (optional)"; cloudPlant.setAccessibilityLabel("Plant ID")
            stack.addArrangedSubview(intro); stack.addArrangedSubview(cloudServer); stack.addArrangedSubview(cloudPlant)
            stack.addArrangedSubview(NSButton(title: "Sign in to cloud dashboard", target: self, action: #selector(signInCloud)))
            stack.addArrangedSubview(connectionMessage)
            w.contentView!.addSubview(stack)
            NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: w.contentView!.leadingAnchor, constant: 22), stack.trailingAnchor.constraint(equalTo: w.contentView!.trailingAnchor, constant: -22), stack.topAnchor.constraint(equalTo: w.contentView!.topAnchor, constant: 22), cloudServer.widthAnchor.constraint(equalTo: stack.widthAnchor), cloudPlant.widthAnchor.constraint(equalTo: stack.widthAnchor)])
            connectionWindow = w
        }
        NSApp.activate(ignoringOtherApps: true); connectionWindow?.makeKeyAndOrderFront(nil)
    }
    @objc private func signInCloud() {
        let server = cloudServer.stringValue, plant = cloudPlant.stringValue
        connectionMessage.stringValue = "Opening secure sign-in…"
        Task { do {
            try await SolarCloudSignIn.shared.signIn(server: server, plant: plant)
            connectionMessage.stringValue = "Connected. Your widgets use the cloud dashboard."
            WidgetCenter.shared.reloadAllTimelines(); await refresh()
        } catch { connectionMessage.stringValue = "Could not connect: " + error.localizedDescription } }
    }
    private func startLocalBackendIfNeeded() {
        guard SolarConnection.server == "http://127.0.0.1:4317", backend?.isRunning != true else { return }
        // When installed, launchd owns restart recovery; avoid starting a competing server.
        let agent = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/LaunchAgents/com.blessing.felicity-solar.server.plist")
        guard !FileManager.default.fileExists(atPath: agent.path) else { return }
        let configuredPath = [ProcessInfo.processInfo.environment["FELICITY_SERVER_PATH"], UserDefaults.standard.string(forKey: "localServerPath")]
            .compactMap { $0 }.first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let defaultEntry = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("code/felicity-solar-mcp/dist/node/server.js")
        if let configuredPath, !configuredPath.hasPrefix("/") {
            NSLog("Local backend not started: localServerPath or FELICITY_SERVER_PATH must be absolute.")
            return
        }
        let entry = configuredPath.map { URL(fileURLWithPath: $0) } ?? defaultEntry
        guard FileManager.default.fileExists(atPath: entry.path) else {
            NSLog("Local backend not started: server entry missing. Build the Node entry and configure localServerPath or FELICITY_SERVER_PATH for this installation.")
            return
        }
        guard let node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            NSLog("Local backend not started: Node executable unavailable. Install Node in a supported location.")
            return
        }
        let process = Process(); process.executableURL = URL(fileURLWithPath: node); process.arguments = [entry.path]; process.currentDirectoryURL = entry.deletingLastPathComponent()
        process.standardOutput = FileHandle.nullDevice; process.standardError = FileHandle.nullDevice
        do { try process.run(); backend = process } catch {
            NSLog("Local backend not started: process launch failed. Check the Node installation and configured server entry permissions.")
        }
    }
}
#endif
