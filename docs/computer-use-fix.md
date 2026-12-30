# Windows 版 Codex Desktop：Computer Use 修复与可选本地增强

> 实测环境：Microsoft Store 版 `OpenAI.Codex 26.1215.4371.0`（x64），Windows 11，中文界面，未登录官方账号、使用第三方 Responses 兼容 provider。
> 首次修复：2026-12-19。项目更新：统一管理器扩展为“汉化 / Computer Use / Edge 浏览器接管 / 思考强度选项 / SSH 远程连接”分别可选；2026-12-24 新增 Browser 插件离线发现兜底 `--browser-use`（见 [browser-use.md](browser-use.md)）与思考强度选项 `--reasoning-efforts`（见 [reasoning-efforts.md](reasoning-efforts.md)）。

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

最初的修复脚本是 `repair-computer-use-cache.mjs`，只会在已有中文合成缓存上补 Computer Use 门控。为了便于开源给不同需求的用户，项目现在提供统一管理器 [`tools/codex-local-features.mjs`](../tools/codex-local-features.mjs)，管理五项互相独立的功能：

| 需求 | 命令（先完全退出 Codex） |
| --- | --- |
| 只启用汉化 | `node tools/codex-local-features.mjs apply --zh` |
| 只启用 Computer Use | `node tools/codex-local-features.mjs apply --computer-use` |
| 只启用 Edge / Chrome 网页接管 | `node tools/codex-local-features.mjs apply --browser-use` |
| 只启用思考强度选项（max / ultra 等） | `node tools/codex-local-features.mjs apply --reasoning-efforts` |
| 只启用 SSH 远程连接 | `node tools/codex-local-features.mjs apply --remote-connections` |
| 五项都启用 | `node tools/codex-local-features.mjs apply --zh --computer-use --browser-use --reasoning-efforts --remote-connections` |
| 关闭 Computer Use、保留其他 | `node tools/codex-local-features.mjs remove --computer-use` |
| 关闭汉化、保留其他 | `node tools/codex-local-features.mjs remove --zh` |
| 关闭 Edge / Chrome 网页接管、保留其他 | `node tools/codex-local-features.mjs remove --browser-use` |
| 关闭思考强度选项、保留其他 | `node tools/codex-local-features.mjs remove --reasoning-efforts` |
| 关闭 SSH 远程连接、保留其他 | `node tools/codex-local-features.mjs remove --remote-connections` |
| 恢复首次修改前的缓存、环境变量、Browser 插件缓存与配置 | `node tools/codex-local-features.mjs restore` |
| 查看受管项、有效值和备份 | `node tools/codex-local-features.mjs status` |

旧的 `node tools/repair-computer-use-cache.mjs` 仍可用，现在是 `apply --computer-use` 的兼容别名，不会关闭已有汉化。

### 统一管理器如何保持五项独立

`--zh` 与 `--computer-use` 写同一个 Statsig 缓存条目，不能各自直接覆盖；`--remote-connections` 与 `--reasoning-efforts` 独立读写 `config.toml` 的不同表；`--browser-use` 独立可逆地修补 Browser 插件缓存脚本 `browser-service.mjs`。统一管理器在首次修改前保存原始评估缓存与时间戳基线，并在首次接管 `remote_connections` / `reasoning-efforts` 配置时记录其原始状态；每次根据“原始基线 + 当前启用的本地功能”生成：

- `--zh`：设置 `dynamic_configs["72216192"]` 与 `layer_configs["72216192"]` 为 `rule_id: "local-zh"`、`enable_i18n: true`、`locale_source: "IDE"`；
- `--computer-use`：设置 `feature_gates["1506311413"]`、`feature_gates["410065390"]` 与 `dynamic_configs["741821319"]` 为 `rule_id: "local-cua"` 的放行值，并设置当前用户环境变量 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`；
- `--browser-use`：只修改 `%USERPROFILE%\.codex\plugins\cache\openai-bundled\browser\<版本>\scripts\browser-service.mjs`，在完整 `getInfo` 失败/超时时回退到扩展立即返回的轻量 `getInfo` 并补齐基础扩展信息，不改浏览器扩展、浏览器数据、Statsig 缓存或 `config.toml`；详见 [Edge / Chrome 浏览器接管离线兜底](browser-use.md)；
- `--reasoning-efforts`：在 `%USERPROFILE%\.codex\config.toml` 的 `[desktop]` 下写入/恢复 `enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]` 与 `show-ultra-in-model-picker-slider = true`，不改 Statsig 缓存、`model_reasoning_effort` 或其他 `[desktop]` 偏好；按两个键分别记录原始值，详见 [思考强度选项（max / ultra 等）](reasoning-efforts.md)；
- `--remote-connections`：在 `%USERPROFILE%\.codex\config.toml` 的 `[features]` 下写入/恢复 `remote_connections = true|false`（原始不存在则删除该行），不改 Statsig 缓存；详见 [SSH 远程连接开关说明](remote-connections.md)；
- 原始缓存里的真实门控、其他 Layer、动态配置、时间戳元数据在修改和恢复时都会保留；`config.toml` 的其他表、注释与换行风格、`browser-service.mjs` 的其他内容也会保留；
- `apply` 只增开所选项，`remove` 只关闭指定项，`restore` 回到原始基线并恢复原环境变量、Browser 插件脚本与配置值。

基线同时存于 Codex 自己的 Local Storage 键 `__chatgpt_zh_cache_backup__.statsig.cached.evaluations.<hash>`（含 `config.remoteConnections` 与 `config.reasoningEfforts` 原始状态）；因此即使原始状态在 Statsig 缓存里没有评估条目，`restore` 后仍可凭基线记忆重新单独启用 Computer Use。每次修改前另有物理快照，默认位于 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\`，修改配置时快照还包含原 `config.toml` 副本，修改 Browser 插件缓存时快照还包含原 `browser-service.mjs` 副本。

旧版 `enable-zh.mjs` 继续保留为 CDP 兼容工具，并已改为合并保留现有 `feature_gates` / `dynamic_configs` / `layer_configs`，重复跑汉化不会再清空 Computer Use 门控。其旧 `restore` 仍恢复整个原始评估缓存，因此同时管理多项功能时推荐统一管理器。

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

`npm test`（`tests/codex-local-features.test.mjs`）在临时 LevelDB、临时 `config.toml` 与临时 Browser 插件脚本上进行状态转换，不动正在运行的 Codex。共 17 项测试（含汉化包自动发现与门控探测），已验证：

- 基线为真实官方风格评估缓存时：未知/原有门控、动态配置、Layer、元数据都保留；
- 仅 `--zh`、仅 `--computer-use`、仅 `--browser-use`、仅 `--reasoning-efforts`、仅 `--remote-connections` 及组合启用；
- 重复启用完全幂等，不更新时间戳、不改原始字节；
- `remove --computer-use` 只清本地 Computer Use 项并保留中文；`remove --zh` 保留 Computer Use；`remove --browser-use` 精确还原脚本且保留其他项；`remove --reasoning-efforts` 精确还原 `[desktop]` 两个键且保留其他项；`remove --remote-connections` 按基线恢复配置且不影响其他项；
- `restore` 精确恢复原始评估数据、元数据、`browser-service.mjs` 与 `config.toml`；
- 原始评估为空时，恢复后仍可单独启用 Computer Use，再恢复为空；
- 对旧版 `local-zh` 合成缓存升级；`repair-computer-use-cache.mjs` 别名不关闭中文；
- `browser-use` 补丁纯函数幂等且可逐字节反向；仅启用它时不改写 Statsig 缓存与 `config.toml`，快照包含原 `browser-service.mjs`；缺失缓存或未来插件布局不匹配时干净失败且不留下修改；
- `[desktop]` 思考强度配置编辑器：只改目标键，保留其他 `[desktop]` 偏好、注释、CRLF、dotted key、单引号与多行数组；补齐/更新后反向还原原文；原始已匹配时 apply/remove/restore 均不改动；仅部分匹配时只接管不同键；`[desktop]` 表由工具新建时恢复会清理空表；内联表、非法类型、重复键与重复表均被拒绝；
- `remote_connections` 配置编辑只改目标布尔值，保留其他表、注释、CRLF 与根级 dotted key；原始为 `true` 时 apply/remove/restore 均不关闭它，原始为 `false` 时 remove 精确恢复；
- 用户环境变量逻辑在正式运行中管理，隔离测试传 `--no-env` 且始终用临时 `--config` 与临时 `--browser-service`，不会改本机注册表、配置或真实 Browser 插件缓存。

## 边界与更新后处理

- 依赖当前版本的 Statsig 缓存格式、门控 ID、插件资源结构、Browser 插件混淆脚本模式、桌面端 `[desktop]` 隐藏设置名与用户 `localStorage`。Statsig 门控只对 `26.1215.4371.0`（应用资源 `26.1215.40051`）实测，`browser-use` 与 `reasoning-efforts` 只对 `26.1218.5643.0`（Browser 插件 `26.1218.42203`）实测；未来更新、清缓存、换账号或远程 Statsig 成功下发真实评估后可能需要重新检查或重跑。
- 首次使用统一管理器时，原版应已启动过一次并生成 Statsig 评估缓存条目；若原缓存为空，`restore` 后会记住内部基线名称，可直接重新启用任意功能。完全未初始化的新配置请先正常打开一次原版。`browser-use` 还要求 Browser 插件缓存已经生成。
- 统一管理器需要 `classic-level`：优先使用仓库 `node_modules`，也会自动发现旧版 Browser 插件缓存里的依赖。msix 包内不保证某路径始终存在，公开仓库用户可按 [中文 README](../README.md) 在根目录 `npm install`。
- 环境变量只影响 Windows 原生 Computer Use。本机未登录官方账号，官方账号/订阅相关的应用内内置 Browser（Statsig 门控）、Cloud、远程控制授权等不在修复范围；不绕过任何授权。外部 Edge/Chrome 扩展接管由可选项 `--browser-use` 单独缓解（见 [Edge / Chrome 浏览器接管离线兜底](browser-use.md)），它不修改扩展文件或浏览器数据，也不绕过站点访问审批；可选思考强度（`max` / `ultra` 等）由可选项 `--reasoning-efforts` 单独管理（见 [思考强度选项（max / ultra 等）](reasoning-efforts.md)），不修改模型、provider 或当前选中档位；SSH 本地连接开关由可选项 `--remote-connections` 单独管理，见 [SSH 远程连接开关说明](remote-connections.md)。
- `[features].remote_connections = true` 是**桌面端渲染层（webview）读取的 SSH / Remote 连接总开关**，不能用 CLI 的“未识别特性键”警告来判断它无效。删除后桌面端仍可能自动建立 SSH 连接，但 `config.features.remote_connections` 缺失会让界面判定 Remote connections 为 disabled，提交消息时被 `remote-connections-disabled` 拦截。首次修复曾误删它导致 SSH 远程会话不可用，随后已恢复，并把它作为独立可选项纳入 `--remote-connections`：只有用户明确要求时才会写入，`remove` / `restore` 按首次接管前的原值恢复。未改用户的模型 provider、API Key 或模型。
- 修复不改 `webview.asar`、`app.asar`、`ChatGPT.exe`、`codex.exe` 或 `WindowsApps` 中任何文件；`browser-use` 只写当前用户 `.codex\plugins\cache` 下的 `browser-service.mjs`，不改 Edge/Chrome 扩展及其 profile。
