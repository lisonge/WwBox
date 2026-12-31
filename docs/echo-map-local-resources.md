# 本地地图资源核验

本次核验使用 4.0.8 点位数据和工作区已有的明文资源。运行 `mise exec -- pnpm map:local` 可离线重新生成声骸目录、点位、图标和十种语言文本，沿用现有库街区底图配置。此命令会禁用导出进程的网络请求。

SQLite 默认读取 `artifacts/map-text/recheck/ConfigDB`，PNG 默认读取 `artifacts/map-text/g4`，分别可用 `WUWA_MAP_TEXT_DB` 和 `WUWA_MAP_TEXTURES` 指定已有目录。地图标记使用现有 `artifacts/marker-sprites` 缓存。JSON 优先读取固定版本缓存，离线模式下缺失的表可读取已有根缓存。

| 实际复用内容                 | 核验结果                                             |
| ---------------------------- | ---------------------------------------------------- |
| 十种语言的 30 个 SQLite 文件 | 每种语言提供 1,006 个所需文本 ID，完整性检查通过     |
| 已有多语言 JSON              | 每种语言补齐 427 个文本 ID，与 SQLite 重叠内容无差异 |
| 声骸和套装 PNG               | 293 张，本地以无损 WebP 保存                         |
| 地图标记和首领图标           | 238 张独立 PNG 和 5 张图集切片，共覆盖 1,746 个点位  |
| 既有配置 JSON                | 实际读取 27 张不同配置表                             |
| 本机可读关卡数据             | 继续由现有点位生成器直接读取                         |

SQLite 样本的原始来源未得到独立确认。JSON 和 PNG 缓存仍保留第三方导出的来源信息。当前流程可以离线重建，尚未实现所有源数据独立于第三方。

## 地图标记来源

4.0.8 的 `UIResources/Common/Atlas/WorldMapIcon` 第 2 页包含“全息战略·魔影”和“匿迹消声”，第 4 页包含刻托、波莱莫斯和划定时代之锚的彩色地图标记。PNG 没有精灵名称索引。两种玩法按相邻编号推定，三个首领按头像核对。`data/echo-map/supplemental/marker-atlas.json` 保存核对后的页码和 RGBA 指纹。导出器按 128 像素图块和 4 像素间隔扫描，匹配后裁剪，结果和未匹配 ID 见 `artifacts/map-marks/atlas/index.json`。同页换位无需修改坐标，换页或像素变化需要重新核对映射。

图集和独立贴图均未命中时，可在 `data/echo-map/supplemental/markers/<图标 ID>.png` 提供补图。离线报告的 `markerCounts` 分别统计独立贴图、图集切片、手动补图和缺失项。本次未使用手动补图。

## 图片发布

声骸、套装和定位点图标生成到 `local-assets/images/echo-map/icons/`。生成器按相对路径和 SHA-256 匹配 `data/echo-map/source/image-assets.json`，将匹配的库街区 URL 写入目录和点位数据。普通构建只读已提交的数据，无需图片原件、网络上传或登录凭证。

地图或成就图标变更后，运行 `mise exec -- pnpm map:images`，再重新运行相应的生成命令。声骸头像使用 96px WebP Q80，合鸣、导航和成就图标仍以 PNG 上传。上传使用本机 `.env` 的 `KURO_TOKEN` 和 `KURO_DEVCODE`，复用相同内容的 URL 并回读校验。

物品或角色头像变更后，运行 `mise exec -- pnpm item:images`。普通物品使用 64px WebP Q80，与地图共用的声骸头像沿用 96px 版本。角色头像通过游戏角色表的 `SkinId` 复用默认时装的物品图标。`item:images` 和 `item:sync` 都会刷新 `src/data/roles.json` 的头像链接，后者只读取已发布的图标清单。

## 海外图片发布

简体中文界面使用库街区 CDN，其他语言从 jsDelivr 加载 `lisonge/WwBox` 的图片。自动模式按解析后的界面语言选择。网页和桌面共用 `src/data/image-revision.json` 记录的完整提交哈希。

更新库街区图片和本地资源清单后，运行 `mise exec -- pnpm images:publish`。脚本读取本地地图和物品图标 WebP，角色头像与物品共用 `icons/` 中的同一个文件。其他图片按库街区链接缓存，在 GitHub 的 `images` 分支发布 `images/`、`icons/` 和 `tiles/` 三个目录。内容有变化时用新的无父提交覆盖分支，没有变化时复用原提交。提交哈希随应用代码一起发布。旧提交不再由分支保留，未被 jsDelivr 缓存的旧链接可能失效。

## 底图瓦片

网页、桌面和路线导出按地图 ID 和原始相对路径查找 `data/echo-map/source/map-data.json` 中的 `source.tileUrls`，直接加载库街区社区 CDN 上的 WebP。官方资源版本哈希只用于同步和标识原始数据。

`mise exec -- pnpm map:base` 同步新版本后，运行 `mise exec -- pnpm map:tiles` 发布瓦片，再运行 `mise exec -- pnpm map:points`。发布脚本跳过修正图，将官方 WebP 缓存到 `local-assets/images/echo-map/tiles/<资源哈希>/`。

`data/echo-map/source/tile-urls.json` 按 WebP 文件的 SHA-256 保存官方瓦片和修正图的库街区链接，保留历次发布的记录。换电脑或清空缓存后，相同内容仍可复用原链接。只有出现新哈希时才需要上传凭证。发布脚本回读校验内容、格式和跨域响应头后更新清单。普通构建离线检查当前瓦片链接是否已收录。

底图默认使用库街区资源。`data/echo-map/supplemental/map-tile-overrides.json` 记录修正瓦片的地址和来源。目前六张修正图取自 4.0.8 解包贴图，PNG 原件和压缩后的 WebP 保存在 `local-assets/images/echo-map/tiles/`。地图和路线导出直接加载已上传的 WebP 修正图。

`mise exec -- pnpm map:tile <瓦片ID> <本地PNG路径> <来源URL>` 校验瓦片 ID 和 1024×1024 尺寸，使用本地 FFmpeg 以质量 75 压缩为 WebP。追加 `--upload` 会复用已有链接或上传新图，校验通过后更新清单和修正配置。

## 尚未补齐的资源

- 独立来源的完整十种语言文本。每种语言仍有 427 个所需 ID 由 JSON 提供，SQLite 中已有的部分也需确认来源及版本。
- 独立来源的声骸、套装、地图标记、地区、楼层、传送、追踪、奖励、条件和活动配置。现有 27 张表仍来自缓存的第三方导出。
- 独立来源的声骸、套装及地图标记原图。当前 536 张图标仍有第三方来源。

`artifacts/map-local/report.json` 记录本次实际输入、来源和输出文本差异。`artifacts/map-local/text-coverage.json` 记录各语言覆盖情况与 SQLite 缺失文本 ID。SQLite 与缓存有冲突、必要表或已发布图标缺失时，命令会报告错误。官方底图仍来自库街区。
