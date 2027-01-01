# 开发指南

## 环境与启动

在仓库根目录运行以下命令。工具版本由 [mise.toml](../mise.toml) 固定，JavaScript 依赖集中在根目录的 [package.json](../package.json)。网页和桌面前端都需要 Rust 的 `wasm32-unknown-unknown` 目标来构建路线规划模块。

```powershell
mise trust
mise install
mise exec -- rustup target add wasm32-unknown-unknown
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm dev
```

开发地址为 <http://127.0.0.1:14231>。浏览器访问 `/achievement?mock=1` 可预览桌面交互。`/achievement?showcase=1` 使用展示模式，可预览成就采集界面并用示例数据演示任务采集。真实网络采集只在 Tauri 宿主中执行。

## 工作区结构

| 路径                                       | 职责                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `src/`                                     | [共享前端](frontend.md)，包含页面、业务组件、Store、数据模型及平台适配                                       |
| `src-tauri/`                               | [Windows 桌面宿主](desktop.md)、原生命令、存储、更新和安装器配置                                             |
| `crates/`                                  | `protocol` 定义协议，`game-local` 处理本地游戏数据，`game-client` 负责网络采集，`route-planner` 负责路线规划 |
| `scripts/`                                 | 前端构建、桌面绑定与发布、成就和任务等数据生成脚本                                                           |
| `data/`、`src/data/`                       | 静态图鉴和地图源数据，以及前端配置、派生清单和 CDN 链接                                                      |
| `docs/`、`research/`                       | [文档索引](README.md)与[静态资源核验工具](research/static-strings.md)                                        |
| `e2e/`、`test/`                            | Playwright 回归测试及测试辅助代码                                                                            |
| `artifacts/`、`fixtures/local/`、`.tools/` | 本机产物、可选样本与工具缓存，均由 Git 忽略                                                                  |

`artifacts/` 可能同时包含账号导出、原始采集记录和可重建的测试输出。清理构建产物时注意区分。发布打包输出位于 `artifacts/release/`。

## 本地开发与构建

| 命令                                          | 结果                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| `mise exec -- pnpm dev`                       | 启动支持热更新的网页开发服务                                                   |
| `mise exec -- pnpm build:website`             | 构建静态网站到 `dist-web/`，包含展示模式                                       |
| `mise exec -- pnpm preview --outDir dist-web` | 在 <http://127.0.0.1:14232> 预览网站构建结果                                   |
| `mise exec -- pnpm dev:desktop`               | 构建界面并启动 Debug 宿主，不生成安装包                                        |
| `mise exec -- pnpm build:ui`                  | 构建桌面前端到 `dist/`，包含 `ui.json`、`version.txt` 和 `native-locales.json` |
| `mise exec -- pnpm build:desktop:debug`       | 构建前端和 `src-tauri/target/debug/wwbox.exe`，不启动程序                      |
| `mise exec -- pnpm build:native`              | 使用已有 `dist/` 构建 Windows Release EXE 和 NSIS 安装包                       |
| `mise exec -- pnpm build:desktop`             | 依次执行 `build:ui` 和 `build:native`                                          |

Windows 桌面开发使用已安装的 WebView2。`build:ui` 成功后会把界面同步到 `src-tauri/target/debug/frontend/`。运行中的 Debug 窗口会在宿主空闲后自动刷新，也可以按 `Ctrl+R` 手动刷新。移动 Debug EXE 时需同时复制同级 `frontend/` 目录。

Release 输出为 `src-tauri/target/release/wwbox.exe` 和 `src-tauri/target/release/bundle/nsis/WwBox_<版本>_x64-setup.exe`。独立构建时可将 `dist/` 交给 Windows 构建环境。安装器与宿主使用 [Tauri 配置](../src-tauri/tauri.conf.json)中的 `minimumWebview2Version`，网页兼容提示使用其主版本号作为 Chromium 下限。发布流程见[构建与发布](releasing.md)。

## 本地密钥配置

`crates/game-client` 的 RSA 密钥和握手测试样本不进入仓库。本地构建时，[构建脚本](../crates/game-client/build.rs)会读取进程环境变量；如果缺失，就向上查找仓库根目录的 `.env`。需要配置 `WUWA_CLIENT_RSA_N_HEX`、`WUWA_CLIENT_RSA_D_HEX`、`WUWA_FIXTURE_KEY_BLOB_HEX` 和 `WUWA_FIXTURE_UNWRAPPED_KEY_HEX` 四个纯十六进制变量，`.env` 本身由 Git 忽略。CI 和发布流程通过同名 GitHub Actions Secrets 注入，缺少或格式错误时构建会给出明确报错。

## 测试与样本

按改动范围选择命令。涉及桌面宿主的测试需要先有桌面前端产物，窗口测试还需要 Debug EXE。

| 命令                                  | 覆盖范围                                                         |
| ------------------------------------- | ---------------------------------------------------------------- |
| `mise exec -- pnpm test:ui`           | 共享数据逻辑、前端工具与成就脚本                                 |
| `mise exec -- pnpm test:quests`       | 任务数据脚本                                                     |
| `mise exec -- pnpm map:validate`      | 地图数据一致性                                                   |
| `mise exec -- pnpm test:map`          | 地图构建、Rust 路线规划与地图逻辑                                |
| `mise exec -- pnpm test:rust`         | 协议、本地游戏数据、网络客户端和 Tauri 宿主                      |
| `mise exec -- pnpm test:e2e`          | Playwright 使用 Edge 验证桌面与移动视口                          |
| `mise exec -- pnpm test:tauri:window` | 启动隔离的 Debug 窗口，使用 `artifacts/tauri-smoke/`，不启动游戏 |
| `mise exec -- pnpm format:check`      | Prettier 格式检查                                                |

常规 Rust 测试使用内存数据或临时目录，不依赖真实账号和游戏安装。网页账号回归测试由 [catalog-helpers.ts](../e2e/catalog-helpers.ts) 生成虚构档案，通过应用的存储接口写入测试浏览器的 IndexedDB。仅运行桌面视口的账号测试可执行以下命令。

```powershell
mise exec -- pnpm exec playwright test e2e/accounts.spec.ts --project desktop
```

如需只读核对本机已安装游戏的路径和渠道，可单独运行以下默认跳过的测试，无需启动游戏。

```powershell
mise exec -- cargo test --locked --manifest-path crates/game-local/Cargo.toml installed_game_preflight -- --ignored --nocapture
```

## 协议与绑定

Rust 协议定义位于 `crates/protocol`。Tauri 命令和事件通过 `tauri-specta` 生成到 [bindings.ts](../src/platform/generated/bindings.ts)。生成文件随源码提交，独立构建前端时无需重新生成。TypeScript 检查调用类型，Rust 和 Serde 在运行时检查命令参数。生成绑定不会在运行时验证任意 JavaScript 响应。

修改协议或命令后，可在具备前端构建产物的 Windows 环境中生成并检查绑定。

```powershell
mise exec -- pnpm generate:bindings
mise exec -- pnpm check:bindings
mise exec -- cargo test --locked --manifest-path crates/protocol/Cargo.toml
```

[手动测试工作流](../.github/workflows/test.yml)执行绑定一致性检查。发布工作流不运行该检查。宿主命令和兼容性判断见[桌面宿主](desktop.md)，前端组件与文案约定见 [UI 规范](ui-conventions.md)。
