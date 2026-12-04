# 影视盒 iOS / iPadOS 原生客户端

基于 LibreTV 的点播源体系做的原生播放器，**不依赖 LibreTV 服务端**，直接请求各采集站的苹果CMS v10 接口。

## 模块划分

工程由三个 target 组成，用 [XcodeGen](https://github.com/yonaskolb/XcodeGen) 生成 `.xcodeproj`：

| 模块 | 类型 | 设备 | Bundle ID | 职责 |
|---|---|---|---|---|
| `VodBoxCore` | framework | Universal | `com.pengcheng.vodbox.core` | 数据模型、采集站网络层、登录/历史/关注存储、播放器与通用界面 |
| `VodBoxApp` | application | iPhone (`family = 1`) | `com.pengcheng.vodbox` | 底部 TabView：搜索 / 关注 / 我的 |
| `VodBoxPad` | application | iPad (`family = 2`) | `com.pengcheng.vodboxpad` | `NavigationSplitView` 侧边栏 + 详情双栏 |

两个 App 只写外壳，界面主体复用 `VodBoxCore`，所以功能天然一致，交互按设备形态分化。

## 功能

- **搜索**：并发请求所有启用的采集源，同名结果按集数去重
- **播放**：`AVPlayerViewController`，原生 HLS，支持画中画、AirPlay、全屏
- **登录**：手机号 + 密码，密码加盐 SHA-256 后存 Keychain，账户信息存 UserDefaults
- **历史**：记录剧集、集数、播放进度（每 5 秒落盘），再次打开自动续播
- **关注**：详情页 ♥ 收藏，关注页可直接进入播放
- **播放源**：增删改、开关、恢复默认，放在「我的」里

## 数据存在哪

| 数据 | 位置 |
|---|---|
| 点播源 | UserDefaults |
| 账户 | UserDefaults + Keychain（密码哈希） |
| 观看历史 | `Application Support/VodBox/history.json` |
| 关注 | `Application Support/VodBox/favorites.json` |

全部在本机，没有服务端。要做多设备同步，需要给 LibreTV 加一套用户接口，再把 `AccountStore` / `HistoryStore` 换成网络实现。

## 构建

```bash
brew install xcodegen        # 或下载 release 二进制
cd ios
xcodegen generate
open VodBox.xcodeproj
```

命令行构建：

```bash
xcodebuild -project VodBox.xcodeproj -scheme VodBox -configuration Release -sdk iphoneos build
xcodebuild -project VodBox.xcodeproj -scheme VodBoxPad -configuration Release -sdk iphoneos build
```

首次运行需在 Xcode 里填自己的 `DEVELOPMENT_TEAM`（`project.yml` 里的 `settings.base`）。

## 已知限制

- 采集站随时可能失效，失效后在「我的 → 播放源」里关掉或删除
- 只支持提供 m3u8 直链的源；返回 `share` 页面的源会被过滤
- iOS 侧签名为开发描述文件，到期需重新签名
