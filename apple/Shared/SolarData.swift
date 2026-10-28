import Foundation
import Security

enum SolarDate {
    static func clock(_ date: Date, includeDate: Bool = false) -> String {
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Africa/Lagos")
        formatter.dateFormat = includeDate ? "d MMM, h:mm a" : "h:mm a"
        return formatter.string(from: date)
    }
    static func day(_ raw: String) -> String {
        guard let date = parse(raw + "T12:00:00Z") else { return raw }
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Africa/Lagos"); formatter.dateFormat = "d MMM"
        return formatter.string(from: date)
    }
    static func fresh(_ raw: String?) -> Bool {
        guard let raw, let date = parse(raw) else { return false }
        return (-60...900).contains(Date().timeIntervalSince(date))
    }

    static func parse(_ value: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }
}
struct SolarDay: Codable { let date: String; let hours: Double?; let observed: Double }
struct SolarInverterLoad: Codable, Identifiable {
    let id: String
    let name: String
    let model: String?
    let loadWatts: Double?
    let observedAt: String?
    var loadLabel: String {
        guard let raw = observedAt, let date = SolarDate.parse(raw), Date().timeIntervalSince(date) <= 900, let watts = loadWatts, watts >= 0 else { return "unavailable" }
        return watts >= 1000 ? String(format: "%.1f kW", watts / 1000) : String(format: "%.0f W", watts)
    }
}
struct SolarBatteryRuntime: Codable {
    let reservePercent: Double
    let hours: Double?
    let status: String
    var label: String {
        guard reservePercent == 1 else { return "Unavailable" }
        if status == "reserve" { return "At 1% reserve" }
        if status == "idle" { return "No load measured" }
        guard status == "estimated", let hours = hours, hours.isFinite, hours >= 0 else { return "Unavailable" }
        let minutes = Int(hours * 60)
        return minutes < 1 ? "Less than 1 min" : "About \(minutes / 60)h \(minutes % 60)m"
    }
}
struct SolarBatteryBank: Codable, Identifiable {
    let id: String
    let name: String
    let soc: Double?
    let chargingWatts: Double?
    let observedAt: String?
    let hours: Double?
    let status: String
    var model: String? = nil
    var batteryName: String? = nil
    var chargingAmps: Double? = nil
    var maxChargingAmps: Double? = nil
    var voltage: Double? = nil
    var fresh: Bool { SolarDate.fresh(observedAt) }
    var measuredLabel: String { observedAt.flatMap(SolarDate.parse).map { SolarDate.clock($0) } ?? "Time unknown" }
    var currentKw: Double? { fresh ? chargingWatts.map { $0 / 1000 } ?? (chargingAmps == 0 ? 0 : nil) : nil }
}
struct SolarSupply: Codable {
    let solarKw: Double?
    let gridKw: Double?
    let totalKw: Double?
    let solarKwh: Double?
    let gridKwh: Double?
    let totalKwh: Double?
    let batteryKw: Double?
    let gridKnownHours: Double?
    let observedAt: String?
    var fresh: Bool { SolarDate.fresh(observedAt) }
}
struct SolarBatteryCharge: Codable {
    let hours: Double?
    let status: String
    let charging: Bool
    var totalChargingAmps: Double? = nil
    var totalMaxChargingAmps: Double? = nil
    var banks: [SolarBatteryBank]? = nil
    var label: String {
        if status == "full" { return "Fully charged" }
        if status == "partial" { return "Some batteries not charging" }
        guard status == "charging", let hours = hours, hours.isFinite, hours >= 0 else { return "Unavailable" }
        let minutes = Int(hours * 60)
        if minutes < 1 { return "At current rate · less than 1 min" }
        if minutes >= 1440 { return "At current rate · \(minutes / 1440)d \(minutes % 1440 / 60)h" }
        return "At current rate · \(minutes / 60)h \(minutes % 60)m"
    }
}
struct SolarSnapshot: Codable {
    let plant: String
    let updated: String?
    let gridOn: Bool?
    let gridVoltage: Double?
    let battery: Double?
    let pvWatts: Double?
    let todayKwh: Double?
    let gridHours: Double?
    let nextWindow: String?
    let probability: Double?
    let observedAt: String?
    let daily: [SolarDay]?
    var supply: SolarSupply? = nil
    // Only fresh, positive telemetry should surface live source/charging UI.
    var hasSolarProduction: Bool { !stale && (pvWatts ?? 0) > 0 }
    var activeChargingBanks: [SolarBatteryBank] {
        guard !stale else { return [] }
        return (batteryCharge?.banks ?? []).filter { $0.fresh && $0.status == "charging" && (($0.chargingWatts ?? 0) > 0 || ($0.chargingAmps ?? 0) > 0) }
    }
    var isActivelyCharging: Bool { !activeChargingBanks.isEmpty }
    var chargingAmps: Double? {
        guard let charge = batteryCharge, let banks = charge.banks, !banks.isEmpty,
              banks.allSatisfy({ $0.fresh && $0.chargingAmps != nil }) else { return nil }
        return banks.reduce(0) { $0 + ($1.chargingAmps ?? 0) }
    }
    var chargingKw: Double? {
        guard let banks = batteryCharge?.banks, !banks.isEmpty, banks.allSatisfy({ $0.currentKw != nil }) else { return nil }
        return banks.reduce(0) { $0 + ($1.currentKw ?? 0) }
    }
    var gridOnSince: String? = nil
    var lastGridAt: String? = nil
    var batteryCharge: SolarBatteryCharge? = nil
    var chargingLabel: String? {
        guard !stale, let charge = batteryCharge, charge.charging || charge.status == "full" else { return nil }
        return charge.label
    }
    var chargingStatusLabel: String {
        guard !stale, let charge = batteryCharge else { return "Unavailable" }
        if charge.status == "not_charging" { return "Not charging" }
        if charge.status == "partial" { return "Some batteries not charging" }
        return charge.label
    }
    var lastReadingLabel: String { observedDate.map { SolarDate.clock($0, includeDate: true) + " WAT" } ?? "No recorded reading" }
    var batteryRuntime: SolarBatteryRuntime? = nil
    var batteryRuntimeLabel: String { stale ? "Unavailable" : batteryRuntime?.label ?? "Unavailable" }
    var loadWatts: Double? = nil
    var inverterLoads: [SolarInverterLoad]? = nil
    var currentLoadLabel: String? {
        guard !stale, let watts = loadWatts, watts >= 0 else { return nil }
        return watts >= 1000 ? String(format: "%.1f kW", watts / 1000) : String(format: "%.0f W", watts)
    }
    var recentDays: [SolarDay] { (daily ?? []).sorted { $0.date > $1.date } }
    var gridOutageElapsedLabel: String? {
        guard !stale, gridOn == false, let raw = lastGridAt, let date = SolarDate.parse(raw) else { return nil }
        return Self.gridElapsed(since: date)
    }
    static func gridElapsed(since date: Date, now: Date = Date()) -> String {
        let minutes = max(0, Int(now.timeIntervalSince(date) / 60))
        if minutes >= 1440 {
            let days = minutes / 1440
            return "\(days) \(days == 1 ? "day" : "days") \(minutes % 1440 / 60)h ago"
        }
        if minutes >= 60 { return "\(minutes / 60)h \(minutes % 60)m ago" }
        return minutes < 1 ? "Just now" : "\(minutes)m ago"
    }
    var gridTimingLabel: String {
        let on = !stale && gridOn == true
        guard let raw = on ? gridOnSince : lastGridAt, let date = SolarDate.parse(raw) else { return on ? "Grid on · start time unknown" : "Last grid power: unknown" }
        let elapsed = Self.gridElapsed(since: date)
        return (on ? "Grid observed ON: " : "Last grid power: ") + SolarDate.clock(date, includeDate: true) + "\n" + elapsed
    }
    var currentPvLabel: String? {
        guard !stale, let watts = pvWatts, watts >= 0 else { return nil }
        return watts >= 1000 ? String(format: "%.1f kW", watts / 1000) : String(format: "%.0f W", watts)
    }
    var observedDate: Date? { observedAt.flatMap { SolarDate.parse($0) } }
    var stale: Bool { observedDate.map { !(-60...900).contains(Date().timeIntervalSince($0)) } ?? true }
    var gridLabel: String { stale ? "No live data" : gridOn.map { $0 ? "Grid is on" : "Grid outage" } ?? "Grid unknown" }
    static let empty = SolarSnapshot(plant: "Connect your dashboard", updated: nil, gridOn: nil, gridVoltage: nil, battery: nil, pvWatts: nil, todayKwh: nil, gridHours: nil, nextWindow: nil, probability: nil, observedAt: nil, daily: nil)
}

enum SolarConnection {
    struct OAuthRecord: Codable {
        let server: String; let clientId: String; let accessToken: String; let refreshToken: String?; let expiresAt: Date
    }
    static let defaults = UserDefaults(suiteName: "group.com.blessing.FelicitySolar")!
    static var server: String { defaults.string(forKey: "server") ?? "http://127.0.0.1:4317" }
    static var plant: String { defaults.string(forKey: "plant") ?? "" }
    static func keyQuery() -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "FelicitySolarDashboard", kSecAttrAccount as String: "dashboard-key"]
        if let group = Bundle.main.object(forInfoDictionaryKey: "SolarKeychainGroup") as? String,
           group.range(of: "^[A-Z0-9]{10}\\.", options: .regularExpression) != nil { q[kSecAttrAccessGroup as String] = group }
        return q
    }
    static var storedCredential: String {
        var q = keyQuery(); q[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return "" }
        return String(data: data, encoding: .utf8) ?? ""
    }
    static var oauth: OAuthRecord? { try? JSONDecoder().decode(OAuthRecord.self, from: Data(storedCredential.utf8)) }
    static var accessKey: String { oauth?.accessToken ?? storedCredential }
    static func exchange(server: String, fields: [String: String]) async throws -> [String: Any] {
        guard let u = URL(string: server + "/oauth/token"), u.scheme == "https" else { throw URLError(.badURL) }
        var request = URLRequest(url: u); request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let formCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        request.httpBody = fields.map { key, value in
            key.addingPercentEncoding(withAllowedCharacters: formCharacters)! + "=" + value.addingPercentEncoding(withAllowedCharacters: formCharacters)!
        }.joined(separator: "&").data(using: .utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let result = try JSONSerialization.jsonObject(with: data) as? [String: Any], result["access_token"] is String else { throw URLError(.userAuthenticationRequired) }
        return result
    }
    static func saveOAuth(server: String, plant: String, clientId: String, tokens: [String: Any]) throws {
        guard let access = tokens["access_token"] as? String else { throw URLError(.userAuthenticationRequired) }
        let root = server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let previous = oauth.flatMap { $0.server == root && $0.clientId == clientId ? $0 : nil }
        let record = OAuthRecord(server: root, clientId: clientId, accessToken: access, refreshToken: tokens["refresh_token"] as? String ?? previous?.refreshToken, expiresAt: Date().addingTimeInterval((tokens["expires_in"] as? Double) ?? 3600))
        let credential = String(data: try JSONEncoder().encode(record), encoding: .utf8)!
        try save(server: server, plant: plant, key: credential)
    }
    static func save(server: String, plant: String, key: String) throws {
        guard let u = URL(string: server), ["http", "https"].contains(u.scheme ?? ""), u.host != nil else { throw URLError(.badURL) }
        let q = keyQuery()
        if !key.isEmpty {
            let attributes: [String: Any] = [kSecValueData as String: Data(key.utf8), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
            var status = SecItemUpdate(q as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                let add = q.merging(attributes) { _, new in new }
                status = SecItemAdd(add as CFDictionary, nil)
            }
            guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        } else {
            let status = SecItemDelete(q as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        }
        defaults.set(server.trimmingCharacters(in: CharacterSet(charactersIn: "/")), forKey: "server")
        defaults.set(plant, forKey: "plant")
    }
    static func fetch() async throws -> SolarSnapshot {
        if let record = oauth {
            guard record.server == server, server.hasPrefix("https://") else { throw URLError(.userAuthenticationRequired) }
            if record.expiresAt.timeIntervalSinceNow < 90, let refresh = record.refreshToken {
                let tokens = try await exchange(server: server, fields: ["grant_type": "refresh_token", "refresh_token": refresh, "client_id": record.clientId, "resource": server])
                try saveOAuth(server: server, plant: plant, clientId: record.clientId, tokens: tokens)
            }
        }
        guard var components = URLComponents(string: server + "/api/widget") else { throw URLError(.badURL) }
        if !plant.isEmpty { components.queryItems = [URLQueryItem(name: "plant", value: plant)] }
        guard let url = components.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url); request.timeoutInterval = 15
        let key = accessKey
        if !key.isEmpty { request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.userAuthenticationRequired) }
        let snapshot = try JSONDecoder().decode(SolarSnapshot.self, from: data)
        defaults.set(data, forKey: "lastSnapshot")
        return snapshot
    }
    static var cached: SolarSnapshot { defaults.data(forKey: "lastSnapshot").flatMap { try? JSONDecoder().decode(SolarSnapshot.self, from: $0) } ?? .empty }
}
