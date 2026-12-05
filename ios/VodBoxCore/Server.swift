import Foundation

// MARK: - 服务端地址

public enum ServerConfig {
    private static let key = "server.baseURL"

    /// 服务端地址只来自构建期注入的 Info.plist（$(SERVER_BASE_URL)）。
    /// 客户端不提供修改入口。
    public static var buildTimeURL: String {
        (Bundle.main.object(forInfoDictionaryKey: "ServerBaseURL") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    public static var hasBuildTimeURL: Bool {
        !buildTimeURL.isEmpty && URLComponents(string: buildTimeURL)?.host != nil
    }

    public static var baseURL: String {
        get {
            UserDefaults.standard.removeObject(forKey: key)
            return buildTimeURL
        }
        set {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }

    public static var isConfigured: Bool { !baseURL.isEmpty }

    public static func url(_ path: String, query: [String: String] = [:]) -> URL? {
        guard var comps = URLComponents(string: baseURL + path) else { return nil }
        if !query.isEmpty {
            comps.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        return comps.url
    }
}

// MARK: - 网络层

public enum APIError: LocalizedError {
    case badURL
    case network(String)
    case server(String)

    public var errorDescription: String? {
        switch self {
        case .badURL: return "服务器地址不合法"
        case .network(let message): return "连不上服务器：\(message)"
        case .server(let message): return message
        }
    }
}

enum APIClient {
    static func send(path: String,
                     method: String = "GET",
                     query: [String: String] = [:],
                     json: [String: Any]? = nil,
                     token: String? = nil,
                     timeout: TimeInterval = 15) async throws -> [String: Any] {
        guard let url = ServerConfig.url(path, query: query) else { throw APIError.badURL }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = timeout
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
            throw APIError.network(error.localizedDescription)
        }

        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]

        guard (200..<300).contains(status) else {
            let message = object["error"] as? String ?? "服务器返回 \(status)"
            throw APIError.server(message)
        }
        return object
    }
}

// MARK: - 账户（服务端校验）

public final class AccountStore: ObservableObject {
    public static let shared = AccountStore()

    @Published public private(set) var phone: String?
    @Published public private(set) var lastError: String?
    @Published public private(set) var busy = false
    @Published public private(set) var memberActive = true
    @Published public private(set) var yearlyPriceYuan = "19.9"
    @Published public private(set) var yearlyDays = 365

    private let phoneKey = "account.phone"
    private let tokenKey = "account.token"

    private init() {
        phone = UserDefaults.standard.string(forKey: phoneKey)
    }

    public var isLoggedIn: Bool { phone != nil && token != nil }
    public var token: String? { Keychain.get(tokenKey) }

    public func login(phone rawPhone: String, password: String) async -> Bool {
        await auth(path: "/api/account/login", phone: rawPhone, password: password)
    }

    public func register(phone rawPhone: String, password: String) async -> Bool {
        await auth(path: "/api/account/register", phone: rawPhone, password: password)
    }

    private func auth(path: String, phone rawPhone: String, password: String) async -> Bool {
        await MainActor.run { busy = true; lastError = nil }
        defer { Task { @MainActor in busy = false } }

        let digits = Self.nationalMobile(rawPhone)
        guard digits.count == 11, digits.hasPrefix("1") else {
            await MainActor.run { lastError = "手机号格式不对，需要 11 位数字" }
            return false
        }
        guard password.count >= 6 else {
            await MainActor.run { lastError = "密码至少 6 位" }
            return false
        }

        do {
            let result = try await APIClient.send(
                path: path, method: "POST",
                json: ["phone": digits, "password": password]
            )
            guard let token = result["token"] as? String, let serverPhone = result["phone"] as? String else {
                await MainActor.run { lastError = "服务器返回数据异常" }
                return false
            }
            await MainActor.run {
                Keychain.set(token, for: tokenKey)
                UserDefaults.standard.set(serverPhone, forKey: phoneKey)
                phone = serverPhone
                applyMembership(result)
                lastError = nil
            }
            await SyncService.shared.pull()
            await SourceStore.shared.refreshFromServer()
            await refreshSku()
            return true
        } catch {
            await MainActor.run { lastError = error.localizedDescription }
            return false
        }
    }

    /// 校验本地 token 是否仍然有效
    public func refresh() async {
        guard let token else { return }
        do {
            let result = try await APIClient.send(path: "/api/account/me", token: token)
            if let serverPhone = result["phone"] as? String {
                await MainActor.run {
                    phone = serverPhone
                    applyMembership(result)
                }
            }
            await refreshSku()
        } catch APIError.server(let message) {
            if message.contains("未登录") || message.contains("过期") {
                await MainActor.run { logout() }
            }
        } catch {
            // 网络问题不动登录态
        }
    }

    public func logout() {
        Keychain.delete(tokenKey)
        UserDefaults.standard.removeObject(forKey: phoneKey)
        phone = nil
        lastError = nil
    }

    public func clearError() { lastError = nil }

    private func applyMembership(_ result: [String: Any]) {
        if let active = result["memberActive"] as? Bool {
            memberActive = active
        }
        applySku(result["sku"])
    }

    /// 年费价格以 PerPay 该站点的 SKU 为准，LibreTV 只负责试用天数。
    public func refreshSku() async {
        guard var comps = URLComponents(string: "https://pay.minocc.top/api/public/v1/skus") else { return }
        comps.queryItems = [URLQueryItem(name: "origin", value: ServerConfig.baseURL)]
        guard let url = comps.url else { return }
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let payload = (object["data"] as? [String: Any]) ?? object
        let skus = payload["skus"] as? [[String: Any]]
        await MainActor.run { applySku(skus?.first) }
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

    /// 通讯录和键盘会带上 +86 / 0086 / 空格。登录接口只要国内 11 位。
    static func nationalMobile(_ raw: String) -> String {
        var digits = raw.filter(\.isNumber)
        if digits.hasPrefix("0086") {
            digits.removeFirst(4)
        } else if digits.hasPrefix("86"), digits.count > 11 {
            digits.removeFirst(2)
        }
        return digits
    }

    public var maskedPhone: String {
        guard let phone, phone.count == 11 else { return "" }
        return phone.prefix(3) + "****" + phone.suffix(4)
    }
}

// MARK: - 云同步（收藏 + 历史）

public final class SyncService {
    public static let shared = SyncService()

    private var pushTask: Task<Void, Never>?
    private let lock = NSLock()

    private init() {}

    /// 拉取服务端数据并与本地合并
    public func pull() async {
        guard let token = AccountStore.shared.token else { return }
        do {
            let result = try await APIClient.send(path: "/api/account/sync", token: token)
            let remoteFavorites = decode([FavoriteItem].self, from: result["favorites"])
            let remoteHistory = decode([HistoryRecord].self, from: result["history"])

            await MainActor.run {
                if !remoteFavorites.isEmpty { FavoriteStore.shared.merge(remoteFavorites) }
                if !remoteHistory.isEmpty { HistoryStore.shared.merge(remoteHistory) }
            }
            schedulePush()
        } catch {
            // 拉取失败不阻塞使用
        }
    }

    /// 变更后延迟推送，避免频繁请求
    public func schedulePush() {
        lock.lock()
        pushTask?.cancel()
        let task = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            guard !Task.isCancelled else { return }
            await self?.push()
        }
        pushTask = task
        lock.unlock()
    }

    public func push() async {
        guard let token = AccountStore.shared.token else { return }

        let favorites = await MainActor.run { FavoriteStore.shared.items }
        let history = await MainActor.run { HistoryStore.shared.records }
        guard let favAny = encode(favorites), let hisAny = encode(history) else { return }

        _ = try? await APIClient.send(
            path: "/api/account/sync", method: "PUT",
            json: ["favorites": favAny, "history": hisAny],
            token: token
        )
    }

    private func decode<T: Decodable>(_ type: T.Type, from any: Any?) -> T {
        guard let any, JSONSerialization.isValidJSONObject(any),
              let data = try? JSONSerialization.data(withJSONObject: any),
              let value = try? JSONDecoder().decode(T.self, from: data) else { return [] as! T }
        return value
    }

    private func encode<T: Encodable>(_ value: T) -> Any? {
        guard let data = try? JSONEncoder().encode(value) else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }
}

// MARK: - 首页推荐（豆瓣榜单，走 LibreTV 服务端转发）

public struct RecommendItem: Codable, Identifiable, Hashable {
    public let id: String
    public let title: String
    public let cover: String
    public let rating: String
    public let isTv: Bool

    public init(id: String, title: String, cover: String, rating: String, isTv: Bool) {
        self.id = id
        self.title = title
        self.cover = cover
        self.rating = rating
        self.isTv = isTv
    }

    enum CodingKeys: String, CodingKey { case id, title, cover, rating, isTv }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let s = try? c.decode(String.self, forKey: .id) {
            id = s
        } else if let i = try? c.decode(Int.self, forKey: .id) {
            id = String(i)
        } else {
            id = UUID().uuidString
        }
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        cover = (try? c.decode(String.self, forKey: .cover)) ?? ""
        if let s = try? c.decode(String.self, forKey: .rating) {
            rating = s
        } else if let d = try? c.decode(Double.self, forKey: .rating) {
            rating = String(format: "%.1f", d)
        } else {
            rating = ""
        }
        isTv = (try? c.decode(Bool.self, forKey: .isTv)) ?? false
    }
}

public enum RecommendService {
    public struct Section: Identifiable, Hashable {
        public let id: String
        public let title: String
        public let items: [RecommendItem]
    }

    private static let listIDs: [(String, String)] = [
        ("douban_tv_chinese", "国产剧集"),
        ("douban_movie_weekly", "电影周榜"),
        ("douban_show_chinese", "国产综艺"),
        ("baidu_teleplay", "百度热播剧"),
    ]

    /// 首页每一类只取这么多，避免一进首页就把整榜海报都拉下来。
    public static let homePreviewCount = 4

    public static func load(token: String?) async -> [Section] {
        var sections: [Section] = []

        await withTaskGroup(of: Section?.self) { group in
            for (id, title) in listIDs {
                group.addTask {
                    let items = await fetchList(id: id, token: token, limit: homePreviewCount)
                    return items.isEmpty ? nil : Section(id: id, title: title, items: items)
                }
            }
            for await section in group {
                if let section { sections.append(section) }
            }
        }

        let order = listIDs.map { $0.0 }
        return sections.sorted { (order.firstIndex(of: $0.id) ?? 99) < (order.firstIndex(of: $1.id) ?? 99) }
    }

    /// 用户点进某一类之后才拉这一榜的其余条目。
    public static func loadCategory(id: String, token: String?) async -> [RecommendItem] {
        await fetchList(id: id, token: token, limit: nil)
    }

    private static func fetchList(id: String, token: String?, limit: Int?) async -> [RecommendItem] {
        guard let result = try? await APIClient.send(
            path: "/api/hot-list", query: ["id": id], token: token
        ), let raw = result["items"] else { return [] }

        guard JSONSerialization.isValidJSONObject(raw),
              let data = try? JSONSerialization.data(withJSONObject: raw),
              let items = try? JSONDecoder().decode([RecommendItem].self, from: data) else { return [] }
        guard let limit else { return items }
        return Array(items.prefix(limit))
    }
}
