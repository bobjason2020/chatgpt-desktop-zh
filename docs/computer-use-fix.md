# Windows 版 Codex Desktop：Computer Use 修复与可选本地增强

> 实测环境：Microsoft Store 版 `OpenAI.Codex 26.1215.4371.0`（x64），Windows 11，中文界面，未登录官方账号、使用第三方 Responses 兼容 provider。
> 首次修复：2026-12-19。项目更新：同一缓存管理扩展为“汉化 / Computer Use 分别可选”。

## 现象

中文界面已经正常，但 Computer Use 不可用。桌面端日志里反复只有：

```text
bundled_plugins_reconcile_skipped_features_unavailable reason=focus
```

没有插件安装、没有 `cua-helper` 解析，也没有 `computer-use native pipe startup ready`。此时并不是模型单方面“不愿意调用”，而是桌面端原生控制管道根本没有启动。

## 根因

1. 最初的离线汉化（旧版 `enable-zh.mjs`）写入的是一份**最小合成 Statsig 评估缓存**：`feature_gates: {}`，只用 `layer_configs["72216192"]` 开启 `enable_i18n`。在未登录官方账号的环境里，这能让中文显示，但其他所有 Statsig 功能门控也同时保持关闭。
2. `26.1215.4371.0` 的桌面主进程虽然识别 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`，但该覆盖依赖渲染进程先把桌面特性同步过来。同步 effect 要求外部浏览器门控 `410065390` 不处于 `statsig-disabled`，Computer Use 本身还读取 `1506311413`。空 `feature_gates` 使同步不执行，所以只设置环境变量仍然没有原生管道。
3. 升级也改变了旧修复脚本的假设：新版把 `@oai/sky` 与 `codex-computer-use.exe` 放在安装包的 `resources/cua_node`，`computer-use@openai-bundled` 只是随版本更新的技能/说明插件。继续按旧教程要求插件目录里存在 helper 或复用旧市场副本，已不适用。

## GitHub 检索结果

检索时没有可直接采用的官方修复，以下 issue 提供了定位依据：

- [#25253](https://github.com/openai/codex/issues/25253)：Windows 包内置插件齐全，但 Statsig 返回 `statsig-disabled`、运行时市场被裁剪；评论确认 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1` 能放行 Windows Computer Use，重启后可本地操作计算器。
- [#66124](https://github.com/openai/codex/issues/66124)：与本机日志高度相似的 `bundled_plugins_reconcile_skipped_features_unavailable reason=focus`、原生 pipe 从未就绪；仍开放，无官方修复。
- [#25220](https://github.com/openai/codex/issues/25220)：WindowsApps 加密文件复制失败导致内置插件整体不可用。本机插件文件只有普通 `Archive` 属性，不属于该故障，因此未重装或搬移 AppX 卷。
- [#28493](https://github.com/openai/codex/issues/28493)：提醒自定义 Responses provider 可能拿不到原生 `computer` 工具。本机新版通过 `node_repl` MCP 的 `@oai/sky` 服务接入，实际模型调用验证见下。

## 从单项修复到可选功能

最初的修复脚本是 `repair-computer-use-cache.mjs`，只会在已有中文合成缓存上补 Computer Use 门控。为了便于开源给不同需求的用户，项目现在提供统一管理器 [`tools/codex-local-features.mjs`](../tools/codex-local-features.mjs)：

| 需求 | 命令（先完全退出 Codex） |
| --- | --- |
| 只启用汉化 | `node tools/codex-local-features.mjs apply --zh` |
| 只启用 Computer Use | `node tools/codex-local-features.mjs apply --computer-use` |
| 两项都启用 | `node tools/codex-local-features.mjs apply --zh --computer-use` |
| 关闭 Computer Use、保留汉化 | `node tools/codex-local-features.mjs remove --computer-use` |
| 关闭汉化、保留 Computer Use | `node tools/codex-local-features.mjs remove --zh` |
| 恢复首次修改前的缓存与环境变量 | `node tools/codex-local-features.mjs restore` |
| 查看受管项、有效值和备份 | `node tools/codex-local-features.mjs status` |

旧的 `node tools/repair-computer-use-cache.mjs` 仍可用，现在是 `apply --computer-use` 的兼容别名，不会关闭已有汉化。

### 统一管理器如何保持两项独立

两项功能写同一个缓存条目，不能各自直接覆盖。统一管理器在首次修改前保存一份原始评估缓存与时间戳基线；每次根据“原始基线 + 当前启用的本地功能”重新生成：

- `--zh`：设置 `dynamic_configs["72216192"]` 与 `layer_configs["72216192"]` 为 `rule_id: "local-zh"`、`enable_i18n: true`、`locale_source: "IDE"`；
- `--computer-use`：设置 `feature_gates["1506311413"]`、`feature_gates["410065390"]` 与 `dynamic_configs["741821319"]` 为 `rule_id: "local-cua"` 的放行值，并设置当前用户环境变量 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`；
- 原始缓存里的真实门控、其他 Layer、动态配置、时间戳元数据在修改和恢复时都会保留；
- `apply` 只增开所选项，`remove` 只关闭指定项，`restore` 回到原始基线并恢复原环境变量值。

基线同时存于 Codex 自己的 Local Storage 键 `__chatgpt_zh_cache_backup__.statsig.cached.evaluations.<hash>`；因此即使原始状态在 Statsig 缓存里没有评估条目，`restore` 后仍可凭基线记忆重新单独启用 Computer Use。每次修改前另有物理快照，默认位于 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\`。

旧版 `enable-zh.mjs` 继续保留为 CDP 兼容工具，并已改为合并保留现有 `feature_gates` / `dynamic_configs` / `layer_configs`，重复跑汉化不会再清空 Computer Use 门控。其旧 `restore` 仍恢复整个原始评估缓存，因此同时管理两项功能时推荐统一管理器。

## 本机正常启动后由 Codex 自己完成的动作

统一管理器只写用户缓存与环境变量。正常启动后，新版 Codex 自己完成以下动作（不是手工改安装包）：

- 解析包内 `@oai/sky/bin/windows/codex-computer-use.exe` 为 `cua-helper`；
- 把 `openai-bundled` 运行时市场更新为 `26.1215.40051`，含 `browser`、`chrome`、`codex-app-tools`、`computer-use`、`latex`、`visualize`；
- 安装并启用 `computer-use@openai-bundled 26.1215.40051`；
- 在 `config.toml` 写入指向当前版本 helper 的 `notify`，以及 `node_repl` 的 `SKY_CUA_NATIVE_PIPE*`、`NODE_REPL_TRUSTED_SERVICES` 等运行环境；
- 创建随机命名的 `\\.\pipe\codex-computer-use-<GUID>`。

## 验证记录

### 本机 26.1215.4371.0 实际链路

1. 正常从开始菜单入口启动后，桌面主进程日志包含：

   ```text
   bundled_plugins_reconcile_started computerUseAutoInstall=false hasExternalPluginStateSync=true queued=false reason=startup
   component=cua-helper ...codex-computer-use.exe
   computer-use notify config ensure finished platform=win32 status=installed
   computer-use native pipe startup ready pipePath=\\.\pipe\codex-computer-use-<GUID> platform=win32
   bundled_plugins_reconcile_completed hasExternalPluginStateSync=true reason=startup
   ```

2. `codex plugin list` 显示 `computer-use@openai-bundled installed, enabled 26.1215.40051`。

3. 使用包内 `cua_node` 的 Node、真实管道路径与运行时环境调用 `@oai/sky` 的只读 `sky.list_windows()`，成功返回 8 个可控制窗口。

4. 使用配置中的实际第三方 provider 发起一次只读 Codex 测试，要求只通过 Computer Use 统计窗口数。事件流显示：

   ```text
   mcp_tool_call server=node_repl tool=js status=completed
   ```

   模型最终回复：“Computer Use 连接成功，当前共有 8 个可控制的窗口。”测试未点击、输入、读取文件或修改任何窗口。

5. 中文语言层在补入门控后仍为 `enable_i18n: true`，原中文显示保留。

### 隔离缓存自动化验证

`npm test`（`tests/codex-local-features.test.mjs`）在临时 LevelDB 副本上进行状态转换，不动正在运行的 Codex。已验证：

- 基线为真实官方风格评估缓存时：未知/原有门控、动态配置、Layer、元数据都保留；
- 仅 `--zh`、仅 `--computer-use`、两者同时启用；
- 重复启用完全幂等，不更新时间戳、不改原始字节；
- `remove --computer-use` 只清本地 Computer Use 项并保留中文；`remove --zh` 保留 Computer Use；
- `restore` 精确恢复原始评估数据和元数据；
- 原始评估为空时，恢复后仍可单独启用 Computer Use，再恢复为空；
- 对旧版 `local-zh` 合成缓存升级；`repair-computer-use-cache.mjs` 别名不关闭中文；
- 用户环境变量逻辑在正式运行中管理，隔离测试传 `--no-env`，不会改本机注册表。

## 边界与更新后处理

- 依赖当前版本的 Statsig 缓存格式、门控 ID、插件资源结构和用户 `localStorage`。只对 `26.1215.4371.0`（应用资源 `26.1215.40051`）实测；未来更新、清缓存、换账号或远程 Statsig 成功下发真实评估后可能需要重新检查或重跑。
- 首次使用统一管理器时，原版应已启动过一次并生成 Statsig 评估缓存条目；若原缓存为空，`restore` 后会记住内部基线名称，可直接重新启用任意功能。完全未初始化的新配置请先正常打开一次原版。
- 统一管理器需要 `classic-level`：优先使用仓库 `node_modules`，也会自动发现旧版 Browser 插件缓存里的依赖。msix 包内不保证某路径始终存在，公开仓库用户可按 README 在根目录 `npm install`。
- 环境变量只影响 Windows 原生 Computer Use。本机未登录官方账号，官方账号/订阅相关的应用内 Browser、Chrome 原生扩展桥、Remote、Cloud 等不在修复范围；不绕过任何授权。
- 旧配置里 `[features].remote_connections = true` 被当前 CLI 判为未识别键并忽略，不属于 Computer Use 的阻碍；首次修复时已移除该无效项。未改用户的模型 provider、API Key 或模型。
- 修复不改 `webview.asar`、`app.asar`、`ChatGPT.exe`、`codex.exe` 或 `WindowsApps` 中任何文件。
