# Rust 成就采集库与 CLI

Windows x64 采集库及独立 CLI，已作为同进程库接入 Tauri 客户端。通过游戏诊断命名管道采集 NetTrace v4/v5，关联 BulkType / BulkNode 找到 `AchievementModel`，再读取 Mono 对象布局并生成 v3 成就档案。采集链路由 Rust 实现，不依赖外部诊断工具。

支持的游戏运行时 SHA-256 定义在 `src/game.rs` 的 `RUNTIME_HASHES` 中。不会生成完整引用图；原始 `.nettrace` 和内存读取记录保存在指定输出目录，包含账号数据，勿提交或上传。

## 构建与运行

在仓库根目录：

```powershell
mise exec -- cargo build --release --manifest-path "crates/rust-probe/Cargo.toml"
mise exec -- cargo test --manifest-path "crates/rust-probe/Cargo.toml"
mise exec -- cargo clippy --manifest-path "crates/rust-probe/Cargo.toml" --all-targets -- -D warnings
```

在管理员终端中执行（游戏必须先正常退出）：

```powershell
& "./crates/rust-probe/target/release/wuwa-rust-probe.exe" launch "C:/Program Files/Wuthering Waves/Wuthering Waves Game/Wuthering Waves.exe" sd "artifacts/rust-capture"
```

资源档位为显式参数。包体类型优先从游戏的 `Client/Saved/LauncherBridge/PackageState.json` 读取。该文件不存在时，根据安装清单的 `appId` 和指定档位读取上级目录中库洛启动器的 `packageTypePrefs`。例如 SD 精简包使用 `-krqlv=sd -krpkg=min`，省略 `krpkg` 可能触发全量下载。缺少包体设置时该 CLI 报错，请先通过官方启动器完成配置。

CLI 等待当前游戏会话的成就同步和 UID，触发 GC 定位模型，间隔 1.5 秒读取两次快照，验证字段、字典版本、进度一致性、账号和资源指纹后写入 `achievements.json`。成功或失败均保留游戏运行。Ctrl+C 请求取消。直接 `capture PID OUT GAME_EXE` 依赖重新打开进程后的读取权限；实测游戏会拒绝这种读取，应使用 `launch` 保留启动句柄。

## 离线验证

`parse FILE` 离线解析事件，`heap PID OUT` 仅采集并定位模型。`fingerprint-parts GAME_EXE` 输出资源指纹输入；`replay FIRST_JSON SECOND_JSON UID FINGERPRINT OUT` 验证已有快照并生成档案，不启动或读取游戏。

普通测试覆盖压缩／非压缩事件头、截断、节点块丢失、格式版本、提前取消、UID 会话隔离、快照变化、元数据缓存与固定资源指纹。IPC 测试由 Rust 模拟端通过真实 Windows 命名管道响应，验证超时停止及连续采集，不需要外部托管进程。

`verify-capture DIRECTORY` 读取目录中的 `heap.nettrace`、`objects.json`、`first.json`、`second.json` 和对应的 `*-memory.json`，重新解析模型地址并重放内存读取，与已保存的预期快照比较。该回归不启动游戏；它是固定记录回归，不是第二套独立解析器。

```powershell
mise exec -- cargo run --manifest-path crates/rust-probe/Cargo.toml -- verify-capture artifacts/rust-capture/attempt-1
```

## 当前边界

- 只支持已验证的 Windows x64 运行时与 NetTrace v4/v5；不提供跨版本堆分析功能。
- 内存布局绑定已验证的游戏运行时，后续布局变化仍需重新验证。
- 资源指纹的文件排序使用系统 ICU，需要系统提供 `icu.dll`。
- 采集超时会请求停止 EventPipe，会话读写使用同步命名管道；尚未验证目标完全无响应时的硬性退出时限。
- 原始事件记录不会消除游戏自身的 GC、事件缓冲和停顿开销。
- 尚未在没有安装 .NET 的干净 Windows 系统中完成分发验收。

协议与行为参考：

- [Diagnostic IPC Protocol](https://github.com/dotnet/diagnostics/blob/main/documentation/design-docs/ipc-protocol.md)
- [NetTrace v4/v5 格式](https://github.com/microsoft/perfview/blob/main/src/TraceEvent/EventPipe/NetTraceFormat_v5.md)
- [dotnet-gcdump 采集实现](https://github.com/dotnet/diagnostics/blob/main/src/Tools/dotnet-gcdump/DotNetHeapDump/EventPipeDotNetHeapDumper.cs)
- [CLR 事件字段布局](https://github.com/microsoft/perfview/blob/main/src/TraceEvent/Parsers/ClrTraceEventParser.cs)

上述 .NET Foundation 源码采用 MIT 许可；本采集库按公开协议实现必要的采集子集。
