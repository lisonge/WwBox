# 构建与发布

仓库为 [lisonge/WwBox](https://github.com/lisonge/WwBox)。网站、桌面前端资源和 Windows 安装包分别发布，可以独立升级。

## 前端资源更新

UI 更新不提供更新日志，资源就绪后仅提示刷新界面。UI 仅发布 npm 包，不创建 GitHub Release。

在 GitHub Actions 中手动运行 `release-ui.yml`，无需创建 UI 标签。发布准备阶段通过 `Date.now()` 生成一次 `0.1.<Unix 毫秒时间戳>` 版本，固定前缀与 setup 版本无关。该版本通过 `UI_VERSION` 传给构建，并统一写入界面、ui.json、version.txt、更新清单和 wwbox-ui 包版本；发布步骤复用该值。工作流重新运行会生成新时间戳。`config/ui-release.json` 仅保存协议版本和所需能力。

客户端启动时检查并下载兼容的资源包；用户可点击应用更新，空闲时刷新界面，或在下次启动加载。客户端下载 registry 元数据中的 `dist.tarball`，校验整个 tgz 的 SHA-512 integrity 后解包使用。正式版每次启动在内置 UI 与已记录的兼容可用 UI 中选择较新版本，相同版本优先内置 UI；启动失败的待用版本不参与选择。新界面报告就绪后成为当前版本；未能就绪的候选在下次启动回退。启动时 30 秒仍未就绪也会尝试恢复。可以通过界面的恢复按钮或 `EXE --reset-ui` 回到上个可用版本，最终回退到 EXE 内置页面。缺少所需能力时提示升级客户端，不替换当前 UI。

协议主版本由 `config/ui-release.json` 与 Rust 协议定义对齐，能力表由 Rust `updates::capabilities` 提供。前端元数据的 `requiredCapabilities` 使用最低能力版本，只有使用了新原生功能才需要提高要求。

## 原生更新

原生发布必须提供 `release-notes/vX.Y.Z.json`，也可通过 `RELEASE_NOTES_FILE` 指定。JSON 必须包含 `zh-CN`、`zh-TW`、`en`、`ja`、`ko`、`de`、`es`、`fr`、`pt`、`th` 十种语言的非空更新说明；缺少语言时打包失败。GitHub Release 仅展示当次发布的简体中文和英文说明，使用折叠块，中文默认展开、英文默认折叠。

更新清单的 `notes` 保存当次发布的十语言说明，`history` 按版本号收录 `release-notes/` 中更早的正式版说明。跨版本更新时，客户端按版本从新到旧展示目标版本和跳过的中间版本，切换语言不重新检查或下载。旧客户端仍可读取 `notes`，没有历史记录时弹窗仅展示当次说明。

```json
{
  "zh-CN": "优化更新弹窗\n修复下载进度显示",
  "en": "Improve the update dialog\nFix download progress display",
  "zh-TW": "改善更新視窗",
  "ja": "更新ダイアログを改善",
  "ko": "업데이트 대화상자 개선",
  "de": "Update-Dialog verbessert",
  "es": "Mejora del diálogo de actualización",
  "fr": "Amélioration de la fenêtre de mise à jour",
  "pt": "Melhoria da janela de atualização",
  "th": "ปรับปรุงหน้าต่างอัปเดต"
}
```

推送 `vX.Y.Z` 标签触发 `release-setup.yml`，也可在 Actions 中选择已存在的 `vX.Y.Z` 标签手动运行。单个 `windows-latest` job 依次构建内置 UI、EXE 和 NSIS setup 并发布。两个发布工作流共用 `scripts/desktop/release.ts`，由 `prepare` 为 setup 校验标签、为 UI 生成时间戳，并准备版本配置，`publish` 发布 npm 包，并仅为桌面端创建 GitHub Release。

不同标签无法直接复用彼此的 GitHub Actions 缓存。推送到 `main` 时，如果改动涉及 Rust 依赖清单、锁文件、工具链或缓存配置，`cache-rust.yml` 会检查 Windows Release 缓存。未命中时会构建内置 UI 和不带安装包的 Tauri Release，供后续标签发布复用编译好的依赖。也可以在 `main` 上手动运行该工作流。发布无需等待缓存预热，未命中时正常编译。

两个发布工作流都不运行测试。仅手动触发的 `test.yml` 在 Windows 上执行桌面打包测试、Tauri 测试、实际 pnpm 包安装测试、bindings 一致性检查以及 protocol、game-local 和 game-client 测试。测试结果不阻塞发布。

版本 Release 提供 `WwBox_X.Y.Z_x64-setup.exe`，首次安装与原生更新共用这个安装包；`wwbox-setup@X.Y.Z` npm 包提供同一个安装程序和更新清单，包含版本、更新说明及 `installer: "nsis"`。setup 使用 `downloadBootstrapper`，首次安装时若缺少 WebView2，会联网下载引导程序并静默安装运行时。已有版本低于 `minimumWebview2Version` 时，setup 会尝试调用 Edge Update 升级。安装和卸载程序使用项目图标，支持简体中文、繁体中文、英文、日文、韩文、德文、西班牙文、法文、葡萄牙文和泰文；不显示语言选择弹窗，自动跟随系统语言，不支持的系统语言使用英文。

正式客户端在应用内检查更新、下载 setup 并显示进度，支持取消和重试。下载完成后校验整个 tgz 的 npm integrity 并解包。用户确认重启且无采集任务时，客户端以 NSIS 的 `/P /UPDATE /R` 升级模式启动安装器并退出。安装器在当前 EXE 所在目录更新程序和卸载信息，保留快捷方式，成功后重新启动应用。如果安装器未能启动，客户端会保留当前窗口。启动后的安装错误由安装器处理。

Debug 不检查更新。验证线上更新请使用 Release 构建，线上版本需高于本地版本。所选 registry 尚未提供 `wwbox-setup/latest` 时，正式版手动检查会提示清单不存在。

稳定通道仅接受 `vX.Y.Z` 正式版本标签。GitHub latest 指向原生正式版。用户数据目录与档案迁移范围见[桌面宿主](desktop.md)。

## npm 分发与 OIDC

两个 npm 包独立发布：`wwbox-ui` 手动触发并生成 `0.1.<Unix 毫秒时间戳>`，`wwbox-setup` 对应 `vX.Y.Z`；客户端按 SemVer 比较版本，不使用整数更新编号。

发布成功后，两个工作流使用 `actions: write` 权限触发独立的 `sync-npmmirror.yml`，传入包类型和本次发布的 npm 版本号，无需等待同步完成。如果 npm 官方源暂时返回 404，同步工作流会每 15 秒检查一次，最多等待约 5 分钟。新版本可见后，工作流提交同步请求并输出任务日志链接。触发或同步失败不影响发布结果。需要补同步时，可手动选择 `native`（`wwbox-setup`）或 `frontend`（`wwbox-ui`），填写已发布的版本号，不带 `v` 前缀。

仅应用语言为简体中文（`zh-CN`）时使用 `https://registry.npmmirror.com`，繁体中文及其他语言使用 `https://registry.npmjs.org`。每次检查按当前持久化语言选择源，从 `/<包名>/latest` 获取完整元数据；下载使用该元数据的 `dist.tarball`，不发起 HEAD 请求；从 GET 响应读取下载总大小，有 Content-Length 时显示百分比，没有时仅显示已下载大小。镜像尚未同步时可能暂时看不到新版。

产物在 `artifacts/release/<frontend|native>/package/` 生成，不修改根 package.json。包根包含包元数据和 GPL-3.0-only 许可证，发布文件全部放在 `dist/`：UI 的 index.html/assets 等或安装包 setup.exe，以及 manifest.json。pnpm 打包后路径为 `package/dist/...`。更新清单为可读 JSON，使用 schemaVersion 2，同时写入 package.json 的 `updateManifest` 和 dist/manifest.json；清单直接包含版本、能力要求、安装器类型和原生十语言日志，不包含 kind、files、size、payload 或 signature。客户端按 npm 包名区分 UI 和 setup，读取元数据并展示日志，用户确认后才下载安装包；下载完成后校验整个 tgz 的 npm integrity，再解包使用。

在 npm 网站分别为两个包配置 Trusted Publisher：GitHub 用户 `lisonge`、仓库 `WwBox`，UI 工作流为 `release-ui.yml`，setup 工作流为 `release-setup.yml`，允许直接 publish。两个工作流均使用 GitHub-hosted runner 并授予 `id-token: write`，不需要长期 NPM_TOKEN。发布包的 repository.url 指向同一 GitHub 仓库。新包需要先完成 npm 侧包初始化和可信发布设置，代码改动不会自动创建这些授权。

发布前可运行 `mise exec -- pnpm exec node --test scripts/desktop/*.test.ts` 验证打包，然后运行 `mise exec -- cargo test --manifest-path src-tauri/Cargo.toml real_pnpm_packages_install -- --ignored` 验证 Rust 客户端读取实际 pnpm 产物。

## 网站部署

网站由 `build:website` 构建到 `dist-web/`，展示模式复用网站产物。除 `index.html` 外，静态资源都位于 `assets/`，文件名包含内容哈希。[Netlify 配置](../netlify.toml)为 `/assets/*` 设置一年强缓存。网站与桌面前端产物的区别见[开发指南](development.md)。

推送到 `main` 后，`deploy-website.yml` 自动部署网站，也可在该分支手动运行。CI 不读取或上传本机采集样本、账号档案或诊断数据。桌面 UI 更新由 `release-ui.yml` 手动发布，安装包由版本标签触发发布。

## 安装与卸载

安装器使用 Tauri/NSIS 内置翻译。[安装器配置](../src-tauri/tauri.conf.json)通过 `customLanguageFiles` 注册 [Thai.nsh](../src-tauri/languages/Thai.nsh)、[SimpChinese.nsh](../src-tauri/languages/SimpChinese.nsh) 和 [TradChinese.nsh](../src-tauri/languages/TradChinese.nsh)。泰语文件补充 Tauri 专用文案，简繁中文文件使用本地化应用名称。升级 Tauri 时核对补充文件中的键与上游 English.nsh 一致，保留 NSIS 变量与模板占位符。

安装程序默认将程序文件安装到 `%LOCALAPPDATA%/WwBox/`，正式用户数据位于 `%LOCALAPPDATA%/WwBoxData/`。卸载时仅在勾选删除用户数据且不是升级操作时清理正式数据；Debug 数据不受影响。清理目录联接时只删除联接本身，不遍历其目标。旧版混放在安装目录中的数据不自动迁移或清理。

安装与卸载向导、Windows 已安装应用列表、开始菜单和桌面快捷方式在中文系统上显示“呜呜工具箱”，其他系统显示“WwBox”；名称在安装或升级时确定，不读取应用内语言偏好。内部产品名、卸载注册表键、目录名和 `li.songe.wwbox` 标识保持稳定，发布者为 `lisonge`。
