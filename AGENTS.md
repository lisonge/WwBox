# 项目约定

修改网页或桌面 UI 前阅读 `docs/ui-conventions.md`，遵循其中的组件边界、命名、视觉与文案规范。基础组件统一采用 `WAbcXyz` 命名。桌面业务 UI 使用 React `/desktop`，宿主使用 Rust/Tauri。

使用 `mise exec --` 调用仓库固定版本的工具。不要为纯样式调整添加重复实现的测试。

纯前端修改完成后执行 `mise exec -- pnpm build:ui` 验证构建，产物会同步到 `src-tauri/target/debug/frontend/`，无需重新编译 Debug exe。涉及 Rust 代码或桌面宿主构建配置时，验证受影响端，并在整项需求的修改和验证完成后执行一次 `mise exec -- pnpm build:desktop:debug`，交付时提供生成的 exe 路径。Debug exe 运行时需要同级的 `frontend/` 目录。其他改动（如仅修改工具脚本或文档）只需进行相关验证。

业务状态和异步业务动作统一由 src/stores 下的 Zustand Store 管理。React 组件只保留临时 UI 状态；嵌套更新使用 Immer，通用 UI Hook 优先复用 ahooks。

网页、桌面及 setup 用户文案统一支持简体中文、繁体中文、英文、日文、韩文、德文、西班牙文、法文、葡萄牙文和泰文。网页与桌面使用 i18next/react-i18next 和 ww-ui/src/i18n 资源，原生窗口及弹窗复用同一份资源；语言状态由 usePreferencesStore（useLanguageStore 为兼容入口）统一管理和持久化，禁止新增硬编码用户文案及独立语言状态。setup 使用 NSIS 内置翻译及必要的补充语言文件，自动跟随系统语言，未匹配时使用英文，不读取应用语言偏好。项目自身生成的日志、调试输出和技术诊断统一英文，不参与国际化；面向用户的错误说明仍按界面语言翻译，外部日志、第三方错误、游戏数据及用户内容保留原文。

UI 强制规则：禁止原生 title 属性，提示统一使用 WTooltip；禁止 aria-*、role、tabIndex、htmlFor、SVG focusable 和读屏辅助标记。布局使用 div/span，不使用语义化布局组件；仅保留功能必要的原生元素。状态样式与测试定位使用 data-* 或组件类。

JavaScript 依赖统一声明在根 package.json 的 dependencies 中；子项目不声明依赖，不使用 devDependencies。

GitHub Release 页面中的更新说明仅提供简体中文和英文；供应用读取的更新清单 JSON 中，更新说明仍须包含上述十种语言，不因 Release 页面只展示中英双语而缩减。
