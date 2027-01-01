# 共享前端

网页与 Windows 桌面端共用 React、TypeScript、Zustand 和 Vite。运行、预览、构建及测试命令见[开发指南](development.md)，组件边界、样式和文案要求见 [UI 规范](ui-conventions.md)。

## 路由与分享

[路由表](../src/app/App.tsx)定义页面入口，[路由模块](../src/app/route-modules.ts)负责按需加载页面、预加载图鉴和读取档案。

| 页面     | 路径           | 主要功能                                 |
| -------- | -------------- | ---------------------------------------- |
| 工具箱   | `/`            | 网页和桌面共同的首页                     |
| 成就     | `/achievement` | 图鉴、筛选、手动标记、账号进度和统计     |
| 任务     | `/quest`       | 任务进度、手动修改和关联成就             |
| 声骸地图 | `/map`         | 筛选声骸、规划路线、分享和导出路线图     |
| 设置     | `/settings`    | 语言、主题及桌面端的游戏路径、缩放和更新 |

`/achievement/s/:token` 和 `/quest/s/:token` 用于导入完成状态，处理完后返回对应页面。成就链接不包含具体进度和原始完成时间。`/map/s/:token` 还原地图、楼层、筛选条件及所分享的路线。分享编码分别位于 [src/core/share/](../src/core/share/) 和 [地图分享模块](../src/features/echo-map/share/)。

## 业务状态与数据流

1. `src/app/` 组织页面和路由，`src/features/` 提供成就、任务、地图与设置组件。页面订阅 `src/stores/` 下的 Zustand Store。
2. [账号 Store](../src/stores/accounts.ts)维护当前账号和跨页面索引。`src/core/accounts/` 统一处理 UID、进度模型与各类数据的更新时间。只有任务记录的 UID 不会自动生成成就档案。
3. 桌面端从成就或任务页面发起采集。[采集 Store](../src/stores/capture/index.ts)协调进行中的操作和待确认结果，成就与任务模块分别调用宿主、保存档案并刷新页面。`src/core/capture/` 负责结果校验和任务进度合并。
4. `src/core/archives/` 处理档案读写和冲突判断。保存采集结果前先提交未完成的手动编辑。新采集结果与已有进度冲突时，用户可确认覆盖或取消。
5. `src/core/catalog/` 加载并缓存图鉴。展示时将静态目录、翻译、[排除规则](../data/achievement-exclusions.README.md)和账号进度合并。成就档案保留图鉴中尚未出现的 ID，更新图鉴后可重新解析。

## 账号与持久化

每个 UID 的成就和任务分别保存，无 UID 的记录使用默认账号。浏览器数据库名为 `wwbox-achievements`。桌面端使用原生档案文件，也会使用 WebView2 自己的 IndexedDB。

| 数据       | 普通网页                     | Windows 桌面端                                        |
| ---------- | ---------------------------- | ----------------------------------------------------- |
| 成就       | IndexedDB，v3 账号进度       | `accounts/<UID>.json`，v3                             |
| 任务       | IndexedDB，前端可解析 v1、v2 | `quests/<UID>.json`，原生读写要求 v2                  |
| 宝箱与探索 | 普通网页不发起网络采集       | 网络采集快照及历史索引保存在 IndexedDB 的 `extras` 中 |
| 语言与主题 | localStorage                 | `settings.json`，宿主注入初始值                       |

[任务模型](../src/core/accounts/quests.ts)支持把 v1 已完成 ID 转换为 v2 记录。v2 将采集结果与手动修改分开保存。[桌面宿主说明](desktop.md)列出了数据根目录及档案迁移行为。清除浏览器站点数据会移除该站点的本地档案。

## 成就图鉴

初次打开成就页时展示公开图鉴，账号进度未知。已有档案时恢复所选账号。列表支持小类筛选、隐藏已完成项和搜索，搜索同时匹配当前语言与简体中文。按 `/` 聚焦搜索，按 `Esc` 关闭详情。详情可对照各语言原文、阶段关系及原始进度，翻译缺失时会明确提示。星声统计只计单项成就奖励，不含分类奖励和成就星数。

开发启动与构建会从 `data/achievement-catalog.json` 生成公开图鉴和缓存哈希。浏览器将校验、解压后的图鉴缓存在 IndexedDB。可以用 `mise exec -- pnpm generate:catalog` 单独生成。

运行 `mise exec -- pnpm achievement:sync` 更新图鉴，无需传版本号。脚本复用热更新检测核对官方版本和本机挂载的补丁（可用 `WUWA_CLIENT` 指定 Client 目录）。检测失败或本机补丁与官方不一致时停止写入，不改动地图检测基线。第三方导出版本与官方不同只会提示警告，图鉴及新增成就的版本取自 `scripts/echo-map/lib/game-source.ts` 固定修订的 `Resource Version`。

脚本从游戏表提取基础数据、多语言文本和互斥关系，结合 `src/data/roles.json` 识别角色需求。已有 ID 保留历史版本（包括空值），新增主菜单成就取资源的主次版本，如 `4.0`。单份快照无法区分跨版本漏掉的新增成就。排除规则仍由 `src/data/achievement-exclusions.json` 单独提供，展示时按账号进度计算。

`mise exec -- pnpm achievement:sync --check` 只比对当前固定快照，不要求它是最新版本，也不写入图鉴。设置 `WUWA_MAP_OFFLINE=1` 可用本地缓存和图鉴记录的版本离线比对。

## 声骸地图

按合鸣套装和 COST 筛选声骸，选定目标后可生成路线或导出路线图。网页和桌面都通过 Web Worker 调用 Rust WASM。点位与多语言文本随界面发布。首次显示远程图片和导出未缓存的地图需要联网。

Git 中的 `data/echo-map/source/echo-spawns.json` 保存筛选后、合并前的野外实体，`map-points.json` 保存聚落、导航点、楼层连接和地区信息。开发启动和构建会自动生成 `data/build/game-points.json`，无需安装游戏。只调整合并算法时，可运行 `mise exec -- pnpm map:build:points` 单独生成点位。输入数据和生成代码的 SHA-256 缓存键保存在 `artifacts/echo-map/points-cache.json`，键匹配且产物存在时跳过生成。

运行 `mise exec -- pnpm map:points` 从本机游戏的 Client 目录和固定版本的配置更新点位、图标与十种语言文本。可用 `WUWA_CLIENT` 指定 Client 目录，生成图标需要 FFmpeg。`mise exec -- pnpm map:sync` 还会同步声骸目录和底图配置。离线重建、图片分发与瓦片修正见[地图与图片资源](echo-map-local-resources.md)。
