# 影视盒 iOS

界面来自开源项目 [TVBox-Swift](https://github.com/Jstrom2022/tvbox-Swift)（MIT）。播放源只从 `https://libretv.minocc.top/api/status` 的 `defaultSources` 读取。登录、5 天试用和年费 SKU 走 LibreTV 与 PerPay。客户端没有片源编辑或服务器地址设置。

## 模块划分

工程由三个 target 组成，用 [XcodeGen](https://github.com/yonaskolb/XcodeGen) 生成 `.xcodeproj`：

| 模块 | 类型 | 设备 | Bundle ID | 职责 |
|---|---|---|---|---|
| `VodBoxCore` | framework | Universal | `com.pengcheng.vodbox.core` | 数据模型、采集站网络层、账户/同步、播放器、通用界面 |
| `VodBoxApp` | application | iPhone (`family = 1`) | `com.pengcheng.vodbox` | 底部 TabView：搜索 / 关注 / 我的 |
| `VodBoxPad` | application | iPad (`family = 2`) | `com.pengcheng.vodboxpad` | `NavigationSplitView` 侧边栏 + 详情双栏 |

两个 App 只写外壳，界面主体复用 `VodBoxCore`。

## 功能

- **登录门禁**：搜索、播放、关注都要求登录，未登录显示登录引导
- **账户**：手机号 + 密码，服务端校验，scrypt 加盐哈希存服务端，客户端只保留 Bearer 令牌（Keychain）
- **搜索**：并发请求所有启用的采集源，同名结果按集数去重
- **播放**：MobileVLCKit 一路画面。详情页内嵌和全屏不会同时创建播放器。选集仍在详情页，会员到期后不创建播放器。
- **历史**：每 5 秒记录进度，再次打开自动续播，最多 100 条
- **关注**：详情页 ♥ 收藏
- **云同步**：收藏与历史登录后自动与服务端双向合并（按 `updatedAt` / `addedAt` 取新），变更后 1.5 秒防抖推送
- **首页推荐**：豆瓣周榜 / 百度热播剧，点封面直接搜片源
- **播放源**：只使用服务端 `DEFAULT_SOURCES`，客户端不能增删改

## 与 LibreTV 服务端的接口

服务端新增以下路由（`src/app/api/account/`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/account/register` | `{phone, password}` → `{success, token, phone}` |
| POST | `/api/account/login` | 同上 |
| GET | `/api/account/me` | Bearer，返回 `{phone, sync:{favorites,history,updatedAt}}` |
| GET | `/api/account/sync` | Bearer，拉取收藏与历史 |
| PUT | `/api/account/sync` | Bearer，覆盖写入 `{favorites:[], history:[]}`，上限 2MB |

- 令牌：`base64url(phone).exp.hmacSHA256`，有效期 30 天
- 存储：`DATA_DIR`（默认 `<cwd>/.data`）下的 `users.json`，密码 scrypt 加盐
- 原有 `PASSWORD` 站点密码机制保留，`guardRequest` 额外接受 `Authorization: Bearer <token>`，因此移动端不需要 Cookie

部署注意：

1. `DATA_DIR` 必须挂持久化卷，否则重建容器后账户丢失
2. 多实例部署必须显式配置同一个 `ACCOUNT_SECRET`
3. 更新后需要重新部署服务端，App 才能连上账户接口

## 构建

```bash
brew install xcodegen        # 或下载 release 二进制
cd ios
xcodegen generate
open VodBox.xcodeproj
```

命令行：

```bash
xcodebuild -project VodBox.xcodeproj -scheme VodBox -configuration Release -sdk iphoneos build
xcodebuild -project VodBox.xcodeproj -scheme VodBoxPad -configuration Release -sdk iphoneos build
```

首次运行需在 Xcode 里填自己的 `DEVELOPMENT_TEAM`。

## 服务器地址

地址写在 `Config.xcconfig` 的 `SERVER_BASE_URL`，当前是 `https://libretv.minocc.top`。App 里没有修改入口。

## 数据存放

| 数据 | 位置 |
|---|---|
| 账户令牌 | Keychain `account.token` |
| 手机号 | UserDefaults |
| 观看历史 / 关注 | `Application Support/VodBox/*.json`，同时同步到服务端 |
| 点播源 | UserDefaults |

## 已知限制

- 采集站随时可能失效，更换要改服务端 `DEFAULT_SOURCES`
- 只支持提供 m3u8 直链的源，返回 `share` 页面的源会被过滤
- iOS 侧签名为开发描述文件，到期需重新签名
