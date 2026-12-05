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
    @State private var sections: [RecommendService.Section] = []
    @State private var loadingRecommend = false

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
            .navigationDestination(for: RecommendCategoryLink.self) { link in
                RecommendCategoryScreen(
                    categoryID: link.id,
                    title: link.title,
                    token: account.token
                ) { item in
                    keyword = item.title
                    runSearch()
                }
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
        } else if !sections.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if !keyword.isEmpty {
                        Text("没搜到「\(keyword)」，换一部试试")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 16)
                    }
                    ForEach(sections) { section in
                        RecommendRail(section: section) { item in
                            keyword = item.title
                            runSearch()
                        }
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
        guard account.isLoggedIn, sections.isEmpty, !loadingRecommend else { return }
        loadingRecommend = true
        let loaded = await RecommendService.load(token: AccountStore.shared.token)
        await MainActor.run {
            sections = loaded
            loadingRecommend = false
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
