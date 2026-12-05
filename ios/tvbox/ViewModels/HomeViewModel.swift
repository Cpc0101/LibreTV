import Foundation
import SwiftUI
import Combine

/// 首页 ViewModel
@MainActor
class HomeViewModel: ObservableObject {
    /// 分类列表（包含手动注入的"推荐"分类）。
    @Published var sorts: [MovieSort.SortData] = []
    /// 当前选中的分类。
    @Published var selectedSort: MovieSort.SortData?
    /// 首页推荐内容（对应"推荐"分类）。
    @Published var homeVideos: [Movie.Video] = []
    /// 普通分类的视频列表（分页加载）。
    @Published var categoryVideos: [Movie.Video] = []
    /// 页面加载状态（分类加载与分页共用）。
    @Published var isLoading = false
    /// 当前分类的分页页码。
    @Published var currentPage = 1
    /// 是否还有下一页。
    @Published var hasMore = true
    /// 错误提示文案。
    @Published var errorMessage: String?
    /// 每个播放源已经拉到的最新条目。
    private var videosBySource: [String: [Movie.Video]] = [:]
    
    /// 源数据访问服务。
    private let sourceService = SourceService.shared
    /// 标记上次加载是否因网络错误失败（用于网络恢复自动重试）。
    private var lastLoadFailedDueToNetwork = false
    private var networkRestoredCancellable: AnyCancellable?
    
    init() {
        setupNetworkRestoredAutoRetry()
    }
    
    /// 并行读取服务器下发的每一个播放源。先返回的先上屏。
    /// 下拉刷新失败时保留已经在屏上的海报。
    func loadSorts(keepExisting: Bool = false) async {
        let sources = ApiConfig.shared.sourceBeanList.filter { $0.isSupportedInSwift && $0.isHttpApi }
        guard !sources.isEmpty else {
            if keepExisting, !homeVideos.isEmpty { return }
            errorMessage = "服务器没有下发播放源"
            isLoading = false
            sorts = []
            homeVideos = []
            videosBySource = [:]
            return
        }
        let previousMap = videosBySource
        let previousHome = homeVideos
        let previousSorts = sorts
        let previousCategory = categoryVideos
        let previousSelection = selectedSort
        isLoading = true
        if !keepExisting { errorMessage = nil }
        var arrived: [(SourceBean, [Movie.Video])] = []
        await withTaskGroup(of: (SourceBean, [Movie.Video])?.self) { group in
            for source in sources {
                group.addTask { await Self.preview(source) }
            }
            for await item in group {
                guard let item else { continue }
                arrived.append(item)
                publish(Self.ordered(arrived, sources: sources))
                isLoading = false
            }
        }
        isLoading = false
        if arrived.isEmpty {
            lastLoadFailedDueToNetwork = true
            if keepExisting, !previousHome.isEmpty {
                videosBySource = previousMap
                homeVideos = previousHome
                sorts = previousSorts
                categoryVideos = previousCategory
                selectedSort = previousSelection
                errorMessage = nil
            } else {
                errorMessage = "播放源没有在时限内响应"
                sorts = []
                homeVideos = []
                videosBySource = [:]
            }
            return
        }
        if keepExisting {
            let arrivedKeys = Set(arrived.map(\.0.key))
            for source in sources where !arrivedKeys.contains(source.key) {
                if let videos = previousMap[source.key], !videos.isEmpty {
                    arrived.append((source, videos))
                }
            }
        }
        publish(Self.ordered(arrived, sources: sources))
        errorMessage = nil
        lastLoadFailedDueToNetwork = false
    }

    private static func ordered(
        _ arrived: [(SourceBean, [Movie.Video])],
        sources: [SourceBean]
    ) -> [(SourceBean, [Movie.Video])] {
        arrived.sorted { left, right in
            (sources.firstIndex { $0.key == left.0.key } ?? 0)
                < (sources.firstIndex { $0.key == right.0.key } ?? 0)
        }
    }

    private func publish(_ arrived: [(SourceBean, [Movie.Video])]) {
        var map: [String: [Movie.Video]] = [:]
        var tabs = [MovieSort.SortData.home()]
        var home: [Movie.Video] = []
        for (source, videos) in arrived {
            map[source.key] = videos
            tabs.append(MovieSort.SortData(id: source.key, name: source.name))
            home.append(contentsOf: videos.prefix(4))
        }
        videosBySource = map
        sorts = tabs
        homeVideos = home
        if selectedSort == nil || sorts.contains(where: { $0.id == selectedSort?.id }) == false {
            selectedSort = tabs.first
        }
        if selectedSort?.id != "home", let cached = videosBySource[selectedSort?.id ?? ""] {
            categoryVideos = cached
        }
    }

    private static func preview(_ source: SourceBean) async -> (SourceBean, [Movie.Video])? {
        await withTaskGroup(of: [Movie.Video]?.self) { group in
            group.addTask { try? await SourceService.shared.latest(sourceBean: source) }
            group.addTask {
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            guard let videos = first, !videos.isEmpty else { return nil }
            return (source, Array(videos.prefix(20)))
        }
    }
    
    /// 网络恢复时，若上次因网络错误导致首页为空，自动重新加载。
    private func setupNetworkRestoredAutoRetry() {
        networkRestoredCancellable = NetworkMonitor.shared.networkRestoredPublisher
            .sink { [weak self] in
                guard let self else { return }
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    guard self.lastLoadFailedDueToNetwork || (self.sorts.isEmpty && self.homeVideos.isEmpty) else { return }
                    await self.refresh()
                }
            }
    }
    
    /// 选择分类
    func selectSort(_ sort: MovieSort.SortData) {
        // 切分类时先重置分页状态，避免旧分类残留数据闪烁。
        selectedSort = sort
        errorMessage = nil
        categoryVideos = []
        currentPage = 1
        hasMore = true
        
        if sort.id == "home" {
            return
        }
        if let cached = videosBySource[sort.id] {
            categoryVideos = cached
            hasMore = false
            return
        }
    }
    
    /// 加载分类视频列表
    private func loadCategoryVideos(page: Int, sort: MovieSort.SortData) async {
        guard sort.id != "home" else { return }
        guard let source = ApiConfig.shared.homeSourceBean else { return }
        // 防重复并发加载，避免分页错序。
        guard !isLoading else { return }
        
        isLoading = true
        defer { isLoading = false }
        
        do {
            let videos = try await sourceService.getList(sourceBean: source, sortData: sort, page: page)
            
            // 分类切换过程中，丢弃旧请求结果
            guard selectedSort?.id == sort.id else { return }
            
            if page == 1 {
                categoryVideos = videos
            } else {
                categoryVideos.append(contentsOf: videos)
            }
            // 以"返回非空"作为是否继续分页的轻量判断。
            currentPage = page
            hasMore = !videos.isEmpty
        } catch {
            guard selectedSort?.id == sort.id else { return }
            errorMessage = error.localizedDescription
        }
    }
    
    /// 加载下一页
    func loadMore() async {
        guard let lastItem = categoryVideos.last else { return }
        await loadMoreIfNeeded(currentItem: lastItem)
    }
    
    /// 当最后一个元素出现时触发加载下一页
    func loadMoreIfNeeded(currentItem: Movie.Video) async {
        guard selectedSort?.id != "home" else { return }
        guard hasMore, !isLoading else { return }
        guard categoryVideos.last?.id == currentItem.id else { return }
        guard let sort = selectedSort else { return }
        
        let nextPage = currentPage + 1
        await loadCategoryVideos(page: nextPage, sort: sort)
    }
    
    /// 刷新
    func refresh() async {
        await loadSorts(keepExisting: true)
    }
}
