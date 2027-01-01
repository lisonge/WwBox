# WwBox Windows 桌面宿主

客户端使用 Rust + Tauri，业务 UI 复用根目录 `src/`，启动进入工具箱首页。WPF 工程已移除；EXE 不包含 C# 或 dotnet-gcdump，也不需要 .NET Runtime。运行仍需要 Windows x64、WebView2 Runtime 和系统 ICU；发布版请求管理员权限。

## 构建与运行

在仓库根目录运行 `mise exec -- pnpm build:desktop`，默认生成 `src-tauri/target/release/bundle/nsis/WwBox_<版本>_x64-setup.exe`，并保留原始 EXE。安装器在缺少 WebView2 时联网下载安装，版本过低时尝试调用 Edge Update 升级。桌面端启动时会再次检查，未检测到可用版本或版本过低时会提示下载微软官方 x64 安装程序。也可先运行 `pnpm build:ui`，再由独立环境运行 `pnpm build:native` 消费前端产物。构建、展示页部署及更新打包见 [开发指南](development.md) 和 [发布说明](releasing.md)。

本地开发运行 `mise exec -- pnpm dev:desktop`，直接启动 Debug EXE，不使用 setup；仅构建可运行 `mise exec -- pnpm build:desktop:debug`。

双击程序、选择游戏路径并开始采集，登录游戏后等待同步。程序采集成就和任务进度，关闭自己启动的游戏后分别保存采集到的档案。关闭失败时保留原有档案。程序通过 `-krpkg` 传入启动器记录的包体类型，支持 SD 精简包。没有记录时省略该参数。

库洛游戏启动器可选择根目录的 `launcher.exe` 或版本目录中的 `launcher_main.exe`、`launcher.exe`。自动档位优先采用已安装资源中启动器选中的档位。运行 `mise exec -- cargo test --manifest-path src-tauri/Cargo.toml installed_game_preflight -- --ignored --nocapture` 可只读检查本机游戏路径、运行时文件是否可读、自动档位和包体类型，无需启动游戏。

在任务页面可从[本地游戏记录](../crates/game-local/src/local_quests.rs)读取最近登录角色的任务进度，无需启动游戏。

## WeGame

采集环境使用本机 WeGame 主程序和官服登录 SDK，两个渠道的主程序可以不同。采集时优先使用已校验的本地 SDK，缺失或损坏时联网获取官服清单。可在设置中主动检查更新。原始安装不被改写，Content 和 Saved/Resources 使用目录联接共享大型资源，Saved 和 SDK 登录数据独立保留。

目前通过模拟安装目录覆盖了版本检查、资源共享、取消和 SDK 更新时保留登录数据；尚未在真实 WeGame 账号中完成登录采集验收。

## 数据与更新

`host.hostInfo()` 返回宿主版本、协议主版本和能力表。当前主版本为 3。更新前会对照 `config/ui-release.json` 检查协议及所需能力，拒绝不兼容的前端。

正式版数据位于 `%LOCALAPPDATA%/WwBoxData/`，Debug 位于 `%LOCALAPPDATA%/WwBoxData-dev/`，两者独立。窗口位置、大小与最大化状态保存在各自目录的 `.window-state.json` 中；正式版首次使用时复制原先共享的窗口状态，Debug 不导入。两版使用不同的单实例标识，可同时运行。不再读取或迁移 `%USERPROFILE%` 下的旧数据。Debug 的 `WUWA_TAURI_DATA_DIR` 覆盖路径继续用于隔离测试，不触发迁移：

- `settings.json`：游戏路径、资源档位、语言、主题和缩放。
- `accounts/<UID>.json`：成就档案。
- `quests/<UID>.json`：任务档案。
- `diagnostics/`：采集日志和原始诊断文件；最多保留 5 个会话、1 GiB，始终保留最新会话。
- `TauriWebView2/`：WebView2 数据。
- `WeGame/`：独立游戏环境与 SDK 下载缓存。
- `frontend/`：已验证的前端版本和选择状态。
- `updates/`：原生及前端更新下载缓存。

Release EXE 自带离线可用的页面。字体从库洛 CDN 加载，加载期间或失败时使用系统字体。前端资源和安装包分别通过 wwbox-ui、wwbox-setup npm 包分发，下载后校验整个 tgz 的 npm integrity，仅简体中文使用 npmmirror，其余语言使用 npm 官方源。GitHub Release 保留桌面安装包下载。版本和能力协商阻止不兼容前端被应用，资源更新不要求重新安装 EXE。正式版启动时比较内置与已下载的兼容 UI，选用较新版本，相同版本优先内置 UI。Release 支持在线更新，原生更新在应用内下载 setup 并交给安装器升级。Debug 从 EXE 同级的 `frontend/` 加载界面，不检查或下载这两类更新。发布配置见 [构建与发布](releasing.md)。

在成就或任务页面复制分享链接，用浏览器打开即可导入完成状态。

## 数据校验与开发对照

采集前检查 `coreclr.dll` 能否打开，采集时校验对象结构、UID、两次快照及采集前后资源指纹。游戏更新后可以直接尝试采集，运行时内存布局变化时可能需要重新适配。

本地档案保存 v3 原始账号进度，包括未知新 ID；网页合并图鉴、文本、分类及排除规则。更新网页目录后可以重新解析已有档案，不必重新采集。

验证命令见 [开发指南](development.md)，离线采集记录重放见 [采集库说明](../crates/rust-probe/README.md)。官方 SD 客户端此前已完成真实采集对照；更新流程有兼容性、前端回退、下载包完整性及 Debug 隔离测试，仍需在正式 Release 发布后完成真实网络升级验收。
