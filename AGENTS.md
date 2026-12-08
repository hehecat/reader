# AGENTS.md

- 离线环境跑 Cargo 加 `--offline`；不要在 `cargo check` 与 `cargo test` 间来回切换（会触发重复编译）。
- 若 `sccache` 因 `~/.cache` 不可写失败，前置 `RUSTC_WRAPPER="" SCCACHE_DISABLE=1`。
- `rust-embed` 编译期需要 `backend/web-ui/dist/` 存在；改完前端同步到该目录。
- 所有可机检仓库约束（工具链对齐、Windows `getrandom` 配置、`.gitignore`、`bookSource`/`bookSourceUrl` 契约）由 `backend/tests/repo_invariants.rs` 与 CI 强制校验。
