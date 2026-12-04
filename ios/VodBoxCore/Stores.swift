import Foundation
import CryptoKit
import Security

// MARK: - 通用 JSON 持久化

enum JSONStore {
    static var dir: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("VodBox", isDirectory: true)
        if !FileManager.default.fileExists(atPath: url.path) {
            try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        }
        return url
    }

    static func load<T: Decodable>(_ type: T.Type, from name: String) -> T? {
        let url = dir.appendingPathComponent(name)
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    static func save<T: Encodable>(_ value: T, to name: String) {
        let url = dir.appendingPathComponent(name)
        guard let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: url, options: .atomic)
    }
}

// MARK: - Keychain

enum Keychain {
    private static let service = "com.pengcheng.vodbox.account"

    static func set(_ value: String, for key: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
        var attrs = query
        attrs[kSecValueData as String] = Data(value.utf8)
        attrs[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(attrs as CFDictionary, nil)
    }

    static func get(_ key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(_ key: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

// MARK: - 历史记录

public struct StoredEpisode: Codable, Hashable {
    public let name: String
    public let url: String

    public init(name: String, url: String) {
        self.name = name
        self.url = url
    }

    public var asEpisode: Episode? {
        guard let u = URL(string: url) else { return nil }
        return Episode(name: name, url: u)
    }
}

public struct HistoryRecord: Codable, Identifiable {
    public var id: String { name }
    public var name: String
    public var pic: String
    public var year: String
    public var area: String
    public var remarks: String
    public var sourceName: String
    public var episodes: [StoredEpisode]
    public var lastEpisodeIndex: Int
    public var progress: Double
    public var duration: Double
    public var updatedAt: Date

    public var progressText: String {
        let ep = episodes.indices.contains(lastEpisodeIndex) ? episodes[lastEpisodeIndex].name : "第1集"
        guard progress >= 1 else { return ep }
        let m = Int(progress) / 60, s = Int(progress) % 60
        return String(format: "%@ · %d:%02d", ep, m, s)
    }

    public var percent: Double {
        guard duration > 0 else { return 0 }
        return min(max(progress / duration, 0), 1)
    }

    public var asVODItem: VODItem? {
        let eps = episodes.compactMap { $0.asEpisode }
        guard !eps.isEmpty else { return nil }
        return VODItem(id: name, name: name, year: year, area: area,
                       remarks: remarks, pic: pic, sourceName: sourceName, episodes: eps)
    }
}

public final class HistoryStore: ObservableObject {
    public static let shared = HistoryStore()
    private let file = "history.json"
    private let maxCount = 100

    @Published public private(set) var records: [HistoryRecord] = []

    private init() {
        records = JSONStore.load([HistoryRecord].self, from: file) ?? []
    }

    public func record(item: VODItem, episodeIndex: Int, progress: Double, duration: Double) {
        let eps = item.episodes.map { StoredEpisode(name: $0.name, url: $0.url.absoluteString) }
        if var target = records.first(where: { $0.name == item.name }) {
            target.episodes = eps
            target.lastEpisodeIndex = episodeIndex
            target.progress = progress
            target.duration = duration
            target.updatedAt = Date()
            target.pic = item.pic
            records.removeAll { $0.name == item.name }
            records.insert(target, at: 0)
        } else {
            records.insert(HistoryRecord(
                name: item.name, pic: item.pic, year: item.year, area: item.area,
                remarks: item.remarks, sourceName: item.sourceName, episodes: eps,
                lastEpisodeIndex: episodeIndex, progress: progress,
                duration: duration, updatedAt: Date()), at: 0)
        }
        if records.count > maxCount { records = Array(records.prefix(maxCount)) }
        persist()
    }

    public func remove(id: String) {
        records.removeAll { $0.id == id }
        persist()
    }

    public func clear() {
        records = []
        persist()
    }

    /// 与服务端数据合并，按 updatedAt 取新
    public func merge(_ incoming: [HistoryRecord]) {
        var byName: [String: HistoryRecord] = [:]
        for record in records { byName[record.name] = record }
        for record in incoming {
            if let existing = byName[record.name], existing.updatedAt >= record.updatedAt { continue }
            byName[record.name] = record
        }
        records = byName.values.sorted { $0.updatedAt > $1.updatedAt }
        persist()
    }

    private func persist() {
        JSONStore.save(records, to: file)
        SyncService.shared.schedulePush()
    }
}

// MARK: - 关注

public struct FavoriteItem: Codable, Identifiable {
    public var id: String { name }
    public var name: String
    public var pic: String
    public var year: String
    public var area: String
    public var remarks: String
    public var sourceName: String
    public var episodes: [StoredEpisode]
    public var addedAt: Date

    public var asVODItem: VODItem? {
        let eps = episodes.compactMap { $0.asEpisode }
        guard !eps.isEmpty else { return nil }
        return VODItem(id: name, name: name, year: year, area: area,
                       remarks: remarks, pic: pic, sourceName: sourceName, episodes: eps)
    }
}

public final class FavoriteStore: ObservableObject {
    public static let shared = FavoriteStore()
    private let file = "favorites.json"

    @Published public private(set) var items: [FavoriteItem] = []

    private init() {
        items = JSONStore.load([FavoriteItem].self, from: file) ?? []
    }

    public func isFavorite(_ name: String) -> Bool { items.contains { $0.name == name } }

    public func toggle(item: VODItem) {
        if isFavorite(item.name) {
            items.removeAll { $0.name == item.name }
        } else {
            items.insert(FavoriteItem(
                name: item.name, pic: item.pic, year: item.year, area: item.area,
                remarks: item.remarks, sourceName: item.sourceName,
                episodes: item.episodes.map { StoredEpisode(name: $0.name, url: $0.url.absoluteString) },
                addedAt: Date()), at: 0)
        }
        persist()
    }

    public func remove(id: String) {
        items.removeAll { $0.id == id }
        persist()
    }

    /// 与服务端数据合并，按 addedAt 取新
    public func merge(_ incoming: [FavoriteItem]) {
        var byName: [String: FavoriteItem] = [:]
        for item in items { byName[item.name] = item }
        for item in incoming {
            if let existing = byName[item.name], existing.addedAt >= item.addedAt { continue }
            byName[item.name] = item
        }
        items = byName.values.sorted { $0.addedAt > $1.addedAt }
        persist()
    }

    private func persist() {
        JSONStore.save(items, to: file)
        SyncService.shared.schedulePush()
    }
}
