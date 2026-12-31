# 开发指南

项目包含 React 前端与 Rust/Tauri 桌面宿主。工具版本由 `mise.toml` 固定，JavaScript 依赖统一位于根目录。UI 说明见 [组件与命名规范](ui-conventions.md)。

```powershell
mise trust
mise install
mise exec -- rustup target add wasm32-unknown-unknown
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm dev
```

开发网站为 `http://127.0.0.1:14231`，`/achievement?mock=1` 可预览桌面交互，不启动游戏。

## 本地桌面开发

```powershell
# 构建前端并直接启动 Debug 宿主，不生成或运行 setup
mise exec -- pnpm dev:desktop
# 构建 Debug EXE 和同级 frontend 目录，供直接运行或窗口测试
mise exec -- pnpm build:desktop:debug
# 仅更新前端，构建成功后运行中的 Debug 窗口会自动刷新
mise exec -- pnpm build:ui
```

本地桌面开发使用已安装的 WebView2，数据和窗口状态位于 `%LOCALAPPDATA%/WwBoxData-dev/`。Windows 上 `build:ui` 会把 `dist/` 同步到 `src-tauri/target/debug/frontend/`。同步完成后 Debug 会重新加载当前页面，正在采集时会等宿主空闲再刷新。也可按 `Ctrl+R` 手动刷新。Debug 从 EXE 同级的 `frontend/` 读取页面、版本和原生翻译，移动 EXE 时需一同复制该目录。Debug 不检查或下载前端资源和桌面安装包更新。网页开发仍使用 `pnpm dev` 的热更新。

## 独立构建

```powershell
# 构建网站到 dist-web/
mise exec -- pnpm build:website
# 构建桌面前端到 dist/，包含 Rust 编译的路线规划 WASM 和宿主元数据
mise exec -- pnpm build:ui
# 使用已有前端产物编译 Windows 原生宿主并生成 setup，不重新构建前端
mise exec -- pnpm build:native
# 一次性构建两端及发布安装包
mise exec -- pnpm build:desktop
```

桌面前端产物为 `dist/`，包含页面、版本和十语言原生翻译资源；原生窗口与提示和 React 界面使用同一语言，未匹配时使用英文；字体从库洛 CDN 加载；可以通过 CI artifact 交给后端构建。默认安装包输出为 `src-tauri/target/release/bundle/nsis/WwBox_<版本>_x64-setup.exe`，同时保留 `src-tauri/target/release/wwbox.exe`。安装器和桌面启动检查都使用 `src-tauri/tauri.conf.json` 中的 `bundle.windows.minimumWebview2Version`，网页兼容提示取其主版本号作为 Chromium 下限。展示模式复用网站产物，通过 `/achievement?showcase=1` 访问，无需单独构建。

展示页通过模拟桥接演示采集进度，浏览器无法读取游戏进程。

## 测试

```powershell
mise exec -- pnpm test:tauri
mise exec -- cargo test --manifest-path crates/rust-probe/Cargo.toml
mise exec -- pnpm build:tauri:debug
mise exec -- pnpm test:tauri:window
mise exec -- pnpm test:e2e
```

先构建一次前端，再运行原生测试和构建。窗口测试使用独立的 `artifacts/tauri-smoke/` 数据，不启动游戏。Debug EXE 不请求提权，实际采集需以管理员身份启动；Release EXE 会请求管理员权限。网页交接测试见[测试样本](../fixtures/README.md)。

测试夹具全部使用 Rust。`crates/transfer` 为旧客户端网页交接协议提供测试服务；当前 Tauri 直接保存本地档案；根目录 `pnpm test:e2e` 先构建 `transfer-test-host` 并生成虚构账号档案，再运行网页测试。IPC 生命周期测试使用 Rust 命名管道模拟端，普通 `cargo test` 即可运行。内存记录重放见 [采集库说明](../crates/rust-probe/README.md)。构建、测试和运行均不需要 .NET SDK 或 Runtime。

## 桥接与数据

Rust 协议类型位于 `crates/protocol`；Tauri 命令和事件由 `tauri-specta` 生成到 `src/platform/generated/bindings.ts`。React Store 通过 `host.settingsGet()` 等接口调用，参数、返回值、事件与错误码均来自 Rust 类型。`host.ts` 从生成命令推导统一接口，`tauri-host.ts` 和浏览器展示适配器分别实现它。

```powershell
# 修改 Rust 协议或命令后生成绑定（Windows，需要 Rust 和已有前端产物）
mise exec -- pnpm generate:bindings
# 验证生成文件与 Rust 定义一致，原生发布 CI 会运行
mise exec -- pnpm check:bindings
mise exec -- cargo test --locked --manifest-path crates/protocol/Cargo.toml
```

生成文件随源码提交，独立构建前端无需重新生成绑定。网页和桌面前端构建都需要 Rust 的 `wasm32-unknown-unknown` 目标来编译路线规划模块。Tauri API 仅在客户端环境动态加载。`host.hostInfo()` 返回宿主版本、协议主版本和能力版本表；当前独立命令协议为 3，与旧字符串分发协议不兼容。资源更新继续校验协议与所需能力，不兼容的资源包不会应用。

TypeScript 检查调用端类型，Rust/Serde 在运行时检查命令参数；生成绑定不提供任意 JavaScript 响应的运行时校验。错误码由前端映射到翻译文案，诊断字段不直接展示。旧消息收发夹具仅保留在开发模式的 E2E 适配器中，生产通信使用独立命令及 `state-changed`、`zoom-changed`、`update-download-changed` 类型事件。

桌面保存 v3 原始账号进度，网页按成就 ID 合并目录、排除规则及翻译。历史记录按 UID 保存，未知新 ID 保留。动态采集由同进程 Rust 库使用 GC 诊断与内存读取完成，不调用 dotnet-gcdump。

前端与原生发布配置见 [构建与发布](releasing.md)，数据目录和 WeGame 行为见 [桌面说明](../docs/desktop.md)。
