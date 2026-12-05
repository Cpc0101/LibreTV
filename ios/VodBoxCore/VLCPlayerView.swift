import SwiftUI
import MobileVLCKit

/// 一路 MobileVLCKit。详情页内嵌和全屏不会同时挂上这个视图。
public struct PlayerView: UIViewControllerRepresentable {
    public let url: URL
    public var startAt: Double
    public var onProgress: ((Double, Double) -> Void)?

    public init(url: URL, startAt: Double = 0, onProgress: ((Double, Double) -> Void)? = nil) {
        self.url = url
        self.startAt = startAt
        self.onProgress = onProgress
    }

    public func makeUIViewController(context: Context) -> VLCPlayerController {
        let controller = VLCPlayerController()
        controller.onProgress = onProgress
        controller.play(url: url, startAt: startAt)
        return controller
    }

    public func updateUIViewController(_ controller: VLCPlayerController, context: Context) {
        controller.onProgress = onProgress
        guard controller.currentURL != url else { return }
        controller.play(url: url, startAt: startAt)
    }
}

public final class VLCPlayerController: UIViewController, VLCMediaPlayerDelegate {
    public var onProgress: ((Double, Double) -> Void)?
    public private(set) var currentURL: URL?

    private let player = VLCMediaPlayer()
    private let videoView = UIView()
    private let playButton = UIButton(type: .system)
    private let slider = UISlider()
    private let timeLabel = UILabel()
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

        let bar = UIStackView(arrangedSubviews: [playButton, slider, timeLabel])
        bar.axis = .horizontal
        bar.alignment = .center
        bar.spacing = 8
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.isLayoutMarginsRelativeArrangement = true
        bar.layoutMargins = UIEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        bar.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        view.addSubview(bar)

        playButton.tintColor = .white
        playButton.setImage(UIImage(systemName: "pause.fill"), for: .normal)
        playButton.addTarget(self, action: #selector(togglePlayback), for: .touchUpInside)
        playButton.widthAnchor.constraint(equalToConstant: 44).isActive = true
        playButton.heightAnchor.constraint(equalToConstant: 44).isActive = true

        slider.minimumTrackTintColor = .white
        slider.addTarget(self, action: #selector(scrubBegan), for: .touchDown)
        slider.addTarget(self, action: #selector(scrubEnded), for: [.touchUpInside, .touchUpOutside, .touchCancel])

        timeLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        timeLabel.textColor = .white
        timeLabel.text = "00:00"
        timeLabel.setContentHuggingPriority(.required, for: .horizontal)

        NSLayoutConstraint.activate([
            videoView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            videoView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            videoView.topAnchor.constraint(equalTo: view.topAnchor),
            videoView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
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
        let now = Date().timeIntervalSinceReferenceDate
        if now - lastProgressReport >= 5 {
            lastProgressReport = now
            onProgress?(current, duration)
        }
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

    private static func clock(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds > 0 else { return "00:00" }
        let total = Int(seconds)
        return String(format: "%02d:%02d", total / 60, total % 60)
    }
}
