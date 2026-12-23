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

声骸、套装和定位点图标生成到 `local-assets/images/echo-map/icons/`。生成器按相对路径和 SHA-256 匹配 `data/echo-map/generated/image-assets.json`，将匹配的库街区 URL 写入目录和点位数据。普通构建只读已提交的数据，无需图片原件、网络上传或登录凭证。

遇到新增或变更图标时，运行 `mise exec -- pnpm map:images`，再重新运行相应的生成命令。发布脚本扫描地图图标和 `local-assets/images/achievement-icons/` 下的 WebP，复用相同内容的 URL，将新图片转为 PNG 上传并回读校验尺寸、像素和跨域响应头。上传使用本机 `.env` 的 `KURO_TOKEN` 和 `KURO_DEVCODE`。成就图标和角色头像的展示地址分别记录在 `src/data/image-links.json` 和 `src/data/roles.json`。

## 底图修正

底图默认使用库街区资源。`data/echo-map/supplemental/map-tile-overrides.json` 记录修正瓦片的地址和来源。目前六张修正图取自 4.0.8 解包贴图，原件保存在 `local-assets/images/echo-map/tiles/`。地图和路线导出共用原始尺寸的 CDN 图片。

`mise exec -- pnpm map:tile <瓦片ID> <本地PNG路径> <来源URL>` 校验瓦片 ID 和 1024×1024 尺寸，无损压缩并写入本地修正图。追加 `--upload` 会上传至库街区，验证跨域访问和像素一致后更新清单和修正配置。

## 尚未补齐的资源

- 独立来源的完整十种语言文本。每种语言仍有 427 个所需 ID 由 JSON 提供，SQLite 中已有的部分也需确认来源及版本。
- 独立来源的声骸、套装、地图标记、地区、楼层、传送、追踪、奖励、条件和活动配置。现有 27 张表仍来自缓存的第三方导出。
- 独立来源的声骸、套装及地图标记原图。当前 536 张图标仍有第三方来源。

`artifacts/map-local/report.json` 记录本次实际输入、来源和输出文本差异。`artifacts/map-local/text-coverage.json` 记录各语言覆盖情况与 SQLite 缺失文本 ID。SQLite 与缓存有冲突、必要表或已发布图标缺失时，命令会报告错误。官方底图仍来自库街区。
