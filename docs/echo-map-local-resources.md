# 地图与图片资源

## 选择生成方式

| 目标                         | 操作                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| 使用仓库现有数据开发或构建   | 直接按[开发指南](development.md)运行。点位从已提交的源数据生成，无需安装游戏、上传图片或提供登录凭证。 |
| 更新游戏点位、文本或底图配置 | 见[共享前端](frontend.md)中的声骸地图章节。                                                            |
| 从已有明文资源离线重建       | 运行 `mise exec -- pnpm map:local`，生成声骸目录、点位、图标和十种语言文本，沿用已有底图配置。         |
| 更新远程图片                 | 先更新对应的图标或瓦片，再同步其他语言使用的图片版本。                                                 |

## 离线重建

[本地同步脚本](../scripts/echo-map/sync-local.ts)按顺序执行目录同步、点位生成、文本导出和数据校验，禁用导出进程的网络请求。需要已有本地资源及缓存。

SQLite 默认读取 `artifacts/map-text/recheck/ConfigDB`，PNG 默认读取 `artifacts/map-text/g4`，分别可用 `WUWA_MAP_TEXT_DB` 和 `WUWA_MAP_TEXTURES` 指定已有目录。地图标记使用现有 `artifacts/marker-sprites` 缓存。JSON 优先读取固定版本缓存，离线模式下缺失的表可读取已有根缓存。

`artifacts/map-local/report.json` 记录本次运行的输入、来源、图标统计和输出文本差异。`artifacts/map-local/text-coverage.json` 记录各语言覆盖情况与 SQLite 缺失文本 ID。SQLite 与缓存有冲突、必要表或已发布图标缺失时，命令会报告错误。

## 地图标记

4.0.8 的 `UIResources/Common/Atlas/WorldMapIcon` 第 2 页包含“全息战略·魔影”和“匿迹消声”，第 4 页包含刻托、波莱莫斯和划定时代之锚的彩色地图标记。PNG 没有精灵名称索引。两种玩法按相邻编号推定，三个首领按头像核对。`data/echo-map/supplemental/marker-atlas.json` 保存核对后的页码和 RGBA 指纹。导出器按 128 像素图块和 4 像素间隔扫描，匹配后裁剪，结果和未匹配 ID 见 `artifacts/map-marks/atlas/index.json`。同页换位无需修改坐标，换页或像素变化需要重新核对映射。

图集和独立贴图均未命中时，可在 `data/echo-map/supplemental/markers/<图标 ID>.png` 提供补图。离线报告的 `markerCounts` 分别统计独立贴图、图集切片、手动补图和缺失项。

## 图标发布

声骸、套装和定位点图标生成到 `local-assets/images/echo-map/icons/`。生成器按相对路径和 SHA-256 匹配 `data/echo-map/source/image-assets.json`，将匹配的库街区 URL 写入目录和点位数据。普通构建只读已提交的数据，无需图片原件、网络上传或登录凭证。

地图或成就图标变更后，运行 `mise exec -- pnpm map:images`，再重新运行相应的生成命令。声骸头像使用 96px WebP Q80，合鸣、导航和成就图标仍以 PNG 上传。上传使用本机 `.env` 的 `KURO_TOKEN` 和 `KURO_DEVCODE`，复用相同内容的 URL 并回读校验。

物品或角色头像变更后，运行 `mise exec -- pnpm item:images`。普通物品使用 64px WebP Q80，与地图共用的声骸头像沿用 96px 版本。角色头像通过游戏角色表的 `SkinId` 复用默认时装的物品图标。`item:images` 和 `item:sync` 都会刷新 `src/data/roles.json` 的头像链接，后者只读取已发布的图标清单。

## 底图瓦片

`data/echo-map/source/map-data.json` 中的 `source.tileUrls` 以地图状态 ID 和瓦片路径为键，记录库街区 WebP 地址。组装地图数据时先应用 `data/echo-map/supplemental/map-tile-overrides.json` 中的修正图，再根据界面语言选择 CDN。地图显示与路线导出使用同一套地址。官方资源版本哈希用于同步和标识原始数据。

`mise exec -- pnpm map:base` 同步新版本后，运行 `mise exec -- pnpm map:tiles` 发布瓦片，再运行 `mise exec -- pnpm map:points`。发布脚本跳过修正图，将官方 WebP 缓存到 `local-assets/images/echo-map/tiles/<资源哈希>/`。

`data/echo-map/source/tile-urls.json` 按 WebP 文件的 SHA-256 保存官方瓦片和修正图的库街区链接，保留历次发布的记录。换电脑或清空缓存后，相同内容仍可复用原链接。只有出现新哈希时才需要上传凭证。发布脚本回读校验内容、格式和跨域响应头后更新清单。普通构建离线检查当前瓦片链接是否已收录。

`mise exec -- pnpm map:tile <瓦片ID> <本地PNG路径> <来源URL>` 校验瓦片 ID 和 1024×1024 尺寸，使用本地 FFmpeg 以质量 75 压缩为 WebP。追加 `--upload` 会复用已有链接或上传新图，校验通过后更新清单和修正配置。

## 多语言图片分发

简体中文界面使用库街区 CDN，其他语言通过[图片地址转换](../src/lib/image-cdn.ts)从 jsDelivr 加载 `lisonge/WwBox` 的图片。自动模式按解析后的界面语言选择。网页和桌面共用 `src/data/image-revision.json` 记录的完整提交哈希。

更新库街区图片和本地资源清单后，运行 `mise exec -- pnpm images:publish`。脚本读取本地地图和物品图标 WebP，角色头像与物品共用 `icons/` 中的同一个文件。其他图片按库街区链接缓存，在 GitHub 的 `images` 分支发布 `images/`、`icons/` 和 `tiles/` 三个目录。内容有变化时用新的无父提交覆盖分支，没有变化时复用原提交。提交哈希随应用代码一起发布。旧提交不再由分支保留，未被 jsDelivr 缓存的旧链接可能失效。

## 历史核验记录（4.0.8）

以下数字来自 4.0.8 点位和当时工作区的明文资源。其他版本的覆盖率以重新运行后生成的报告为准。

| 实际复用内容                 | 核验结果                                             |
| ---------------------------- | ---------------------------------------------------- |
| 十种语言的 30 个 SQLite 文件 | 每种语言提供 1,006 个所需文本 ID，完整性检查通过     |
| 已有多语言 JSON              | 每种语言补齐 427 个文本 ID，与 SQLite 重叠内容无差异 |
| 声骸和套装 PNG               | 293 张，本地以无损 WebP 保存                         |
| 地图标记和首领图标           | 238 张独立 PNG 和 5 张图集切片，共覆盖 1,746 个点位  |
| 既有配置 JSON                | 实际读取 27 张不同配置表                             |
| 本机可读关卡数据             | 继续由现有点位生成器直接读取                         |

当时未使用手动补图。六张修正瓦片来自 4.0.8 解包贴图，PNG 原件和压缩后的 WebP 保存在 `local-assets/images/echo-map/tiles/`。

此次离线重建仍依赖预先准备的第三方资源。SQLite 样本的来源及版本未经独立确认，每种语言另有 427 个文本 ID 由 JSON 补齐。27 张配置表来自缓存的第三方导出，536 张图标也包含第三方资源。
