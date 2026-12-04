import Foundation

// MARK: - 数据模型

public struct Episode: Identifiable, Hashable {
    public let id = UUID()
    public let name: String
    public let url: URL

    public init(name: String, url: URL) {
        self.name = name
        self.url = url
    }
}

public struct VODItem: Identifiable, Hashable {
    public let id: String
    public let name: String
    public let year: String
    public let area: String
    public let remarks: String
    public let pic: String
    public let sourceName: String
    public let episodes: [Episode]

    public init(id: String, name: String, year: String, area: String,
                remarks: String, pic: String, sourceName: String, episodes: [Episode]) {
        self.id = id
        self.name = name
        self.year = year
        self.area = area
        self.remarks = remarks
        self.pic = pic
        self.sourceName = sourceName
        self.episodes = episodes
    }

    public var subtitle: String {
        var parts: [String] = []
        if !year.isEmpty { parts.append(year) }
        if !area.isEmpty { parts.append(area) }
        parts.append("\(episodes.count) 集")
        if !remarks.isEmpty { parts.append(remarks) }
        return parts.joined(separator: " · ")
    }
}

public struct VodSource: Codable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var api: String
    public var enabled: Bool

    public init(id: String = UUID().uuidString, name: String, api: String, enabled: Bool = true) {
        self.id = id
        self.name = name
        self.api = api
        self.enabled = enabled
    }
}

// MARK: - 点播源管理

public final class SourceStore: ObservableObject {
    public static let shared = SourceStore()

    private let key = "vod.sources.v1"

    public static let builtins: [VodSource] = [
        VodSource(name: "360资源", api: "https://www.360zy.com/api.php/provide/vod"),
        VodSource(name: "魔都资源", api: "https://www.mdzyapi.com/api.php/provide/vod"),
        VodSource(name: "光速资源", api: "https://api.guangsuapi.com/api.php/provide/vod"),
        VodSource(name: "金鹰资源", api: "https://jyzyapi.com/api.php/provide/vod"),
        VodSource(name: "虎牙资源", api: "https://www.huyaapi.com/api.php/provide/vod"),
        VodSource(name: "百度资源", api: "https://api.apibdzy.com/api.php/provide/vod"),
        VodSource(name: "非凡资源", api: "https://api.ffzyapi.com/api.php/provide/vod"),
    ]

    @Published public var sources: [VodSource] {
        didSet { save() }
    }

    private init() {
        if let data = UserDefaults.standard.data(forKey: key),
           let decoded = try? JSONDecoder().decode([VodSource].self, from: data) {
            sources = decoded
        } else {
            sources = Self.builtins
        }
    }

    private func save() {
        if let data = try? JSONEncoder().encode(sources) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }

    public func reset() { sources = Self.builtins }
    public var enabledSources: [VodSource] { sources.filter { $0.enabled } }
}

// MARK: - 苹果CMS 采集接口

public enum VODService {
    public static func search(keyword: String, sources: [VodSource]) async -> [VODItem] {
        await withTaskGroup(of: [VODItem].self) { group in
            for source in sources {
                group.addTask { await fetch(source: source, keyword: keyword) }
            }
            var all: [VODItem] = []
            for await items in group { all.append(contentsOf: items) }
            return dedupe(all)
        }
    }

    private static func dedupe(_ items: [VODItem]) -> [VODItem] {
        var best: [String: VODItem] = [:]
        for item in items {
            if let existing = best[item.name] {
                if item.episodes.count > existing.episodes.count { best[item.name] = item }
            } else {
                best[item.name] = item
            }
        }
        return best.values.sorted { $0.name < $1.name }
    }

    private static func fetch(source: VodSource, keyword: String) async -> [VODItem] {
        guard var comps = URLComponents(string: source.api) else { return [] }
        comps.queryItems = [
            URLQueryItem(name: "ac", value: "detail"),
            URLQueryItem(name: "wd", value: keyword),
        ]
        guard let url = comps.url else { return [] }

        var request = URLRequest(url: url)
        request.timeoutInterval = 15
        request.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
                         forHTTPHeaderField: "User-Agent")

        do {
            let (data, _) = try await URLSession.shared.data(for: request)
            return parse(data: data, source: source)
        } catch {
            return []
        }
    }

    private static func parse(data: Data, source: VodSource) -> [VODItem] {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = root["list"] as? [[String: Any]] else { return [] }

        var items: [VODItem] = []
        for raw in list {
            let name = string(raw["vod_name"])
            guard !name.isEmpty else { continue }
            let episodes = parsePlayURL(string(raw["vod_play_url"]))
            guard !episodes.isEmpty else { continue }
            items.append(VODItem(
                id: "\(source.name)-\(string(raw["vod_id"]))",
                name: name,
                year: string(raw["vod_year"]),
                area: string(raw["vod_area"]),
                remarks: string(raw["vod_remarks"]),
                pic: string(raw["vod_pic"]),
                sourceName: source.name,
                episodes: episodes
            ))
        }
        return items
    }

    private static func string(_ any: Any?) -> String {
        if let s = any as? String { return s }
        if let n = any as? NSNumber { return n.stringValue }
        return ""
    }

    /// vod_play_url 形如：第01集$https://x/index.m3u8#第02集$https://y/index.m3u8
    /// 多线路用 $$$ 分隔，优先取含 .m3u8 的那一组
    public static func parsePlayURL(_ raw: String) -> [Episode] {
        guard !raw.isEmpty else { return [] }
        let groups = raw.components(separatedBy: "$$$")
        let chosen = groups.first(where: { $0.contains(".m3u8") }) ?? groups.first ?? ""

        var episodes: [Episode] = []
        for line in chosen.components(separatedBy: "#") {
            let parts = line.components(separatedBy: "$")
            guard parts.count >= 2 else { continue }
            let name = parts[0].trimmingCharacters(in: .whitespaces)
            let urlString = parts[1].trimmingCharacters(in: .whitespaces)
            guard urlString.hasPrefix("http"), urlString.lowercased().contains(".m3u8"),
                  let url = URL(string: urlString) else { continue }
            episodes.append(Episode(name: name.isEmpty ? "第\(episodes.count + 1)集" : name, url: url))
        }
        return episodes
    }
}
