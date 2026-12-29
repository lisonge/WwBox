# 呜呜工具箱 · 共享 UI

使用 React、TypeScript、Zustand 和 Vite，网页与桌面共用工具箱首页、成就图鉴、采集和设置页面。首页为 `/`，成就档案为 `/achievement`，采集为 `/achievement/export`，设置为 `/settings`。

## 启动

按 [开发指南](development.md) 安装依赖后，在仓库根目录启动：

```powershell
mise exec -- pnpm dev
```

打开 <http://127.0.0.1:14231>。

## 声骸地图

打开 `/map`，按合鸣套装和 COST 筛选候选声骸，勾选目标后生成路线或导出路线图。网页和桌面都通过 Web Worker 调用 Rust WASM。点位和多语言文本随界面发布。游戏图标及修正瓦片从库街区 CDN 加载，其他底图瓦片来自库街区官方地图。首次显示和导出图片需要联网。

Git 中的 `data/echo-map/source/echo-spawns.json` 保存筛选后、合并前的野外实体，`map-points.json` 保存聚落、导航点、楼层连接和地区信息。开发启动和构建会自动生成 `data/build/game-points.json`，无需安装游戏。只调整合并算法时，可运行 `mise exec -- pnpm map:build:points` 单独生成点位。输入数据和生成代码的 SHA-256 缓存键保存在 `artifacts/echo-map/points-cache.json`，键匹配且产物存在时跳过生成。

运行 `mise exec -- pnpm map:points` 从本机游戏 Client 目录的关卡资源和固定版本的游戏配置更新点位源数据、图标及十种语言的文本。安装位置可通过 `WUWA_CLIENT` 指定，生成图标需要 ffmpeg。`mise exec -- pnpm map:sync` 会同时更新声骸目录和库街区底图配置。已有明文资源可通过 `mise exec -- pnpm map:local` 离线重新生成，覆盖范围和剩余缺口见[本地资源核验](echo-map-local-resources.md)。运行 `mise exec -- pnpm map:validate` 校验地图数据，运行 `mise exec -- pnpm test:map` 检验计算核心及实际路线。

## 数据与功能

- 默认展示 `data/achievement-catalog.json` 生成的公开图鉴（账号进度全部未知）。如果当前浏览器保存过导出，则优先恢复已存档案。开发和生产服务都不读取个人 `artifacts/`。
- 从桌面历史卡片发送档案后，在网页弹窗确认导入。网页通过本机临时服务接收并校验 JSON，保存到 IndexedDB 后向桌面端确认。
- 支持导入本地 `achievements.json`；文件在浏览器内解析，不上传。仅接受 v3 账号进度格式，并验证 ID、数量与进度字段。错误文件不会覆盖已加载的快照。
- 每个 UID 只保存一份档案。无 UID 的快照归到默认账号。使用独立的 `wwbox-achievements` 数据库，不迁移旧应用档案。覆盖较新的档案前会要求确认。
- 可以在成就详情标记完成状态。编辑更新档案时间并保存在浏览器。标题栏的更多操作可下载当前档案，删除 UID 档案后会回到默认账号。默认账号始终可用。
- 支持按小类筛选、按标题、描述或 ID 搜索，以及隐藏已完成成就。搜索同时匹配当前文本语言和简体中文。列表在独立滚动容器中按需渲染。
- 仅展示四大类成就。展示模型由独立静态目录和 v3 账号进度合并生成，不带档案版本号；存储和下载保留全部原始账号 ID，便于静态目录更新后重新合并。星声统计只包含单项成就奖励，不把成就星数当作星声，也不混入分类奖励。
- 切换文本语言保留真实缺失值；不会用其他语言静默补齐。详情中可同时查看全部语言原文、隐藏原因、阶段关系及原始进度。
- 支持桌面和移动端、键盘导航、`/` 聚焦搜索、`Esc` 关闭详情、下载 v3 账号档案。

语言切换同时更新界面和成就文本。成就定义与多语言文本来自静态目录，账号档案仅保存进度。档案保存在当前浏览器的 IndexedDB，清理站点数据后需要重新导入。

## 构建和检查

```powershell
mise exec -- pnpm build:website
mise exec -- pnpm preview --outDir dist-web
mise exec -- pnpm test:ui
mise exec -- pnpm format:check
```

`build:website` 将网站输出到 `dist-web/`。除 `index.html` 外，资源都位于 `assets/`，文件名包含内容哈希。地图、点位和成就图鉴 JSON 按需加载。Netlify 通过 `netlify.toml` 为 `/assets/*` 设置一年强缓存。游戏图片直链记录在 `src/data/image-links.json`，字体使用库洛 CDN。生产预览地址为 <http://127.0.0.1:14232>。

启动开发服务器后，访问 `/achievement/export?mock=1` 可用浏览器模拟桌面宿主，预览资源档位图标、缩放控件和采集状态。示例目录含 HD 和 UHD 两档资源。

桌面端运行 `mise exec -- pnpm build:ui`，产物为 `dist/`，其中还包含 Tauri 和前端更新包使用的版本信息与原生翻译。展示入口为 `/achievement/export?showcase=1`。开发启动和构建会自动从 `data/achievement-catalog.json` 生成公开图鉴和缓存哈希，也可运行 `mise exec -- pnpm generate:catalog` 手动生成。

运行 `mise exec -- pnpm achievement:sync` 更新图鉴，无需传版本号。脚本复用热更新检测核对官方版本和本机挂载的补丁（可用 `WUWA_CLIENT` 指定 Client 目录）。检测失败或本机补丁与官方不一致时停止写入，不改动地图检测基线。第三方导出版本与官方不同只会提示警告，图鉴及新增成就的版本取自 `scripts/echo-map/lib/game-source.ts` 固定修订的 `Resource Version`。

脚本从游戏表提取基础数据、多语言文本和互斥关系，结合 `src/data/roles.json` 识别角色需求。已有 ID 保留历史版本（包括空值），新增主菜单成就取资源的主次版本，如 `4.0`。单份快照无法区分跨版本漏掉的新增成就。排除规则仍由 `src/data/achievement-exclusions.json` 单独提供，展示时按账号进度计算。

`mise exec -- pnpm achievement:sync --check` 只比对当前固定快照，不要求它是最新版本，也不写入图鉴。设置 `WUWA_MAP_OFFLINE=1` 可用本地缓存和图鉴记录的版本离线比对。

浏览器将解压并校验过的图鉴 JSON 对象保存在 IndexedDB。图鉴版本相同时会直接读取缓存。

逻辑和浏览器测试使用 [固定样本](../fixtures/README.md)。从仓库根目录运行 `mise exec -- pnpm test:e2e`，命令会先发布本机交接测试服务，再使用 Edge 验证桌面和移动端。仅运行交接测试时，可先从根目录运行 `mise exec -- pnpm publish:test-host`。

## 主要文件

- `src/app/HomePage.tsx`：工具箱功能入口。
- `src/features/achievements/`：成就浏览、采集和档案业务。
- `src/features/settings/`：设置页面与相关组件。
- `src/platform/`：Tauri、浏览器和测试宿主适配。
- `src/stores/`：共享偏好与各功能的 Zustand 状态。
- `src/features/achievements/lib/data.ts`：数据类型、导入校验、筛选、统计与纯文本处理。
- `src/styles.css`：Tailwind 入口与响应式页面样式。
- `src/features/achievements/lib/handoff.ts`：桌面本机传输协议。
- `src/features/achievements/lib/archives.ts`：浏览器档案的 IndexedDB 存储。
- `vite.config.ts`：React、Tailwind 和浏览器兼容检查插件。
- `src/features/achievements/lib/data.test.ts`、`e2e/viewer.spec.ts`：真实数据与浏览器回归验证。
  排除规则见 [成就排除配置](../data/achievement-exclusions.README.md)。
