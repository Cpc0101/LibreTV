import SwiftUI
import VodBoxCore

@main
struct VodBoxApp: App {
    var body: some Scene {
        WindowGroup {
            RootTabView()
                .preferredColorScheme(.dark)
        }
    }
}

struct RootTabView: View {
    var body: some View {
        TabView {
            SearchTab()
                .tabItem { Label("搜索", systemImage: "magnifyingglass") }
            FollowingTab()
                .tabItem { Label("关注", systemImage: "heart") }
            MineTab()
                .tabItem { Label("我的", systemImage: "person.crop.circle") }
        }
        .tint(.accentColor)
    }
}

// MARK: - 搜索

struct SearchTab: View {
    @State private var keyword = ""
    @State private var results: [VODItem] = []
    @State private var loading = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                searchBar
                Divider().opacity(0.3)
                content
            }
            .navigationTitle("影视盒")
            .navigationDestination(for: VODItem.self) { item in
                DetailScreen(item: item)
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
            }
        }
        .padding(10)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private var content: some View {
        if loading {
            VStack(spacing: 10) { ProgressView(); Text("搜索中…").foregroundStyle(.secondary) }
                .padding(.top, 50)
            Spacer()
        } else if results.isEmpty {
            VStack(spacing: 10) {
                Image(systemName: "popcorn").font(.system(size: 40)).foregroundStyle(.secondary)
                Text(keyword.isEmpty ? "输入片名开始搜索" : "没有找到，换个片名试试")
                    .foregroundStyle(.secondary)
            }
            .padding(.top, 60)
            Spacer()
        } else {
            List(results) { item in
                NavigationLink(value: item) {
                    PosterRow(item: item)
                }
            }
            .listStyle(.plain)
        }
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

// MARK: - 关注

struct FollowingTab: View {
    @ObservedObject private var favorites = FavoriteStore.shared

    var body: some View {
        NavigationStack {
            Group {
                if favorites.items.isEmpty {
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
                                Text("已登录").font(.caption).foregroundStyle(.secondary)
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
                                    Text("手机号 + 密码，数据只存本机").font(.caption).foregroundStyle(.secondary)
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
                    NavigationLink { SourceSettingsScreen() } label: {
                        Label("播放源", systemImage: "antenna.radiowaves.left.and.radiowaves.right")
                    }
                }

                Section("关于") {
                    HStack {
                        Text("版本")
                        Spacer()
                        Text("2.0").foregroundStyle(.secondary)
                    }
                    HStack {
                        Text("片源")
                        Spacer()
                        Text("\(SourceStore.shared.sources.count) 个采集站").foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("我的")
            .sheet(isPresented: $showLogin) { LoginScreen() }
        }
    }
}
