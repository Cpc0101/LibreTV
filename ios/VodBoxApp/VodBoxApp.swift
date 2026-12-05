import SwiftUI
import AVFoundation
import VodBoxCore

@main
struct VodBoxApp: App {
    init() { AudioSession.activate() }

    var body: some Scene {
        WindowGroup {
            RootTabView()
                .preferredColorScheme(.dark)
        }
    }
}

enum AudioSession {
    /// 后台播放 + 锁屏控制
    static func activate() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .moviePlayback, options: [])
        try? session.setActive(true)
    }
}

struct RootTabView: View {
    @ObservedObject private var account = AccountStore.shared
    @State private var configured = ServerConfig.isConfigured

    var body: some View {
        Group {
            if configured {
                TabView {
                    SearchTab()
                        .tabItem { Label("搜索", systemImage: "magnifyingglass") }
                    FollowingTab()
                        .tabItem { Label("关注", systemImage: "heart") }
                    MineTab()
                        .tabItem { Label("我的", systemImage: "person.crop.circle") }
                }
                .tint(.accentColor)
                .task {
                    await account.refresh()
                    await SourceStore.shared.refreshFromServer()
                }
            } else {
                ContentUnavailableViewCompat(
                    title: "没有服务端地址",
                    icon: "server.rack",
                    subtitle: "安装包未写入 ServerBaseURL"
                )
            }
        }
    }
}

// MARK: - 搜索 + 首页推荐

struct SearchTab: View {
    @ObservedObject private var account = AccountStore.shared
    @State private var keyword = ""
    @State private var results: [VODItem] = []
    @State private var loading = false
    @State private var catalogs: [SourceCatalog] = []
    @State private var loadingRecommend = false
    @State private var catalogError: String?

    var body: some View {
        NavigationStack {
            Group {
                if !account.isLoggedIn {
                    LoginGateView(title: "登录后开始搜索", subtitle: "搜索、播放、收藏都走你的 LibreTV 账号")
                } else {
                    VStack(spacing: 0) {
                        searchBar
                        Divider().opacity(0.3)
                        content
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
            }
            .navigationTitle("影视盒")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: VODItem.self) { DetailScreen(item: $0) }
            .navigationDestination(for: VodSource.self) { source in
                SourceCatalogScreen(source: source)
            }
            .task { await loadRecommendIfNeeded() }
        }
    }

    private var searchBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("搜片名，比如：黑暗荣耀", text: $keyword)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { runSearch() }
            if !keyword.isEmpty {
                Button { keyword = ""; results = [] } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .frame(width: 32, height: 32)
            }
            Button("搜索") { runSearch() }
                .buttonStyle(.borderedProminent)
                .disabled(keyword.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || loading)
        }
        .padding(10)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private var content: some View {
        if loading {
            VStack(spacing: 10) {
                ProgressView()
                Text("搜索中…").foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if !results.isEmpty {
            List(results) { item in
                NavigationLink(value: item) { PosterRow(item: item) }
            }
            .listStyle(.plain)
            .scrollDismissesKeyboard(.interactively)
        } else if !catalogs.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if !keyword.isEmpty {
                        Text("没搜到「\(keyword)」，换一部试试")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 16)
                    }
                    ForEach(catalogs) { catalog in
                        SourceRail(catalog: catalog)
                    }
                }
                .padding(.vertical, 12)
                .padding(.bottom, 12)
            }
            .scrollDismissesKeyboard(.interactively)
        } else if loadingRecommend {
            VStack(spacing: 10) {
                ProgressView()
                Text("加载推荐…").foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if catalogs.isEmpty {
            VStack(spacing: 10) {
                Image(systemName: "wifi.exclamationmark").font(.system(size: 40)).foregroundStyle(.secondary)
                Text(catalogError ?? "播放源没有响应")
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.horizontal, 24)
        } else {
            VStack(spacing: 10) {
                Image(systemName: "popcorn").font(.system(size: 40)).foregroundStyle(.secondary)
                Text("输入片名，点搜索").foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.horizontal, 24)
        }
    }

    private func runSearch() {
        let text = keyword.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !loading, account.isLoggedIn else { return }
        loading = true
        Task {
            let found = await VODService.search(keyword: text, sources: SourceStore.shared.enabledSources)
            await MainActor.run {
                results = found
                loading = false
            }
        }
    }

    private func loadRecommendIfNeeded() async {
        guard account.isLoggedIn, catalogs.isEmpty, !loadingRecommend else { return }
        loadingRecommend = true
        catalogError = nil
        await SourceStore.shared.refreshFromServer()
        let sources = SourceStore.shared.enabledSources
        if sources.isEmpty {
            catalogError = "服务器没有下发播放源"
            loadingRecommend = false
            return
        }
        await withTaskGroup(of: SourceCatalog?.self) { group in
            for source in sources {
                group.addTask { await Self.previewCatalog(source) }
            }
            for await catalog in group {
                guard let catalog else { continue }
                await MainActor.run {
                    catalogs.append(catalog)
                    loadingRecommend = false
                }
            }
        }
        await MainActor.run {
            loadingRecommend = false
            if catalogs.isEmpty { catalogError = "播放源没有在时限内响应" }
        }
    }

    private static func previewCatalog(_ source: VodSource) async -> SourceCatalog? {
        await withTaskGroup(of: [VODItem]?.self) { group in
            group.addTask { await VODService.latest(source: source) }
            group.addTask {
                try? await Task.sleep(nanoseconds: 8_000_000_000)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            guard let page = first, !page.isEmpty else { return nil }
            return SourceCatalog(source: source, items: Array(page.prefix(4)))
        }
    }
}

struct SourceCatalog: Identifiable {
    let source: VodSource
    let items: [VODItem]
    var id: String { source.api }
}

struct SourceRail: View {
    let catalog: SourceCatalog

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(catalog.source.name)
                    .font(.headline)
                    .lineLimit(1)
                Spacer(minLength: 8)
                NavigationLink(value: catalog.source) {
                    Text("更多").font(.subheadline)
                }
            }
            .padding(.horizontal, 16)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(catalog.items) { item in
                        NavigationLink(value: item) {
                            VStack(alignment: .leading, spacing: 5) {
                                AsyncImage(url: URL(string: item.pic)) { image in
                                    image.resizable().aspectRatio(contentMode: .fill)
                                } placeholder: {
                                    Rectangle().fill(Color(.tertiarySystemBackground))
                                }
                                .frame(width: 104, height: 148)
                                .clipped()
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                Text(item.name)
                                    .font(.caption)
                                    .foregroundStyle(.primary)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.leading)
                                    .frame(width: 104, height: 34, alignment: .topLeading)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
            }
        }
    }
}

struct SourceCatalogScreen: View {
    let source: VodSource
    @State private var items: [VODItem] = []
    @State private var loading = true

    var body: some View {
        Group {
            if loading {
                ProgressView("加载\(source.name)…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if items.isEmpty {
                ContentUnavailableViewCompat(title: "没有片源", icon: "film", subtitle: "这一源暂时没有可播放的条目")
            } else {
                List(items) { item in
                    NavigationLink(value: item) { PosterRow(item: item) }
                }
                .listStyle(.plain)
            }
        }
        .navigationTitle(source.name)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            items = await VODService.latest(source: source)
            loading = false
        }
    }
}

// MARK: - 关注

struct FollowingTab: View {
    @ObservedObject private var favorites = FavoriteStore.shared
    @ObservedObject private var account = AccountStore.shared

    var body: some View {
        NavigationStack {
            Group {
                if !account.isLoggedIn {
                    LoginGateView(title: "登录后同步关注", subtitle: "关注的剧会存到你的账号，换设备也在")
                } else if favorites.items.isEmpty {
                    ContentUnavailableViewCompat(title: "还没有关注",
                                                 icon: "heart",
                                                 subtitle: "在详情页点右上角的心，就会出现在这里")
                } else {
                    List {
                        ForEach(favorites.items) { fav in
                            if let item = fav.asVODItem {
                                NavigationLink(value: item) { PosterRow(item: item) }
                            }
                        }
                        .onDelete { indexSet in
                            for i in indexSet { favorites.remove(id: favorites.items[i].id) }
                        }
                    }
                    .listStyle(.plain)
                }
            }
            .navigationTitle("关注")
            .navigationDestination(for: VODItem.self) { DetailScreen(item: $0) }
        }
    }
}

// MARK: - 我的

struct MineTab: View {
    @ObservedObject private var account = AccountStore.shared
    @ObservedObject private var history = HistoryStore.shared
    @ObservedObject private var favorites = FavoriteStore.shared
    @State private var showLogin = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if account.isLoggedIn {
                        HStack(spacing: 12) {
                            Image(systemName: "person.crop.circle.fill")
                                .font(.system(size: 42)).foregroundStyle(Color.accentColor)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(account.maskedPhone).font(.headline)
                                Text("已登录 · 云同步已开启").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 6)
                        Button("退出登录", role: .destructive) { account.logout() }
                    } else {
                        Button { showLogin = true } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "person.crop.circle.badge.plus")
                                    .font(.system(size: 42)).foregroundStyle(Color.accentColor)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text("登录 / 注册").font(.headline)
                                    Text("手机号 + 密码，服务端校验").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .padding(.vertical, 6)
                        }
                        .foregroundStyle(.primary)
                    }
                }

                Section("内容") {
                    NavigationLink { HistoryScreen() } label: {
                        Label("观看历史（\(history.records.count)）", systemImage: "clock.arrow.circlepath")
                    }
                    NavigationLink { FollowingTab() } label: {
                        Label("关注（\(favorites.items.count)）", systemImage: "heart")
                    }
                    Button("立即同步") {
                        Task {
                            await SyncService.shared.pull()
                            await SyncService.shared.push()
                        }
                    }
                }

                Section("关于") {
                    HStack { Text("版本"); Spacer(); Text("3.0").foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("我的")
            .sheet(isPresented: $showLogin) { LoginScreen() }
        }
    }
}
