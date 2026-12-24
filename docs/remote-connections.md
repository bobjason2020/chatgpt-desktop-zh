# SSH / Remote 连接开关（`remote_connections`）

> 实测环境：Microsoft Store 版 `OpenAI.Codex` 桌面端 `26.1215.4371.0` 与 `26.1215.5372.0`（x64），Windows 11。
> 首次记录：2026-12-19。

## 现象

`~/.ssh/config` 与密钥都正常，Codex 日志中也出现过 SSH websocket 连接成功，但想在远程会话里发消息时，界面提示 **Remote connections are disabled**，桌面主日志记录：

```text
Composer send blocked reasons=remote-connections-disabled
```

这不是 SSH 密钥、网络或 `known_hosts` 的问题，也不等于远程连接条目不显示：连接可能已经建立，但渲染层禁用了远程会话的提交入口。

## 根因

`config.toml` 中有一个桌面端专用开关：

```toml
[features]
remote_connections = true
```

桌面渲染层（`webview.asar`）读取 `config.features.remote_connections` 来判断 SSH / Remote 连接是否可用；该键缺失或为 `false` 时，界面进入 disabled 状态并拦截发送（`composer.submit.remoteConnectionsDisabled` / `remote-connections-disabled`）。在 26.1215.4371.0 / 26.1215.5372.0 中，代码只在配置键缺失时才会回退到 Statsig 的对应门控；离线/未登录环境通常没有可用的远程评估，因此不能指望回退。

**注意：** 随包的 `codex.exe` CLI 并不注册这个键，执行 CLI 命令时可能出现类似 `unknown feature key: remote_connections` 的警告。这个警告只代表 CLI 不认识它，**不代表桌面端不读取它，更不能据此删除该键**。2026-12-19 的 Computer Use 修复过程中曾误删这一行，导致本机 SSH 远程会话再次不可用；恢复该行并重启 Codex 后，日志确认 `remote-ssh-discovered:<alias>` 重新 `Transport start success` / `state=connected`。

## 统一管理器的用法

`tools/codex-local-features.mjs` 将该项作为与 `--zh`、`--computer-use`、`--browser-use`、`--reasoning-efforts` 并列的可选功能，只在用户明确要求时启用：

```powershell
# 先完全退出 Codex
node tools/codex-local-features.mjs apply  --remote-connections
node tools/codex-local-features.mjs status
node tools/codex-local-features.mjs remove --remote-connections
node tools/codex-local-features.mjs restore
```

- 默认操作 `%USERPROFILE%\.codex\config.toml`（若设置了 `CODEX_HOME` 则用其下的 `config.toml`）；可用 `--config <文件>` 指定其他路径（测试/诊断用）。
- 只修改 `[features]` 表中的 `remote_connections` 布尔值（也兼容根级 dotted key `features.remote_connections = true`），保留其他表、注释与换行风格。遇到内联 `features = { ... }`、非布尔值或重复键会拒绝自动编辑。
- 首次需要改动它前，会把原状态 `{ existed, value }` 记录到内部备份键的 `config.remoteConnections`；每次修改前的文件级快照目录里同时保存一份原 `config.toml`（若存在）。
- 基线语义：
  - 原始没有该键：`apply` 写入 `true`，`remove` / `restore` 删除该行，恢复原始文件内容；
  - 原始为 `remote_connections = false`（可带注释）：`apply` 改为 `true`，`remove` / `restore` 恢复为 `false` 并保留注释；
  - 原始已经是 `remote_connections = true`：`apply` 判定已就绪、不修改；`remove` / `restore` 也不会关闭用户自己原本开启的开关。
- 只启用 `--remote-connections` 时不会改写 Statsig 评估缓存；它会创建/更新内部基线记录以便之后恢复。
- 管理器不会去改 `WindowsApps` 安装包、SSH 密钥或 `~/.ssh/config`。

## 正常启动后的验证

应用配置后从正常入口启动 Codex，在桌面主日志中核对：

- `remote-connections/discovery] discovery_completed collectedAliasCount=<N>`（`N` 取决于 `.ssh/config` 中的主机数）；
- `[ssh-websocket-v0] selected app-server transport hostId=remote-ssh-discovered:<alias>`；
- `Transport start success ... hostId=remote-ssh-discovered:<alias> transport=websocket` 或 `remote_connections.connection_state_changed ... state=connected`；
- 不应再出现 `Composer send blocked reasons=remote-connections-disabled`。

不要公开粘贴真实的 SSH 别名、主机地址或日志全文。`status` 中 `effective.remoteConnections.enabled` 应为 `true`，`source` 为 `local-override`（本工具写入）或 `config`（原本已开启）。

## 边界

- 该键是桌面端内部开关，未在官方文档中承诺稳定；应用升级后若代码改变，需要重新从对应版本的 `webview.asar` 核对。
- 只负责该本地开关，不涉及账号登录、官方 Cloud、远程控制授权（remote control）或绕过任何订阅/权限。
- 其他说明见根目录 [中文 README](../README.zh-CN.md) 与 [Computer Use 修复记录](computer-use-fix.md)。
