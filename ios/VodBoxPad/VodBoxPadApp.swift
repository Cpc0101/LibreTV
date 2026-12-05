import SwiftUI
import AVFoundation
import VodBoxCore

@main
struct VodBoxPadApp: App {
    init() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .moviePlayback, options: [])
        try? session.setActive(true)
    }

    var body: some Scene {
        WindowGroup {
            PadRootView()
                .preferredColorScheme(.light)
        }
    }
}

enum PadRoute: Hashable {
    case vod(VODItem)
    case recommend(RecommendItem)
    case history
    case account
    case category(id: String, title: String)
}

struct PadRootView: View {
    @ObservedObject private var account = AccountStore.shared
    @ObservedObject private var favorites = FavoriteStore.shared

    @State private var route: PadRoute?
    @State private var keyword = ""
    @State private var results: [VODItem] = []
    @State private var loading = false
    @State private var sections: [RecommendService.Section] = []

    @State private var configured = ServerConfig.isConfigured

    var body: some View {
        Group {
            if configured {
                NavigationSplitView {
                    sidebar
                        .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 500)
                } detail: {
                    detail
                }
                .task {
                    await account.refresh()
                    await SourceStore.shared.refreshFromServer()
                    await loadRecommendIfNeeded()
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

    private var sidebar: some View {
        VStack(spacing: 0) {
            if account.isLoggedIn {
                searchBar
                Divider().opacity(0.3)
            }
            List(selection: $route) {
                if !account.isLoggedIn {
                    Section("账户") {
                        Button("登录 / 注册") { route = .account }
                            .foregroundStyle(Color.accentColor)
                        Text("登录后才能搜索、播放与同步").font(.caption2).foregroundStyle(.secondary)
                    }
                } else {
                    Section("搜索结果") {
                        if loading {
                            HStack { ProgressView(); Text("搜索中…").foregroundStyle(.secondary) }
                        } else if results.isEmpty {
                            Text(keyword.isEmpty ? "输入片名后回车" : "没有结果")
                                .foregroundStyle(.secondary)
                        } else {
                            ForEach(results) { item in
                                PosterRow(item: item).tag(PadRoute.vod(item))
                            }
                        }
                    }

                    if results.isEmpty && !sections.isEmpty {
                        ForEach(sections) { section in
                            Section(section.title) {
                                ForEach(section.items.prefix(RecommendService.homePreviewCount)) { item in
                                    RecommendCell(item: item).tag(PadRoute.recommend(item))
                                }
                                Label("更多", systemImage: "chevron.right")
                                    .tag(PadRoute.category(id: section.id, title: section.title))
                            }
                        }
                    }

                    Section("关注") {
                        if favorites.items.isEmpty {
                            Text("详情页点 ♥ 添加").foregroundStyle(.secondary).font(.footnote)
                        } else {
                            ForEach(favorites.items) { fav in
                                if let item = fav.asVODItem {
                                    PosterRow(item: item).tag(PadRoute.vod(item))
                                }
                            }
                        }
                    }

                    Section("我的") {
                        Label("账户", systemImage: "person.crop.circle").tag(PadRoute.account)
                        Label("观看历史", systemImage: "clock.arrow.circlepath").tag(PadRoute.history)
                    }
                }
            }
            .listStyle(.sidebar)
        }
    }

    @ViewBuilder
    private var detail: some View {
        switch route {
        case .vod(let item):
            NavigationStack { DetailScreen(item: item) }
        case .recommend(let item):
            NavigationStack { RecommendDetail(recommend: item) }
        case .history:
            NavigationStack { HistoryScreen() }
        case .category(let id, let title):
            NavigationStack {
                RecommendCategoryScreen(categoryID: id, title: title, token: account.token) { item in
                    keyword = item.title
                    runSearch()
                    route = nil
                }
            }
        case .account:
            NavigationStack { AccountPane() }
        case nil:
            if account.isLoggedIn {
                WelcomePane()
            } else {
                LoginGateView(title: "登录后开始使用", subtitle: "手机号 + 密码，服务端校验")
            }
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
        .padding(9)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 9))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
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
        guard account.isLoggedIn, sections.isEmpty else { return }
        let loaded = await RecommendService.load(token: AccountStore.shared.token)
        await MainActor.run { sections = loaded }
    }
}

struct RecommendCell: View {
    let item: RecommendItem

    var body: some View {
        HStack(spacing: 10) {
            AsyncImage(url: URL(string: item.cover)) { image in
                image.resizable().aspectRatio(contentMode: .fill)
            } placeholder: {
                Rectangle().fill(Color(.tertiarySystemBackground))
            }
            .frame(width: 34, height: 48)
            .clipShape(RoundedRectangle(cornerRadius: 4))

            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.callout).lineLimit(1)
                if !item.rating.isEmpty {
                    Text("★ \(item.rating)").font(.caption2).foregroundStyle(.orange)
                }
            }
            Spacer(minLength: 0)
        }
    }
}

/// iPad 上点推荐 → 直接搜同名片子
struct RecommendDetail: View {
    let recommend: RecommendItem
    @State private var results: [VODItem] = []
    @State private var loading = true

    var body: some View {
        Group {
            if loading {
                ProgressView("搜索片源…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if results.isEmpty {
                ContentUnavailableViewCompat(title: "没有找到片源",
                                             icon: "magnifyingglass",
                                             subtitle: "换一部试试")
            } else {
                List(results) { item in
                    NavigationLink { DetailScreen(item: item) } label: { PosterRow(item: item) }
                }
                .listStyle(.insetGrouped)
            }
        }
        .navigationTitle(recommend.title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            let found = await VODService.search(keyword: recommend.title, sources: SourceStore.shared.enabledSources)
            await MainActor.run { results = found; loading = false }
        }
    }
}

struct AccountPane: View {
    @ObservedObject private var account = AccountStore.shared
    @ObservedObject private var history = HistoryStore.shared
    @ObservedObject private var favorites = FavoriteStore.shared
    @State private var showLogin = false

    var body: some View {
        Form {
            Section {
                if account.isLoggedIn {
                    HStack(spacing: 14) {
                        Image(systemName: "person.crop.circle.fill")
                            .font(.system(size: 52)).foregroundStyle(Color.accentColor)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(account.maskedPhone).font(.title3).bold()
                            Text("已登录 · 云同步已开启").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 8)
                    Button("立即同步") {
                        Task {
                            await SyncService.shared.pull()
                            await SyncService.shared.push()
                        }
                    }
                    Button("退出登录", role: .destructive) { account.logout() }
                } else {
                    HStack(spacing: 14) {
                        Image(systemName: "person.crop.circle.badge.plus")
                            .font(.system(size: 52)).foregroundStyle(Color.accentColor)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("未登录").font(.title3).bold()
                            Text("手机号 + 密码，服务端校验").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 8)
                    Button("登录 / 注册") { showLogin = true }
                }
            }

            Section("统计") {
                HStack { Text("观看历史"); Spacer(); Text("\(history.records.count) 条").foregroundStyle(.secondary) }
                HStack { Text("关注"); Spacer(); Text("\(favorites.items.count) 部").foregroundStyle(.secondary) }
                HStack { Text("版本"); Spacer(); Text("3.0").foregroundStyle(.secondary) }
            }
        }
        .navigationTitle("我的")
        .sheet(isPresented: $showLogin) { LoginScreen() }
    }
}

struct WelcomePane: View {
    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "play.rectangle.on.rectangle")
                .font(.system(size: 68)).foregroundStyle(.secondary)
            Text("影视盒 HD").font(.largeTitle).bold()
            Text("左侧搜索片名 → 点结果 → 这里播放\n支持分屏、横竖屏、画中画与后台播放")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
