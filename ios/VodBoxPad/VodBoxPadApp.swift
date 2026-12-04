import SwiftUI
import VodBoxCore

@main
struct VodBoxPadApp: App {
    var body: some Scene {
        WindowGroup {
            PadRootView()
                .preferredColorScheme(.dark)
        }
    }
}

enum PadRoute: Hashable {
    case vod(VODItem)
    case history
    case sources
    case account
}

struct PadRootView: View {
    @State private var route: PadRoute?
    @State private var keyword = ""
    @State private var results: [VODItem] = []
    @State private var loading = false
    @ObservedObject private var favorites = FavoriteStore.shared

    var body: some View {
        NavigationSplitView {
            VStack(spacing: 0) {
                searchBar
                List(selection: $route) {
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
                        Label("播放源", systemImage: "antenna.radiowaves.left.and.radiowaves.right")
                            .tag(PadRoute.sources)
                    }
                }
                .listStyle(.sidebar)
            }
            .navigationSplitViewColumnWidth(min: 320, ideal: 360, max: 460)
        } detail: {
            detail
        }
    }

    @ViewBuilder
    private var detail: some View {
        switch route {
        case .vod(let item):
            NavigationStack { DetailScreen(item: item) }
        case .history:
            NavigationStack { HistoryScreen() }
        case .sources:
            NavigationStack { SourceSettingsScreen() }
        case .account:
            NavigationStack { AccountPane() }
        case nil:
            WelcomePane()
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
            }
        }
        .padding(9)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 9))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private func runSearch() {
        let text = keyword.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !loading else { return }
        loading = true
        Task {
            let found = await VODService.search(keyword: text, sources: SourceStore.shared.enabledSources)
            await MainActor.run {
                results = found
                loading = false
            }
        }
    }
}

struct AccountPane: View {
    @ObservedObject private var account = AccountStore.shared
    @ObservedObject private var history = HistoryStore.shared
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
                            Text("已登录").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 8)
                    Button("退出登录", role: .destructive) { account.logout() }
                } else {
                    HStack(spacing: 14) {
                        Image(systemName: "person.crop.circle.badge.plus")
                            .font(.system(size: 52)).foregroundStyle(Color.accentColor)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("未登录").font(.title3).bold()
                            Text("手机号 + 密码，数据只存本机").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 8)
                    Button("登录 / 注册") { showLogin = true }
                }
            }

            Section("统计") {
                HStack { Text("观看历史"); Spacer(); Text("\(history.records.count) 条").foregroundStyle(.secondary) }
                HStack { Text("播放源"); Spacer(); Text("\(SourceStore.shared.sources.count) 个").foregroundStyle(.secondary) }
                HStack { Text("版本"); Spacer(); Text("2.0").foregroundStyle(.secondary) }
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
            Text("左侧搜索片名 → 点结果 → 这里播放\n支持分屏、横竖屏、画中画")
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
