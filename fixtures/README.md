# 测试样本

常规 Rust 测试使用内存数据或临时目录，不依赖真实账号和游戏安装。网页交接测试使用 Rust `transfer-test-host` 生成的虚构账号：

```powershell
mise exec -- pnpm publish:test-host
mise exec -- pnpm exec playwright test handoff.spec.ts --project desktop
```

虚构档案位于 `artifacts/transfer-fixtures/`，可随时重新生成。根目录 `pnpm test:e2e` 会先完成这一步。

Rust 采集回归可通过 `verify-capture DIRECTORY` 重放保存的 NetTrace、对象地址和内存读取记录，详见 [采集库说明](../crates/rust-probe/README.md)。测试输出位于根目录 `artifacts/` 或子项目的测试结果目录。
