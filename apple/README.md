# Mac menu bar and Apple widgets

The app and WidgetKit extension read the private cloud service using OAuth. The menu bar indicator shows grid availability; stale readings show unknown. WidgetKit refresh scheduling is controlled by macOS/iOS and is not a second-by-second live stream.

Install Xcode and XcodeGen, then run `xcodegen generate` in this directory. Open `FelicitySolar.xcodeproj`, choose your Apple signing team for both targets, and build the app for your Mac or iPhone. Use matching bundle IDs, OAuth callback scheme and shared Keychain entitlements when customizing the project.

In the Mac app, open **Cloud connection** (or **Connection settings…** in the menu). On iPhone, open the app settings. Enter the HTTPS cloud dashboard origin and choose **Sign in**. Authorize widget read access in the browser. Tokens are stored in Keychain; the provider login is not embedded in the app.

A properly signed app and extension can share their Keychain credentials. Unsigned builds are useful for compilation checks but do not prove installed widgets or credential sharing. After installing on iPhone, add Felicity Solar from the Home Screen widget picker. On macOS, add it from the widget gallery.

Cloud collection continues when the Mac is off. The Mac menu bar itself is visible only while that Mac runs; the iPhone widget independently fetches the cloud service.

### Mac 1.1 widget update

The native Mac panel preserves grid state/timing, household and per-inverter loads, backup time, time to full, solar yield, grid hours, forecast, seven-day history, and measurement time. It adds per-battery charging amps/kW and solar/grid/total power and energy from the backward-compatible `/api/widget` feed. All clock times use explicit AM/PM in Africa/Lagos. The large widget's Overview, Charging & sources, and Grid history buttons change the displayed section through a local AppIntent; they do not change inverter settings. Existing widget timelines are refreshed when the app starts. The installed app and extension retain their original bundle identifiers and credential/preferences storage.


Mac 1.1.1 uses a single NSPopover with integrated actions instead of appending an NSMenu beneath the card. Stale/absent readings use a compact waiting state with dated last-known values; missing data never implies confirmed non-charging. History remains accessible. Network and inverter configuration are unchanged by this UI update.
