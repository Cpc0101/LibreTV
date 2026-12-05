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
        controller.allowsPictureInPicturePlayback = false
        controller.canStartPictureInPictureAutomaticallyFromInline = false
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
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .bold))
                        .frame(width: 36, height: 36)
                        .background(.ultraThinMaterial, in: Circle())
                }
                .accessibilityLabel("关闭")
                Text(episode.name)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.black)

            PlayerView(url: episode.url, startAt: startAt, onProgress: onProgress)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(.black)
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
                Text(item.name).font(.headline).lineLimit(2)
                Text(subtitleOverride ?? item.subtitle)
                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                Text(item.sourceName)
                    .font(.caption2)
                    .lineLimit(1)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(Color.accentColor.opacity(0.18), in: Capsule())
                    .foregroundStyle(Color.accentColor)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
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

    @Environment(\.horizontalSizeClass) private var sizeClass

    private var wide: Bool { sizeClass == .regular }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                playerArea
                header
                episodeGrid
            }
            .padding(.horizontal, wide ? 24 : 16)
            .padding(.top, 8)
            .padding(.bottom, 28)
            .frame(maxWidth: wide ? 720 : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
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
    private var playerArea: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack {
                RoundedRectangle(cornerRadius: 12).fill(Color.black)
                if !account.isLoggedIn {
                    VStack(spacing: 12) {
                        Image(systemName: "lock.fill").font(.system(size: 30)).foregroundStyle(.white.opacity(0.7))
                        Text("登录后才能播放").font(.headline).foregroundStyle(.white)
                        Button("去登录") { showLogin = true }
                            .buttonStyle(.borderedProminent)
                    }
                } else if !account.memberActive {
                    VStack(spacing: 12) {
                        Image(systemName: "lock.fill").font(.system(size: 30)).foregroundStyle(.white.opacity(0.7))
                        Text("会员已到期").font(.headline).foregroundStyle(.white)
                        Text("年费 \(account.yearlyPriceYuan) 元，\(account.yearlyDays) 天")
                            .font(.footnote)
                            .foregroundStyle(.white.opacity(0.8))
                    }
                } else if showFull {
                    RoundedRectangle(cornerRadius: 12).fill(Color.black)
                    Text("正在全屏播放")
                        .font(.footnote)
                        .foregroundStyle(.white.opacity(0.8))
                } else if let ep = currentEpisode {
                    PlayerView(url: ep.url, startAt: startAt, onProgress: saveProgress)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .id(ep.url)
                } else {
                    ProgressView()
                }
            }
            .aspectRatio(16.0 / 9.0, contentMode: .fit)

            if account.isLoggedIn, account.memberActive, currentEpisode != nil {
                Button { showFull = true } label: {
                    Label("全屏播放", systemImage: "arrow.up.left.and.arrow.down.right")
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.bordered)
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(item.name).font(.title2).bold()
            Text(item.subtitle).font(.subheadline).foregroundStyle(.secondary)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { sourceBadge; progressLabel }
                VStack(alignment: .leading, spacing: 6) { sourceBadge; progressLabel }
            }
        }
    }

    private var sourceBadge: some View {
        Label(item.sourceName, systemImage: "antenna.radiowaves.left.and.radiowaves.right")
            .font(.caption2)
            .lineLimit(1)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(Color.accentColor.opacity(0.18), in: Capsule())
            .foregroundStyle(Color.accentColor)
    }

    @ViewBuilder
    private var progressLabel: some View {
        if let record = history.records.first(where: { $0.name == item.name }) {
            Text("看到 \(record.progressText)")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(2)
        }
    }

    private var episodeGrid: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("选集（\(item.episodes.count)）").font(.headline)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: wide ? 120 : 104), spacing: 8)],
                      alignment: .leading, spacing: 8) {
                ForEach(Array(item.episodes.enumerated()), id: \.element.id) { index, ep in
                    Button {
                        currentIndex = index
                    } label: {
                        Text(ep.name)
                            .font(.system(size: 13, weight: currentIndex == index ? .bold : .regular))
                            .lineLimit(2)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .padding(.horizontal, 6)
                            .background(currentIndex == index ? Color.accentColor : Color(.secondarySystemBackground),
                                        in: RoundedRectangle(cornerRadius: 8))
                            .foregroundStyle(currentIndex == index ? Color.white : Color.primary)
                    }
                    .buttonStyle(.plain)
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

    public init() {}

    private var canSubmit: Bool {
        let digits = AccountStore.nationalMobile(phone)
        return digits.count == 11 && digits.hasPrefix("1") && password.count >= 6 && !account.busy
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(isRegister ? "注册一个账号" : "用手机号登录")
                        .font(.title2.bold())
                    Text("11 位手机号，密码至少 6 位。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    TextField("11 位手机号", text: $phone)
                        .keyboardType(.numberPad)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(12)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                    SecureField("密码，至少 6 位", text: $password)
                        .textContentType(isRegister ? .newPassword : .password)
                        .submitLabel(.go)
                        .onSubmit { submit() }
                        .padding(12)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10))
                    if let error = account.lastError {
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(.red)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(20)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 10) {
                    Button { submit() } label: {
                        Text(isRegister ? "注册并登录" : "登录")
                            .frame(maxWidth: .infinity, minHeight: 48)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(!canSubmit)
                    Button {
                        account.clearError()
                        isRegister.toggle()
                    } label: {
                        Text(isRegister ? "已有账户，去登录" : "没有账户，去注册")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 8)
                .background(.bar)
            }
            .navigationTitle(isRegister ? "注册" : "登录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
            }
            .onAppear { account.clearError() }
        }
    }

    private func submit() {
        let register = isRegister
        let rawPhone = phone
        let rawPassword = password
        Task {
            let ok = register
                ? await account.register(phone: rawPhone, password: rawPassword)
                : await account.login(phone: rawPhone, password: rawPassword)
            if ok { dismiss() }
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

public struct RecommendCategoryLink: Hashable {
    public let id: String
    public let title: String

    public init(id: String, title: String) {
        self.id = id
        self.title = title
    }
}

public struct RecommendRail: View {
    public let section: RecommendService.Section
    public let onTap: (RecommendItem) -> Void

    public init(section: RecommendService.Section, onTap: @escaping (RecommendItem) -> Void) {
        self.section = section
        self.onTap = onTap
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(section.title)
                    .font(.headline)
                    .lineLimit(1)
                Spacer(minLength: 8)
                NavigationLink(value: RecommendCategoryLink(id: section.id, title: section.title)) {
                    Text("更多").font(.subheadline)
                }
            }
            .padding(.horizontal, 16)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 12) {
                    ForEach(section.items.prefix(RecommendService.homePreviewCount)) { item in
                        Button { onTap(item) } label: {
                            RecommendPoster(item: item)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
            }
        }
    }
}

public struct RecommendPoster: View {
    public let item: RecommendItem

    public init(item: RecommendItem) { self.item = item }

    public var body: some View {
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
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(width: 104, height: 34, alignment: .topLeading)
            if !item.rating.isEmpty {
                Text("★ \(item.rating)")
                    .font(.caption2)
                    .foregroundStyle(.orange)
            }
        }
    }
}

/// 点进某一类之后才请求这一榜的其余条目。
public struct RecommendCategoryScreen: View {
    public let categoryID: String
    public let title: String
    public let token: String?
    public let onPick: (RecommendItem) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var items: [RecommendItem] = []
    @State private var loading = true
    @State private var failed = false

    public init(categoryID: String, title: String, token: String?, onPick: @escaping (RecommendItem) -> Void) {
        self.categoryID = categoryID
        self.title = title
        self.token = token
        self.onPick = onPick
    }

    public var body: some View {
        Group {
            if loading {
                ProgressView("加载\(title)…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if items.isEmpty {
                ContentUnavailableViewCompat(
                    title: failed ? "这一榜没加载出来" : "这一榜是空的",
                    icon: "film",
                    subtitle: failed ? "检查网络后再打开一次" : "换一个分类看看"
                )
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 12)], spacing: 16) {
                        ForEach(items) { item in
                            Button {
                                onPick(item)
                                dismiss()
                            } label: {
                                RecommendPoster(item: item)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(16)
                }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            let loaded = await RecommendService.loadCategory(id: categoryID, token: token)
            items = loaded
            failed = loaded.isEmpty
            loading = false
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

