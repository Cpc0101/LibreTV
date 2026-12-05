import Foundation
import Security
import SwiftUI

/// LibreTV 账号。试用天数由服务端发，年费价格从 PerPay 按站点读取。客户端不能改服务器地址。
@MainActor
final class LibreTVAccount: ObservableObject {
    static let shared = LibreTVAccount()

    @Published private(set) var phone: String?
    @Published private(set) var lastError: String?
    @Published private(set) var busy = false
    @Published private(set) var memberActive = false
    /// 服务端 MEMBERSHIP_ENABLED。缺省开启，关闭后不再用试用或年费拦截播放。
    @Published private(set) var membershipEnabled = true
    @Published private(set) var yearlyPriceYuan = "19.9"
    @Published private(set) var yearlyDays = 365

    private let phoneKey = "account.phone"
    private let tokenKey = "account.token"

    private init() {
        phone = UserDefaults.standard.string(forKey: phoneKey)
    }

    var isLoggedIn: Bool { phone != nil && token != nil }
    var canPlay: Bool { isLoggedIn && (!membershipEnabled || memberActive) }
    var token: String? { KeychainStore.get(tokenKey) }

    var maskedPhone: String {
        guard let phone, phone.count == 11 else { return phone ?? "" }
        return phone.prefix(3) + "****" + phone.suffix(4)
    }

    var gateMessage: String {
        if !isLoggedIn { return "登录后才能播放" }
        return "会员已到期 · 年费 \(yearlyPriceYuan) 元 / \(yearlyDays) 天"
    }

    func refresh() async {
        guard let token else { return }
        do {
            let result = try await LibreTVAPI.send(path: "/api/account/me", token: token)
            if let serverPhone = result["phone"] as? String {
                phone = serverPhone
                applyMembership(result)
            }
            await refreshSku()
        } catch LibreTVAPIError.server(let message) where message.contains("未登录") || message.contains("过期") {
            logout()
        } catch {
        }
    }

    func login(phone: String, password: String) async -> Bool {
        await auth(path: "/api/account/login", phone: phone, password: password)
    }

    func register(phone: String, password: String) async -> Bool {
        await auth(path: "/api/account/register", phone: phone, password: password)
    }

    func clearError() { lastError = nil }

    func logout() {
        KeychainStore.delete(tokenKey)
        UserDefaults.standard.removeObject(forKey: phoneKey)
        phone = nil
        memberActive = false
        membershipEnabled = true
        lastError = nil
    }

    private func auth(path: String, phone rawPhone: String, password: String) async -> Bool {
        busy = true
        lastError = nil
        defer { busy = false }
        let digits = Self.nationalMobile(rawPhone)
        guard digits.count == 11, digits.hasPrefix("1") else {
            lastError = "手机号格式不对，需要 11 位数字"
            return false
        }
        guard password.count >= 6 else {
            lastError = "密码至少 6 位"
            return false
        }
        do {
            let result = try await LibreTVAPI.send(path: path, method: "POST", json: ["phone": digits, "password": password])
            guard let token = result["token"] as? String, let serverPhone = result["phone"] as? String else {
                lastError = "服务器返回数据异常"
                return false
            }
            KeychainStore.set(token, for: tokenKey)
            UserDefaults.standard.set(serverPhone, forKey: phoneKey)
            phone = serverPhone
            applyMembership(result)
            await refreshSku()
            return true
        } catch {
            lastError = error.localizedDescription
            return false
        }
    }

    private func applyMembership(_ result: [String: Any]) {
        if let enabled = result["membershipEnabled"] as? Bool {
            membershipEnabled = enabled
        }
        if !membershipEnabled {
            memberActive = true
        } else if let active = result["memberActive"] as? Bool {
            memberActive = active
        }
        applySku(result["sku"])
    }

    private func refreshSku() async {
        guard var comps = URLComponents(string: "https://pay.minocc.top/api/public/v1/skus") else { return }
        comps.queryItems = [URLQueryItem(name: "origin", value: LibreTVServer.baseURL)]
        guard let url = comps.url else { return }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let payload = (object["data"] as? [String: Any]) ?? object
        applySku((payload["skus"] as? [[String: Any]])?.first)
    }

    private func applySku(_ sku: Any?) {
        guard let sku = sku as? [String: Any] else { return }
        let cents = (sku["amountCents"] as? Int) ?? (sku["amountCents"] as? Double).map(Int.init) ?? (sku["amount_cents"] as? Int)
        if let cents {
            yearlyPriceYuan = String(format: cents % 100 == 0 ? "%.0f" : "%.1f", Double(cents) / 100)
        }
        if let days = sku["periodDays"] as? Int ?? sku["period_days"] as? Int {
            yearlyDays = days
        }
    }

    static func nationalMobile(_ raw: String) -> String {
        var digits = raw.filter(\.isNumber)
        if digits.hasPrefix("0086") {
            digits.removeFirst(4)
        } else if digits.hasPrefix("86"), digits.count > 11 {
            digits.removeFirst(2)
        }
        return digits
    }
}

enum LibreTVServer {
    static var baseURL: String {
        let value = (Bundle.main.object(forInfoDictionaryKey: "ServerBaseURL") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if value.hasPrefix("http") { return value }
        return "https://libretv.minocc.top"
    }
}

enum LibreTVBridge {
    @MainActor
    static func load(into appState: AppState) async {
        appState.isRetryingConfig = true
        appState.configLoadError = nil
        do {
            let sources = try await fetchSources()
            guard !sources.isEmpty else { throw LibreTVAPIError.server("服务器没有下发播放源") }
            ApiConfig.shared.applyDirectSites(sources)
            appState.currentSourceKey = ApiConfig.shared.homeSourceBean?.key ?? ""
            appState.isConfigLoaded = true
            await LibreTVAccount.shared.refresh()
        } catch {
            appState.configLoadError = error.localizedDescription
            appState.isConfigLoaded = false
        }
        appState.isRetryingConfig = false
    }

    private static func fetchSources() async throws -> [(key: String, name: String, api: String)] {
        let result = try await LibreTVAPI.send(path: "/api/status")
        let rows = result["defaultSources"] as? [[String: Any]] ?? []
        return rows.compactMap { row in
            let name = (row["name"] as? String) ?? ""
            let api = (row["url"] as? String) ?? (row["api"] as? String) ?? ""
            guard !name.isEmpty, api.hasPrefix("http") else { return nil }
            let key = (row["key"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? name
            return (key, name, api)
        }
    }
}

struct LibreTVStartupView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        VStack(spacing: 16) {
            if appState.isRetryingConfig || appState.configLoadError == nil {
                ProgressView("正在读取播放源…")
            }
            if let error = appState.configLoadError {
                Text(error)
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                Button("重试") {
                    Task { await LibreTVBridge.load(into: appState) }
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct LibreTVLoginSheet: View {
    @ObservedObject private var account = LibreTVAccount.shared
    @Environment(\.dismiss) private var dismiss
    @State private var phone = ""
    @State private var password = ""
    @State private var isRegister = false

    private var canSubmit: Bool {
        let digits = LibreTVAccount.nationalMobile(phone)
        return digits.count == 11 && digits.hasPrefix("1") && password.count >= 6 && !account.busy
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("11 位手机号", text: $phone)
                        .keyboardType(.numberPad)
                    SecureField("密码，至少 6 位", text: $password)
                        .onSubmit { submit() }
                } footer: {
                    Text("首次登录有 5 天会员。之后是年费 \(account.yearlyPriceYuan) 元 / \(account.yearlyDays) 天。")
                }
                if let error = account.lastError {
                    Section { Text(error).foregroundStyle(.red) }
                }
                Section {
                    Button(isRegister ? "注册并登录" : "登录") { submit() }
                        .disabled(!canSubmit)
                    Button(isRegister ? "已有账户，去登录" : "没有账户，去注册") {
                        account.clearError()
                        isRegister.toggle()
                    }
                }
            }
            .navigationTitle(isRegister ? "注册" : "登录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
            }
        }
    }

    private func submit() {
        let register = isRegister
        let rawPhone = phone
        let rawPassword = password
        Task {
            let ok = register
                ? await account.register(phone: rawPhone, password: rawPassword)
                : await account.login(phone: rawPhone, password: rawPassword)
            if ok { dismiss() }
        }
    }
}

private enum LibreTVAPIError: LocalizedError {
    case badURL
    case network(String)
    case server(String)
    var errorDescription: String? {
        switch self {
        case .badURL: return "服务器地址不合法"
        case .network(let message): return message
        case .server(let message): return message
        }
    }
}

private enum LibreTVAPI {
    static func send(path: String, method: String = "GET", json: [String: Any]? = nil, token: String? = nil) async throws -> [String: Any] {
        guard let url = URL(string: LibreTVServer.baseURL + path) else { throw LibreTVAPIError.badURL }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let json {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: json)
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw LibreTVAPIError.network(error.localizedDescription)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        guard (200..<300).contains(status) else {
            throw LibreTVAPIError.server(object["error"] as? String ?? "服务器返回 \(status)")
        }
        return object
    }
}

private enum KeychainStore {
    static func set(_ value: String, for key: String) {
        let data = Data(value.utf8)
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: key]
        SecItemDelete(query as CFDictionary)
        var add = query
        add[kSecValueData as String] = data
        SecItemAdd(add as CFDictionary, nil)
    }

    static func get(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(_ key: String) {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: key]
        SecItemDelete(query as CFDictionary)
    }
}
