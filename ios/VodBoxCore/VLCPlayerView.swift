import SwiftUI
import MobileVLCKit

/// 一路 MobileVLCKit。详情页内嵌和全屏不会同时挂上这个视图。
public struct PlayerView: UIViewControllerRepresentable {
    public let url: URL
    public var startAt: Double
    public var onProgress: ((Double, Double) -> Void)?
    public var onFullscreen: (() -> Void)?

    public init(url: URL, startAt: Double = 0, onProgress: ((Double, Double) -> Void)? = nil, onFullscreen: (() -> Void)? = nil) {
        self.url = url
        self.startAt = startAt
        self.onProgress = onProgress
        self.onFullscreen = onFullscreen
    }

    public func makeUIViewController(context: Context) -> VLCPlayerController {
        let controller = VLCPlayerController()
        controller.onProgress = onProgress
        controller.onFullscreen = onFullscreen
        controller.play(url: url, startAt: startAt)
        return controller
    }

    public func updateUIViewController(_ controller: VLCPlayerController, context: Context) {
        controller.onProgress = onProgress
        controller.onFullscreen = onFullscreen
        guard controller.currentURL != url else { return }
        controller.play(url: url, startAt: startAt)
    }
}

public final class VLCPlayerController: UIViewController, VLCMediaPlayerDelegate {
    public var onProgress: ((Double, Double) -> Void)?
    public var onFullscreen: (() -> Void)? {
        didSet { fullscreenButton.isHidden = onFullscreen == nil }
    }
    public private(set) var currentURL: URL?

    private let player = VLCMediaPlayer()
    private let videoView = UIView()
    private let gradientView = GradientBar()
    private let playButton = UIButton(type: .system)
    private let fullscreenButton = UIButton(type: .system)
    private let slider = UISlider()
    private let timeLabel = UILabel()
    private let durationLabel = UILabel()
    private var pendingStart: Double = 0
    private var didSeek = false
    private var scrubbing = false
    private var lastProgressReport: TimeInterval = 0

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        videoView.backgroundColor = .black
        videoView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(videoView)

        gradientView.translatesAutoresizingMaskIntoConstraints = false
        gradientView.isUserInteractionEnabled = false
        view.addSubview(gradientView)

        let bar = UIStackView(arrangedSubviews: [playButton, timeLabel, slider, durationLabel, fullscreenButton])
        bar.axis = .horizontal
        bar.alignment = .center
        bar.spacing = 8
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)

        playButton.tintColor = .white
        playButton.setImage(UIImage(systemName: "pause.fill"), for: .normal)
        playButton.addTarget(self, action: #selector(togglePlayback), for: .touchUpInside)
        playButton.widthAnchor.constraint(equalToConstant: 44).isActive = true
        playButton.heightAnchor.constraint(equalToConstant: 44).isActive = true

        fullscreenButton.tintColor = .white
        fullscreenButton.setImage(UIImage(systemName: "arrow.up.left.and.arrow.down.right"), for: .normal)
        fullscreenButton.addTarget(self, action: #selector(openFullscreen), for: .touchUpInside)
        fullscreenButton.widthAnchor.constraint(equalToConstant: 44).isActive = true
        fullscreenButton.heightAnchor.constraint(equalToConstant: 44).isActive = true
        fullscreenButton.isHidden = onFullscreen == nil

        slider.minimumTrackTintColor = .white
        slider.maximumTrackTintColor = UIColor.white.withAlphaComponent(0.35)
        slider.addTarget(self, action: #selector(scrubBegan), for: .touchDown)
        slider.addTarget(self, action: #selector(scrubEnded), for: [.touchUpInside, .touchUpOutside, .touchCancel])

        for label in [timeLabel, durationLabel] {
            label.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
            label.textColor = .white
            label.text = "00:00"
            label.setContentHuggingPriority(.required, for: .horizontal)
        }

        NSLayoutConstraint.activate([
            videoView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            videoView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            videoView.topAnchor.constraint(equalTo: view.topAnchor),
            videoView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            gradientView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            gradientView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            gradientView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            gradientView.heightAnchor.constraint(equalToConstant: 72),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 8),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -8),
            bar.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -4),
        ])

        player.delegate = self
        player.drawable = videoView
    }

    public func play(url: URL, startAt: Double) {
        if !isViewLoaded { loadViewIfNeeded() }
        stopPlayback()
        currentURL = url
        pendingStart = startAt
        didSeek = startAt <= 1
        let media = VLCMedia(url: url)
        media.addOption(":network-caching=1500")
        player.media = media
        player.play()
        playButton.setImage(UIImage(systemName: "pause.fill"), for: .normal)
    }

    public override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        stopPlayback()
    }

    deinit {
        player.delegate = nil
        player.stop()
    }

    public func mediaPlayerStateChanged(_ aNotification: Notification) {
        guard !didSeek, pendingStart > 1, player.isPlaying else { return }
        didSeek = true
        player.time = VLCTime(int: Int32(pendingStart * 1000))
    }

    public func mediaPlayerTimeChanged(_ aNotification: Notification) {
        let current = Double(player.time.intValue) / 1000
        let duration = max(0, Double(player.media?.length.intValue ?? 0) / 1000)
        if !scrubbing, duration > 0 {
            slider.value = Float(min(max(current / duration, 0), 1))
        }
        timeLabel.text = Self.clock(current)
        durationLabel.text = Self.clock(duration)
        let now = Date().timeIntervalSinceReferenceDate
        if now - lastProgressReport >= 5 {
            lastProgressReport = now
            onProgress?(current, duration)
        }
    }

    @objc private func openFullscreen() {
        onFullscreen?()
    }

    @objc private func togglePlayback() {
        if player.isPlaying {
            player.pause()
            playButton.setImage(UIImage(systemName: "play.fill"), for: .normal)
        } else {
            player.play()
            playButton.setImage(UIImage(systemName: "pause.fill"), for: .normal)
        }
    }

    @objc private func scrubBegan() {
        scrubbing = true
    }

    @objc private func scrubEnded() {
        scrubbing = false
        let duration = Double(player.media?.length.intValue ?? 0) / 1000
        guard duration > 0 else { return }
        player.time = VLCTime(int: Int32(Double(slider.value) * duration * 1000))
    }

    private func stopPlayback() {
        if player.media != nil {
            player.stop()
        }
    }

    private final class GradientBar: UIView {
        override class var layerClass: AnyClass { CAGradientLayer.self }
        override func layoutSubviews() {
            super.layoutSubviews()
            guard let layer = layer as? CAGradientLayer else { return }
            layer.colors = [UIColor.clear.cgColor, UIColor.black.withAlphaComponent(0.72).cgColor]
            layer.locations = [0, 1]
        }
    }

    private static func clock(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds > 0 else { return "00:00" }
        let total = Int(seconds)
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}
