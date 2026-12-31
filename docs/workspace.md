# 工作区维护

## 目录职责

| 目录 | 用途 |
| --- | --- |
| src/ | 网页与桌面共用的 React UI，包含工具箱首页、成就、任务、声骸地图和设置 |
| src-tauri/ | Rust/Tauri 桌面宿主 |
| crates/ | 协议、采集库、传输服务与路线规划计算核心 |
| scripts/desktop/ | 桌面构建、绑定生成与验证脚本 |
| data/ | 成就、任务、物品目录及声骸地图源数据 |
| src/data/ | 前端业务配置、派生清单与 CDN 链接 |
| docs/ | 使用、开发与研究文档 |
| research/ | 离线静态字符串核验 |
| fixtures/ | [测试样本说明](../fixtures/README.md) |
| artifacts/ | 导出与采集产物，不提交 |
| .tools/ | 本机工具、缓存和研究材料，不提交 |

根目录的 `artifacts/` 可能包含账号导出和原始采集记录，清理时应按用途区分这些文件与可重建的测试输出。桌面构建产物位于 `src-tauri/target/release/`，发布包位于 `artifacts/release/`。

页面入口和前端目录见[网页使用](frontend.md)。
