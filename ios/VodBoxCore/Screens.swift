import SwiftUI
import AVKit

// MARK: - 播放器

public struct PlayerView: UIViewControllerRepresentable {
    public let url: URL
    public var startAt: Double
    public var onProgress: ((Double, Double) -> Void)?

    public init(url: URL, startAt: Double = 0, onProgress: ((Double, Double) -> Void)? = nil) {
        self.url = url
        self.startAt = startAt
        self.onProgress = onProgress
    }

    public func makeCoordinator() -> Coordinator { Coordinator(onProgress: onProgress) }

    public func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        let player = AVPlayer(url: url)
        controller.player = player
        controller.showsPlaybackControls = true
        controller.allowsPictureInPicturePlayback = true
        controller.canStartPictureInPictureAutomaticallyFromInline = true
        controller.videoGravity = .resizeAspect

        if startAt > 1 {
            player.seek(to: CMTime(seconds: startAt, preferredTimescale: 600))
        }
        context.coordinator.attach(to: player)
        player.play()
        return controller
    }

    public func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        guard let current = controller.player?.currentItem?.asset as? AVURLAsset else { return }
        guard current.url != url else { return }
        let player = controller.player
        player?.replaceCurrentItem(with: AVPlayerItem(url: url))
        if startAt > 1 {
            player?.seek(to: CMTime(seconds: startAt, preferredTimescale: 600))
        }
        context.coordinator.attach(to: player)
        player?.play()
    }

    public final class Coordinator {
        private let onProgress: ((Double, Double) -> Void)?
        private var timeObserver: Any?
        private weak var player: AVPlayer?

        init(onProgress: ((Double, Double) -> Void)?) {
            self.onProgress = onProgress
        }

        func attach(to player: AVPlayer?) {
            guard let player else { return }
            if let old = timeObserver, let p = self.player {
                p.removeTimeObserver(old)
            }
            self.player = player
            timeObserver = player.addPeriodicTimeObserver(
                forInterval: CMTime(seconds: 5, preferredTimescale: 600),
                queue: .main
            ) { [weak self] time in
                guard let self, let item = player.currentItem else { return }
                let duration = item.duration.seconds
                self.onProgress?(time.seconds, duration.isFinite ? duration : 0)
            }
        }

        deinit {
            if let timeObserver, let player { player.removeTimeObserver(timeObserver) }
        }
    }
}

public struct FullScreenPlayer: View {
    public let episode: Episode
    public var startAt: Double
    public var onProgress: ((Double, Double) -> Void)?
    @Environment(\.dismiss) private var dismiss

    public init(episode: Episode, startAt: Double = 0, onProgress: ((Double, Double) -> Void)? = nil) {
        self.episode = episode
        self.startAt = startAt
        self.onProgress = onProgress
    }

    public var body: some View {
        ZStack(alignment: .topLeading) {
            Color.black.ignoresSafeArea()
            PlayerView(url: episode.url, startAt: startAt, onProgress: onProgress).ignoresSafeArea()
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .bold))
                    .padding(10)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .padding(.leading, 16)
            .padding(.top, 8)
        }
        .statusBarHidden(true)
    }
}

// MARK: - 海报行

public struct PosterRow: View {
    public let item: VODItem
    public var subtitleOverride: String?

    public init(item: VODItem, subtitleOverride: String? = nil) {
        self.item = item
        self.subtitleOverride = subtitleOverride
    }

    public var body: some View {
        HStack(spacing: 12) {
            AsyncImage(url: URL(string: item.pic)) { image in
                image.resizable().aspectRatio(contentMode: .fill)
            } placeholder: {
                Rectangle().fill(Color(.tertiarySystemBackground))
                    .overlay(Image(systemName: "film").foregroundStyle(.secondary))
            }
            .frame(width: 54, height: 76)
            .clipShape(RoundedRectangle(cornerRadius: 7))

            VStack(alignment: .leading, spacing: 4) {
                Text(item.name).font(.headline).lineLimit(1)
                Text(subtitleOverride ?? item.subtitle)
                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                Text(item.sourceName)
                    .font(.caption2)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(Color.accentColor.opacity(0.18), in: Capsule())
                    .foregroundStyle(Color.accentColor)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 3)
    }
}

// MARK: - 详情 / 播放页

public struct DetailScreen: View {
    public let item: VODItem

    @ObservedObject private var favorites = FavoriteStore.shared
    @ObservedObject private var history = HistoryStore.shared
    @ObservedObject private var account = AccountStore.shared
    @State private var showLogin = false
    @State private var currentIndex: Int = 0
    @State private var showFull = false
    @State private var startAt: Double = 0
    @State private var didRestore = false

    public init(item: VODItem) {
        self.item = item
    }

    public var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width > 700
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    playerArea(wide: wide)
                    header
                    episodeGrid(wide: wide)
                }
                .padding(wide ? 24 : 12)
            }
        }
        .navigationTitle(item.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    favorites.toggle(item: item)
                } label: {
                    Image(systemName: favorites.isFavorite(item.name) ? "heart.fill" : "heart")
                        .foregroundStyle(favorites.isFavorite(item.name) ? .red : .primary)
                }
            }
        }
        .sheet(isPresented: $showLogin) { LoginScreen() }
        .fullScreenCover(isPresented: $showFull) {
            if item.episodes.indices.contains(currentIndex) {
                FullScreenPlayer(episode: item.episodes[currentIndex],
                                 startAt: startAt,
                                 onProgress: saveProgress)
            }
        }
        .onAppear(perform: restore)
        .onChange(of: currentIndex) { _ in
            startAt = 0
            saveProgress(0, 0)
        }
    }

    private var currentEpisode: Episode? {
        item.episodes.indices.contains(currentIndex) ? item.episodes[currentIndex] : item.episodes.first
    }

    private func restore() {
        guard !didRestore else { return }
        didRestore = true
        if let record = history.records.first(where: { $0.name == item.name }),
           item.episodes.indices.contains(record.lastEpisodeIndex) {
            currentIndex = record.lastEpisodeIndex
            startAt = record.progress
        }
    }

    private func saveProgress(_ time: Double, _ duration: Double) {
        // 只在有实际进度时写入，避免切集时把进度清零
        let record = history.records.first(where: { $0.name == item.name })
        let merged = (time > 1 || duration > 1) ? time : (record?.progress ?? 0)
        history.record(item: item, episodeIndex: currentIndex,
                       progress: merged, duration: duration > 0 ? duration : (record?.duration ?? 0))
    }

    @ViewBuilder
    private func playerArea(wide: Bool) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 12).fill(Color.black)
            if !account.isLoggedIn {
                VStack(spacing: 12) {
                    Image(systemName: "lock.fill").font(.system(size: 30)).foregroundStyle(.white.opacity(0.7))
                    Text("登录后才能播放").font(.headline).foregroundStyle(.white)
                    Button("去登录") { showLogin = true }
                        .buttonStyle(.borderedProminent)
                }
            } else if let ep = currentEpisode {
                PlayerView(url: ep.url, startAt: startAt, onProgress: saveProgress)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Button { showFull = true } label: {
                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                                .padding(8)
                                .background(.ultraThinMaterial, in: Circle())
                        }
                        .padding(10)
                    }
                }
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: wide ? 640 : .infinity)
        .aspectRatio(16.0 / 9.0, contentMode: .fit)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(item.name).font(.title2).bold()
            Text(item.subtitle).font(.subheadline).foregroundStyle(.secondary)
            HStack(spacing: 8) {
                Label(item.sourceName, systemImage: "antenna.radiowaves.left.and.radiowaves.right")
                    .font(.caption2)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Color.accentColor.opacity(0.18), in: Capsule())
                    .foregroundStyle(Color.accentColor)

                if let record = history.records.first(where: { $0.name == item.name }) {
                    Text("看到 \(record.progressText)")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private func episodeGrid(wide: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("选集（\(item.episodes.count)）").font(.headline)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: wide ? 96 : 78), spacing: 8)],
                      alignment: .leading, spacing: 8) {
                ForEach(Array(item.episodes.enumerated()), id: \.element.id) { index, ep in
                    Button {
                        currentIndex = index
                    } label: {
                        Text(ep.name)
                            .font(.system(size: 13, weight: currentIndex == index ? .bold : .regular))
                            .lineLimit(1)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(currentIndex == index ? Color.accentColor : Color(.secondarySystemBackground),
                                        in: RoundedRectangle(cornerRadius: 8))
                            .foregroundStyle(currentIndex == index ? Color.white : Color.primary)
                    }
                }
            }
        }
    }
}

// MARK: - 登录

public struct LoginScreen: View {
    @ObservedObject private var account = AccountStore.shared
    @Environment(\.dismiss) private var dismiss

    @State private var phone = ""
    @State private var password = ""
    @State private var isRegister = false
    @State private var serverURL = ServerConfig.baseURL
    @State private var showServer = false

    public init() {}

    public var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("手机号", text: $phone)
                        .keyboardType(.numberPad)
                        .textContentType(.telephoneNumber)
                    SecureField("密码（至少 6 位）", text: $password)
                        .textContentType(.password)
                } header: {
                    Text(isRegister ? "注册新账户" : "手机号登录")
                } footer: {
                    if let error = account.lastError {
                        Text(error).foregroundStyle(.red)
                    } else {
                        Text("密码由服务器校验，令牌保存在本机 Keychain。")
                    }
                }

                Section {
                    if account.busy {
                        HStack { Spacer(); ProgressView(); Spacer() }
                    } else {
                        Button(isRegister ? "注册并登录" : "登录") {
                            let register = isRegister
                            Task {
                                let ok = register
                                ? await account.register(phone: phone, password: password)
                                : await account.login(phone: phone, password: password)
                                if ok { dismiss() }
                            }
                        }
                        .frame(maxWidth: .infinity)

                        Button(isRegister ? "已有账户，去登录" : "没有账户，去注册") {
                            account.clearError()
                            isRegister.toggle()
                        }
                        .frame(maxWidth: .infinity)
                    }
                }

                Section {
                    DisclosureGroup("服务器地址", isExpanded: $showServer) {
                        TextField("http://example.com", text: $serverURL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                        Button("保存地址") {
                            ServerConfig.baseURL = serverURL
                            account.clearError()
                        }
                    }
                } footer: {
                    Text(ServerConfig.baseURL.isEmpty ? "尚未设置服务器地址" : "当前：\(ServerConfig.baseURL)")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("登录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("取消") { dismiss() }
                }
            }
            .onAppear { account.clearError() }
        }
    }
}

// MARK: - 历史记录

public struct HistoryScreen: View {
    @ObservedObject private var history = HistoryStore.shared

    public init() {}

    public var body: some View {
        Group {
            if history.records.isEmpty {
                ContentUnavailableViewCompat(title: "还没有观看记录",
                                             icon: "clock.arrow.circlepath",
                                             subtitle: "搜一部剧，播一下就会出现在这里")
            } else {
                List {
                    ForEach(history.records) { record in
                        if let item = record.asVODItem {
                            NavigationLink {
                                DetailScreen(item: item)
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    PosterRow(item: item, subtitleOverride: record.progressText)
                                    if record.percent > 0.01 {
                                        ProgressView(value: record.percent)
                                            .tint(.accentColor)
                                    }
                                }
                            }
                        }
                    }
                    .onDelete { indexSet in
                        for i in indexSet { history.remove(id: history.records[i].id) }
                    }
                }
                .listStyle(.plain)
            }
        }
        .navigationTitle("观看历史")
        .toolbar {
            if !history.records.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("清空", role: .destructive) { history.clear() }
                }
            }
        }
    }
}

// MARK: - 播放源（服务端下发）

public struct SourceSettingsScreen: View {
    @ObservedObject private var store = SourceStore.shared

    public init() {}

    public var body: some View {
        List {
            Section {
                if store.sources.isEmpty {
                    if store.loading {
                        HStack { ProgressView(); Text("正在从服务端拉取…").foregroundStyle(.secondary) }
                    } else {
                        Text(store.lastError ?? "服务端没有下发点播源")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                } else {
                    ForEach($store.sources) { $source in
                        Toggle(isOn: $source.enabled) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(source.name)
                                Text(source.api).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                    }
                }
            } header: {
                Text("点播源（\(store.enabledSources.count)/\(store.sources.count) 启用）")
            } footer: {
                Text("点播源由服务端 DEFAULT_SOURCES 环境变量下发，客户端不内置任何地址。这里只控制本机是否参与搜索。")
            }

            Section {
                Button {
                    Task { await store.refreshFromServer() }
                } label: {
                    Label("从服务端刷新", systemImage: "arrow.clockwise")
                }
            } footer: {
                if let error = store.lastError, !store.sources.isEmpty {
                    Text(error).foregroundStyle(.orange)
                }
            }
        }
        .navigationTitle("播放源")
        .task {
            if store.sources.isEmpty { await store.refreshFromServer() }
        }
    }
}

// MARK: - 首次启动：填写服务端地址

public struct ServerSetupView: View {
    public var onConfigured: () -> Void

    @State private var value = ""
    @State private var checking = false
    @State private var error: String?

    public init(onConfigured: @escaping () -> Void) {
        self.onConfigured = onConfigured
    }

    public var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image(systemName: "server.rack").font(.system(size: 56)).foregroundStyle(Color.accentColor)
            Text("连接你的 LibreTV").font(.title2).bold()
            Text("填写你部署的 LibreTV 地址，登录、点播源、收藏与历史都从这个服务端来")
                .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)

            TextField("https://your-domain.com", text: $value)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .padding(12)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                .padding(.horizontal, 24)

            if let error {
                Text(error).font(.footnote).foregroundStyle(.red)
            }

            Button {
                Task { await connect() }
            } label: {
                HStack {
                    if checking { ProgressView().tint(.white) }
                    Text(checking ? "连接中…" : "连接")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(checking || value.trimmingCharacters(in: .whitespaces).isEmpty)
            .padding(.horizontal, 24)
            Spacer()
        }
        .padding()
    }

    private func connect() async {
        checking = true
        error = nil
        defer { Task { @MainActor in checking = false } }

        var candidate = value.trimmingCharacters(in: .whitespacesAndNewlines)
        while candidate.hasSuffix("/") { candidate.removeLast() }
        guard URLComponents(string: candidate)?.host != nil else {
            error = "地址不合法，需要带 http:// 或 https://"
            return
        }

        let previous = ServerConfig.baseURL
        ServerConfig.baseURL = candidate
        do {
            let status = try await APIClient.send(path: "/api/status")
            guard status["version"] != nil || status["passwordRequired"] != nil else {
                throw APIError.server("这个地址看起来不是 LibreTV")
            }
            await MainActor.run { onConfigured() }
        } catch {
            ServerConfig.baseURL = previous
            await MainActor.run { self.error = error.localizedDescription }
        }
    }
}

// MARK: - 空状态（兼容 iOS 16）

public struct ContentUnavailableViewCompat: View {
    let title: String
    let icon: String
    let subtitle: String

    public init(title: String, icon: String, subtitle: String) {
        self.title = title
        self.icon = icon
        self.subtitle = subtitle
    }

    public var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon).font(.system(size: 42)).foregroundStyle(.secondary)
            Text(title).font(.headline)
            Text(subtitle).font(.footnote).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}


// MARK: - 首页推荐位

public struct RecommendRail: View {
    public let section: RecommendService.Section
    public let onTap: (RecommendItem) -> Void

    public init(section: RecommendService.Section, onTap: @escaping (RecommendItem) -> Void) {
        self.section = section
        self.onTap = onTap
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(section.title).font(.headline).padding(.horizontal, 16)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(section.items) { item in
                        Button { onTap(item) } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                AsyncImage(url: URL(string: item.cover)) { image in
                                    image.resizable().aspectRatio(contentMode: .fill)
                                } placeholder: {
                                    Rectangle().fill(Color(.tertiarySystemBackground))
                                }
                                .frame(width: 104, height: 148)
                                .clipShape(RoundedRectangle(cornerRadius: 8))

                                Text(item.title)
                                    .font(.caption)
                                    .lineLimit(1)
                                    .frame(width: 104, alignment: .leading)
                                if !item.rating.isEmpty {
                                    Text("★ \(item.rating)")
                                        .font(.caption2)
                                        .foregroundStyle(.orange)
                                }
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

public struct LoginGateView: View {
    public let title: String
    public let subtitle: String
    @State private var showLogin = false

    public init(title: String = "登录后开始使用", subtitle: String = "搜索、播放、收藏都需要登录") {
        self.title = title
        self.subtitle = subtitle
    }

    public var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "person.badge.key").font(.system(size: 52)).foregroundStyle(.secondary)
            Text(title).font(.title3).bold()
            Text(subtitle).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button("登录 / 注册") { showLogin = true }
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding()
        .sheet(isPresented: $showLogin) { LoginScreen() }
    }
}

// MARK: - 服务器设置

public struct ServerSettingsScreen: View {
    @State private var value = ServerConfig.baseURL
    @State private var saved = false

    public init() {}

    public var body: some View {
        Form {
            Section {
                TextField("http://example.com:8080", text: $value)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                Button("保存") {
                    ServerConfig.baseURL = value
                    value = ServerConfig.baseURL
                    saved = true
                }
                Button("恢复默认地址") {
                    UserDefaults.standard.removeObject(forKey: "server.baseURL")
                    value = ServerConfig.baseURL
                }
            } header: {
                Text("LibreTV 服务端地址")
            } footer: {
                Text("登录、收藏与历史同步、首页推荐都走这个地址。必须是你能访问到的 LibreTV 部署。")
            }

            Section("当前生效") {
                Text(ServerConfig.baseURL).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .navigationTitle("服务器")
        .alert("已保存", isPresented: $saved) {
            Button("好", role: .cancel) {}
        }
    }
}
