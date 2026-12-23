# 工作区维护

## 目录职责

| 目录 | 用途 |
| --- | --- |
| src/ | 网页与桌面共用的 React UI，包含工具箱首页、成就、声骸地图和设置 |
| src-tauri/ | Rust/Tauri 桌面宿主 |
| crates/ | 协议、采集库、传输服务与路线规划计算核心 |
| scripts/desktop/ | 桌面构建、绑定生成与验证脚本 |
| data/ | 原始静态成就目录及声骸地图源数据 |
| src/data/ | 前端业务配置、派生清单与 CDN 链接 |
| docs/ | 使用、开发与研究文档 |
| research/ | 离线静态字符串核验 |
| fixtures/local/ | 本机固定测试样本，不提交 |
| artifacts/ | 导出与采集产物，不提交 |
| .tools/ | 本机工具、缓存和研究材料，不提交 |

根目录的 `artifacts/` 可能包含账号导出和原始采集记录，清理时应按用途区分这些文件与可重建的测试输出。桌面构建产物位于 `src-tauri/target/release/`，发布包位于 `artifacts/release/`，正式测试的固定输入位于 [fixtures/local](../fixtures/README.md)。

`src/app` 提供应用页面，`features/achievements` 和 `features/settings` 分别承载成就与设置功能，`platform` 对接宿主，`components/ui` 提供基础组件，`stores` 管理业务状态。网页与桌面共用 `/` 首页、`/achievements` 成就、`/achievements/export` 采集和 `/settings` 设置路由。声骸地图位于 `/echo-map`。
