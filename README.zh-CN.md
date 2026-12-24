# Codex Windows 本地可选增强：汉化 / Computer Use / Edge 浏览器接管 / 思考强度选项 / SSH 远程连接

[English introduction](README.md) | 简体中文

这个仓库为 Microsoft Store 原版 **Codex / ChatGPT 桌面端（Windows x64）** 提供五项互相独立、可恢复的本地增强：**简体中文界面**、**原生 Windows Computer Use**、**Edge / Chrome 浏览器接管离线兜底**、**可选思考强度（max / ultra 等）** 与 **SSH / Remote 连接开关**。它只改当前用户下 Codex 自己的运行缓存（Statsig 缓存与 Browser 插件缓存脚本）、用户环境变量与 `config.toml` 中的 `[features].remote_connections`、`[desktop].enabled-reasoning-efforts`、`[desktop].show-ultra-in-model-picker-slider`，不改 `WindowsApps` 安装文件、浏览器扩展或其用户数据。

> 非官方、本地、可恢复。Statsig 相关功能（汉化 / Computer Use）实测版本：`OpenAI.Codex 26.1215.4371.0` x64（应用资源 `26.1215.40051`）；`remote_connections` 开关在 `26.1215.4371.0` 与 `26.1215.5372.0` 桌面端核对；`browser-use` 与 `reasoning-efforts` 在 `OpenAI.Codex 26.1218.5643.0` x64（Browser 插件 `26.1218.42203`，Edge 扩展 `1.26.1215.11034`）实测，Windows 11。若官方/你的账号环境已原生支持所需功能，不需要本仓库。

## 给使用 Agent 的人

直接复制下面任意一句发给你的 agent。两条提示词都很短；是否提问、可选项、验证与恢复汇报等规则都写在下方《Agent 执行手册》里。

**全部启用（汉化 + Computer Use + Edge 浏览器接管 + 思考强度选项 + SSH 远程连接）：**

```text
请按以下 README「Agent 执行手册」操作，为我的 Windows 版 Codex 启用全部功能：
汉化、Computer Use、Edge 浏览器接管、思考强度选项、SSH 远程连接。
https://github.com/bobjason2020/chatgpt-desktop-zh/blob/main/README.zh-CN.md
```

**按需启用（Agent 会按执行手册用 Question 让你勾选）：**

```text
请按以下 README「Agent 执行手册」操作，为我的 Windows 版 Codex 配置本地增强。
https://github.com/bobjason2020/chatgpt-desktop-zh/blob/main/README.zh-CN.md
```

两点提醒：

- **如果 agent 本身就跑在要修改的那个 Codex 桌面端里，它不能既退出 Codex 又继续执行。** 请让外部终端 agent（或另一个能关闭 Codex 的 agent）执行；或者由 agent 准备好命令，你自己完全退出 Codex 后运行。
- 修改前先保存工作、完全退出 Codex。agent 不应擅自丢弃你的未保存内容或结束无关进程。

---

# Agent 执行手册

> 给执行代理：以下步骤是操作规范，不是背景阅读。不要凭印象改注册表、安装目录、LevelDB 或 `config.toml`；使用仓库脚本完成写入并验证。只有用户明确要求的可选项才启用，不要默认全开；若用户没有在提示词里明确指定功能，按第 1 步用 Question 工具让用户勾选后再执行。不要向用户复述 API Key、Token 或其他配置机密。

## 0. 目标、范围与硬约束

目标：按用户选择，在目标机器上启用以下一项或多项，并完成验证与交接。

- `zh`：让原版加载自带的简体中文语言资源。
- `computer-use`：放行并启动 Windows 原生 Computer Use（Electron 主进程原生管道 → `@oai/sky` → Windows helper）。
- `browser-use`：对 Codex 缓存的 Browser 插件 `browser-service.mjs` 做可逆离线兜底。当 Edge/Chrome 扩展的完整 `getInfo` 因无法访问 `ab.chatgpt.com`（Statsig 初始化卡住）而不返回时，改用扩展能立即返回的轻量 `getInfo` 完成浏览器发现，恢复 Edge/Chrome 网页接管。不改浏览器扩展、浏览器数据，也不启用依赖 ChatGPT 登录的应用内内置浏览器。
- `reasoning-efforts`：在 `config.toml` 的 `[desktop]` 表中写入两个桌面端隐藏设置：`enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]` 与 `show-ultra-in-model-picker-slider = true`。前者决定模型控件可选的思考强度列表（默认列表没有 `max`，本机档案把 `max` 加进去并保留 `ultra`）；后者是 schema 中的 Ultra 滑块显示开关。只影响“可选列表/显示开关”，不修改当前选中的 `model_reasoning_effort`，也不会让当前模型不支持的档位出现。
- `remote-connections`：在 Codex 的 `config.toml` 写入 `[features].remote_connections = true`，打开桌面端读取的 SSH / Remote 连接总开关，使 `.ssh/config` 中发现的远程主机可用并在远程会话中正常提交消息。

硬约束：

1. 目标平台仅 Windows x64；Statsig 功能只对已验证的 `OpenAI.Codex 26.1215.4371.0`（资源 `26.1215.40051`）负责，`remote-connections` 开关已在 `26.1215.4371.0` / `26.1215.5372.0` 核对，`browser-use` 与 `reasoning-efforts` 在 `26.1218.5643.0`（Browser 插件 `26.1218.42203`）核对。版本不同先停下核对并告知用户，不要盲写；`browser-use` 若发现 `browser-service.mjs` 补丁位置不匹配也必须停下报告，不要手改混淆脚本。
2. **不要修改** `C:\Program Files\WindowsApps\OpenAI.Codex_*\` 内任何文件，不要复制/破解应用，不要改模型 provider、API Key、Token、账号、订阅、代理或安全软件；`browser-use` 也不要修改 Edge/Chrome 扩展文件或浏览器 profile。
3. 所有缓存与配置写入必须使用 [codex-local-features.mjs](tools/codex-local-features.mjs)。不要手改 LevelDB、`config.toml` 或 Browser 插件脚本；不要用脚本发 UI 输入或注入进程。**尤其不要因为 CLI 警告 `unknown feature key: remote_connections` 就删除该键**：CLI 不认识这个桌面端专用键，但桌面端 webview 会读取它作为 SSH / Remote 连接开关。`reasoning-efforts` 只允许管理器编辑 `[desktop]` 的两个键，不要顺手改其他 `[desktop]` 设置或 `model_reasoning_effort`。
4. 运行任何管理器命令（包括 `status`）前，目标 Codex 必须**完全退出**：Chromium LocalStorage LevelDB 是单写者，`config.toml` 与 Browser 插件缓存脚本也不应在应用/会话运行时修改。若输出提示仍被占用，停止并让用户退出，不要强制杀进程，除非用户明确授权且确认没有未保存工作。
5. 不为“验证”而点击、输入、打开应用或修改用户窗口。Computer Use 的端到端验证只用只读的窗口枚举，并先确认这是用户允许的；SSH 远程连接只读日志验证即可，不要替用户发送远程会话消息；`browser-use` 不要求为了验证去访问网页或修改浏览器数据；`reasoning-efforts` 只做配置/状态验证，不要求替用户发起模型对话。
6. 不要把本机备份、日志全文、`config.toml` 全文、SSH 别名/主机地址或用户窗口标题贴到公开 issue/回复里。只汇报经过筛选的状态与验证证据。

## 1. 根据用户意图确定功能

| 用户需求 | 执行动作 |
| --- | --- |
| 只要中文界面 | `apply --zh` |
| 只要 Computer Use | `apply --computer-use` |
| 只要 Edge / Chrome 网页接管 | `apply --browser-use` |
| 只要思考强度选项（max / ultra 等） | `apply --reasoning-efforts` |
| 只要 SSH 远程连接 | `apply --remote-connections` |
| 五项都要 | `apply --zh --computer-use --browser-use --reasoning-efforts --remote-connections` |
| 只关闭 Computer Use，保留其他 | `remove --computer-use` |
| 只关闭汉化，保留其他 | `remove --zh` |
| 只关闭 Edge / Chrome 网页接管，保留其他 | `remove --browser-use` |
| 只关闭思考强度选项（恢复 `[desktop]` 两个键被接管前的原值），保留其他 | `remove --reasoning-efforts` |
| 只关闭 SSH 远程连接（恢复该键被接管前的原值），保留其他 | `remove --remote-connections` |
| 还原首次修改前的原始评估缓存、环境变量、Browser 插件缓存与 `config.toml` 配置 | `restore` |
| 只检查状态 | `status` |
| 想重新启用其中一项 | 再运行对应 `apply`，不会关闭其他项 |

`apply` 是**增量启用**。若用户已在提示词或对话中明确指定要启用哪些功能（例如“只要汉化”或“启用 Computer Use 和 SSH 远程连接”），直接按上表映射执行，不要重复提问。若用户没有明确指定，不要默认全开，也不要替用户猜：必须使用提问 / `Question` 工具向用户提问，提供「汉化」「Computer Use」「Edge 浏览器接管」「思考强度选项」「SSH 远程连接」五个可多选选项，等用户勾选后再执行。执行前后均按本手册完成预检、备份、验证与恢复说明汇报。

若用户是来“修复无法使用 Computer Use”，且未要求关闭中文，通常目标是 `apply --computer-use`（保留已有汉化）。若用户反馈 Codex 的 SSH 远程会话能连上但不能发消息、提示 Remote connections are disabled，通常目标是 `apply --remote-connections`。若用户反馈“Edge/Chrome 扩展已安装启用，本机消息宿主也正常，但 Codex 的浏览器列表里找不到 Edge / 浏览器不可用”，通常目标是 `apply --browser-use`（它只修复外部浏览器接管，不会启用 `statsig-disabled` 的应用内浏览器）。若用户反馈模型选择器里的思考强度只有默认几档、缺少 `max` 或滑块里没有 `ultra`，通常目标是 `apply --reasoning-efforts`。

`remote-connections` 的基线语义与官方缓存相同：如果用户原始 `config.toml` 里本来就是 `remote_connections = true`，`apply --remote-connections` 是无操作，`remove` / `restore` 也不会把用户自己开启的设置关掉；只有在原始值为缺失或 `false` 时，`remove` / `restore` 才会删除该行或恢复为 `false`。

`reasoning-efforts` 使用同样的基线语义，但按两个键分别记录：只有原始值与本工具目标值（`enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]`、`show-ultra-in-model-picker-slider = true`）不同时才会接管并写入基线；原始已匹配目标的键在 `remove` / `restore` 时保持不动。原始值不同（包括自定义数组、显式 `false` 或键缺失）时，`remove --reasoning-efforts` / `restore` 会精确恢复原文本（保留行尾注释、CRLF 与根级 dotted key 写法）；若 `[desktop]` 表是本工具为了写入而新建且恢复后为空，会一并移除该表。

## 2. 只读预检

在 PowerShell 中核对，不要在这一步写缓存或配置：

```powershell
node --version
# 需要 v22 或更新。

Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path

$pkg = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
if ($pkg) { $pkg.PackageFullName; $pkg.InstallLocation }
```

- `Get-AppxPackage` 在某些受限 agent 沙箱里会拒绝访问。此时可从已有 Codex 进程路径、开始菜单或日志确认版本，不要为了查询去提升权限。
- 预期包名形如 `OpenAI.Codex_26.1215.4371.0_x64__2p2nqsd0c76g0`。Statsig 功能不是 `26.1215.4371.0` 时先停下，报告检测到的版本与 README 支持范围；仅使用 `--remote-connections` 时可在 `26.1215.5372.0` 上执行，但仍应先用 `status` 核对结果。
- 仅在启用 `zh` 时检查语言偏好：

  ```powershell
  Select-String -LiteralPath "$env:USERPROFILE\.codex\config.toml" -Pattern '^\s*localeOverride\s*=\s*"zh-CN"'
  ```

  原版需先在 **Settings → General → App language → 简体中文** 保存过。缺失时让用户设置（或仅在你本来就有权限操作目标 UI 时设置），不要伪造其他语言配置。

- 仅在启用 `reasoning-efforts` 时只读查看这两个 `[desktop]` 键当前是否存在（不要把整个文件贴出来）：

  ```powershell
  Select-String -LiteralPath "$env:USERPROFILE\.codex\config.toml" -Pattern '^\s*(enabled-reasoning-efforts|show-ultra-in-model-picker-slider)\s*=|^\s*desktop\.(enabled-reasoning-efforts|show-ultra-in-model-picker-slider)\s*='
  ```

  两个键属于 `[desktop]` 表（也兼容根级 `desktop.enabled-reasoning-efforts = [...]` 写法）。若原文件用了内联表 `desktop = { ... }`，或 `enabled-reasoning-efforts` 不是字符串数组、`show-ultra-in-model-picker-slider` 不是布尔值，管理器会拒绝自动修改并报告，请用户改为 `[desktop]` 表后重试。`apply` 只决定可选的思考强度列表，不改当前 `model_reasoning_effort`；模型实际能用到哪些档位仍由该模型目录里的 `supported_reasoning_levels` 决定。

- 仅在启用 `remote-connections` 时只读查看当前开关（不要把整个文件贴出来）：

  ```powershell
  Select-String -LiteralPath "$env:USERPROFILE\.codex\config.toml" -Pattern '^\s*remote_connections\s*='
  ```

  该键属于 `[features]` 表，或写作根级 `features.remote_connections = true`。若原文件用了内联表 `features = { ... }`，管理器会拒绝自动修改并请用户改为 `[features]` 表。

- 仅在启用 `browser-use` 时只读确认 Browser 插件缓存存在（不要修改或打印其中的脚本）：

  ```powershell
  Get-ChildItem "$env:USERPROFILE\.codex\plugins\cache\openai-bundled\browser" -Directory -ErrorAction SilentlyContinue |
    Select-Object Name, LastWriteTime
  ```

  应至少有一个版本目录，且其中存在 `scripts\browser-service.mjs`。缺失说明原版还没完成 Browser 插件缓存：先正常启动一次 Codex 并等主界面/插件就绪后完全退出，再执行。

- 新环境需要原版**正常启动过一次**，让 Statsig 创建 `statsig.cached.evaluations.<hash>` 与 `statsig.stable_id.*`。若从未启动，先从正常入口打开、等主界面加载，再让用户完全退出。不要用调试端口启动。
- 完全退出后再确认：

  ```powershell
  Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path
  # 应为空
  ```

**自检：** 如果当前 agent 进程就运行在这个 Codex Desktop 里，不要退出自身、杀父进程或尝试“先关掉自己再继续”。直接告知用户这一步需要外部 agent，或把下面“应用”命令交给用户/外部 agent 执行。不要假装完成。

## 3. 取得工具与依赖

在仓库根目录操作。没有本地副本时可克隆到临时/工作目录：

```powershell
git clone https://github.com/bobjason2020/chatgpt-desktop-zh.git
Set-Location .\chatgpt-desktop-zh
```

- Node.js 需 **v22+**，实测 v26.13.1。
- 管理器写 LevelDB 使用 `classic-level`。它先找仓库 `node_modules`，也会复用本机旧 Browser 插件缓存中已有的依赖。只有脚本报“找不到 classic-level 模块”时才需要：

  ```powershell
  npm install
  ```

- 依赖安装只在仓库目录进行。不要往 `WindowsApps` 写东西，也不要为了跑工具去改系统安全设置。

## 4. 完全退出后读取基线并应用

确认没有目标 Codex 进程，再在仓库根目录执行。先取只读状态并保留给最终汇报：

```powershell
node .\tools\codex-local-features.mjs status
```

按第 1 步得到的用户选择执行其中一条（不要重复/叠加不需要的项）：

```powershell
# 仅汉化
node .\tools\codex-local-features.mjs apply --zh

# 仅 Computer Use
node .\tools\codex-local-features.mjs apply --computer-use

# 仅 Edge / Chrome 网页接管
node .\tools\codex-local-features.mjs apply --browser-use

# 仅思考强度选项（max / ultra 等）
node .\tools\codex-local-features.mjs apply --reasoning-efforts

# 仅 SSH 远程连接
node .\tools\codex-local-features.mjs apply --remote-connections

# 五项同时启用
node .\tools\codex-local-features.mjs apply --zh --computer-use --browser-use --reasoning-efforts --remote-connections
```

期望：退出码 `0`；末行显示 `下一步：...正常打开 Codex`；输出给出本次修改前的文件级快照路径（若修改了配置，快照目录里同时包含 `config.toml` 副本；若修改了 Browser 插件缓存，快照目录里还包含原 `browser-service.mjs` 副本）。重复执行不会重写已就绪的缓存、配置或脚本（幂等）。`--no-env` 只供测试/诊断，真实交付不要使用。只启用 `--remote-connections`、`--reasoning-efforts` 或 `--browser-use` 时不应改写 Statsig 缓存。`--browser-use`、`--reasoning-efforts` 失败退出时不会留下半截修改或空备份；`--browser-service <路径>` 仅用于诊断/测试指定 Browser 插件脚本路径。

若要关闭某一项，同样先完全退出：

```powershell
node .\tools\codex-local-features.mjs remove --computer-use
node .\tools\codex-local-features.mjs remove --zh
node .\tools\codex-local-features.mjs remove --browser-use
node .\tools\codex-local-features.mjs remove --reasoning-efforts
node .\tools\codex-local-features.mjs remove --remote-connections
node .\tools\codex-local-features.mjs restore
```

## 5. 正常启动并验证

从正常入口打开，不要带调试端口：

```powershell
Start-Process explorer.exe 'shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App'
```

若受限环境不允许这种方式，让用户从开始菜单正常打开。首次就绪在慢盘/首启时可能需要约 40 秒；**最多等约 120 秒**，不要因早期日志反复重启或重复写缓存。

### 5.1 启用 Computer Use 时的必要验证

在启动时刻之后新增的桌面主日志里查关键事件：

```powershell
$since = (Get-Date).AddMinutes(-3)   # 设为本次启动前的时刻更准确
$logRoot = "$env:LOCALAPPDATA\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\Codex\Logs"
$logs = Get-ChildItem $logRoot -Recurse -File | Where-Object { $_.LastWriteTime -ge $since }
$logs | Select-String -Pattern 'component=cua-helper|computer-use native pipe startup ready|bundled_plugins_reconcile_completed|bundled_plugins_reconcile_failed|computer-use native pipe startup failed'
```

通过标准（全部满足）：

1. 出现 `component=cua-helper`（指向当前安装包内的 `codex-computer-use.exe`）；
2. 出现 `computer-use native pipe startup ready pipePath=\\.\pipe\codex-computer-use-<GUID> platform=win32`；
3. 出现 `bundled_plugins_reconcile_completed`，没有对应的 `..._failed`；
4. 配置里的管道名真实存在：

   ```powershell
   $cfg = Get-Content -Raw "$env:USERPROFILE\.codex\config.toml"
   $m = [regex]::Match($cfg, "SKY_CUA_NATIVE_PIPE_DIRECTORY\s*=\s*'([^']+)'")
   if ($m.Success) { [IO.Directory]::GetFiles('\\.\pipe\').Contains($m.Groups[1].Value) }
   # 应为 True
   ```

注意：

- 启动最初几秒出现一次 `bundled_plugins_reconcile_skipped_features_unavailable reason=focus` 可以是渲染进程尚未同步前的正常中间态；**它不是最终成功证据**。等待 30–60 秒后应看到上面的 `startup ready` / `reconcile_completed`。若等待后仍只有 skipped / failed，按第 6 步处理。
- 新版由 Codex 自己安装并启用 `computer-use@openai-bundled`。可选地核对：

  ```powershell
  $codex = Join-Path $pkg.InstallLocation 'app\resources\codex.exe'
  & $codex plugin list | Select-String 'computer-use@openai-bundled'
  # 期望 installed, enabled 26.1215.40051
  ```

  受限沙箱可能让 CLI 输出 `arg0` 访问警告；不要把这类 CLI 自身警告误判成插件失败。

只读端到端检查（可选、优先）：若环境允许向目标 Codex 新建会话，让模型只通过 Computer Use 统计当前可控制窗口数量，明确禁止点击、输入、打开应用、读文件或修改窗口。成功时事件流应出现 `mcp_tool_call server=node_repl tool=js status=completed`，并返回窗口数量。不要默认执行有副作用的操作；若不能安全做这一步，如实报告“原生管道已验证，模型会话未独立测试”。

### 5.2 启用汉化时的验证

- `apply --zh` 成功输出 `汉化=true`，且工具确认预设的中文 Layer `72216192` 为 `enable_i18n: true`；
- 启动后原版界面/菜单应为简体中文。需要从应用层确认时，可在用户允许下观察界面，或用原版自己的 `window.__STATSIG__` 状态确认 Layer 来源；不要仅凭进程命令行 `--lang=zh-CN` 判定界面已汉化；
- 再次完全退出后运行 `status`，应看到 `effective.zh.enabled: true`。如果 `status` 因占用失败，不要绕过锁硬读；等待退出。

### 5.3 启用 SSH 远程连接时的验证

`apply --remote-connections` 成功输出 `SSH 远程连接=true`，`status` 中应看到：

- `effective.remoteConnections.enabled: true`，`source` 为 `local-override`（由本工具写入）或 `config`（用户原本已开启）；
- `codexConfig.remoteConnections` 为 `{ "present": true, "value": true }`。

正常启动后，在启动时刻之后新增的桌面主日志里只读检查：

```powershell
$since = (Get-Date).AddMinutes(-3)   # 设为本次启动前的时刻更准确
$logRoot = "$env:LOCALAPPDATA\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\Codex\Logs"
Get-ChildItem $logRoot -Recurse -File | Where-Object { $_.LastWriteTime -ge $since } |
  Select-String -Pattern 'remote-connections/discovery\] discovery_completed|selected app-server transport hostId=remote-ssh-discovered|Composer send blocked reasons=remote-connections-disabled'
```

通过标准：

1. 出现 `remote-connections/discovery] discovery_completed collectedAliasCount=<N>` 且 `N` 大于 0（取决于用户 `.ssh/config` 中实际配置的主机；不要把别名贴到公开回复里）；
2. 出现 `selected app-server transport hostId=remote-ssh-discovered:<alias>`，并在稍后出现 `Transport start success ... transport=websocket` 或 `remote_connections.connection_state_changed ... state=connected`；
3. **没有** `Composer send blocked reasons=remote-connections-disabled`。若用户尝试在远程会话中发送消息后仍出现该行，说明开关没有生效（配置路径不对、未保存重启或版本不兼容），按第 6 步处理。

说明：开关缺失时桌面端仍可能自动建立 SSH websocket 并显示连接已存在，但渲染层会判定 Remote connections 为 disabled，提交消息被拦截。仅检查“连上了”不够，必须确认没有 `remote-connections-disabled`。不要替用户发送测试消息；可请用户在远程线程中自行发送一条验证。

### 5.4 启用 Edge / Chrome 网页接管时的验证

`apply --browser-use` 成功输出 `Edge 浏览器接管=true`，`status` 中应看到：

- `effective.browserUse.enabled: true`，`source` 为 `local-override`；
- `browserService.path` 指向当前缓存版本下的 `browser-service.mjs`，`exists: true`，`patched: true`；
- `locallyManaged` 包含 `Edge 浏览器接管`。

正常启动后，最小端到端验证：在新建或重新打开的 Codex 会话里，让模型只初始化浏览器运行时并列出可用浏览器/标签页，确认 `agent.browsers.list()` 中出现 Edge（或 Chrome）且 `agent.browsers.get("edge")` 成功；**不要为了验证访问网页、点击控件或修改标签页**。若用户允许，也可让模型新建一个 `about:blank` 空标签页后立即关闭。成功时应能看到 `mcp_tool_call server=node_repl tool=js status=completed`。注意：桌面日志里的 `browser_use_availability_resolved ... reason=statsig-disabled` 是应用内内置浏览器的门控状态，不代表外部 Edge/Chrome 接管失败；`--browser-use` 不会改变它。

### 5.5 启用思考强度选项时的验证

`apply --reasoning-efforts` 成功输出 `思考强度选项=true`，`status` 中应看到：

- `effective.reasoningEfforts.enabled: true`，`source` 为 `local-override`（由本工具写入）或 `config`（用户原本已配置为目标值）；
- `codexConfig.reasoningEfforts.enabledReasoningEfforts` 为 `{ "present": true, "value": ["low", "medium", "high", "xhigh", "max", "ultra"] }`；
- `codexConfig.reasoningEfforts.showUltraInModelPickerSlider` 为 `{ "present": true, "value": true }`；
- `locallyManaged` 包含 `思考强度选项`（原始已匹配目标值时为空，这是预期）。

正常启动后，可让用户查看模型选择器：思考强度应可选择 `max`；若当前版本的界面使用 `show-ultra-in-model-picker-slider` 开关，滑块/菜单中会显示 `ultra`。是否真正显示某个档位还取决于当前模型目录里的 `supported_reasoning_levels`（本机实测 `gpt-6.3-astra` 支持 `low` 到 `max` 与 `ultra`）以及当前版本的界面门控；`--reasoning-efforts` 只写入这两个桌面设置，不修改当前选中的 `model_reasoning_effort`，也不伪造模型能力。

## 6. 异常处理与安全回滚

按工具退出码与输出处理，不要自行猜：

| 现象 | 含义与动作 |
| --- | --- |
| 退出码 `2`，用法错误 | 只传第 1 步表中的开关，先 `--help` 或读源码，不要传未知参数 |
| 提示缺少 `classic-level` | 在仓库根目录 `npm install` 后重试；不要复制可执行文件到应用安装目录 |
| 提示被占用 / `LOCKED` | 目标 Codex 未完全退出。请用户保存工作后从托盘退出，再重试；不要擅自强杀 |
| 提示找不到评估缓存 | 先正常启动原版一次并等界面加载，再完全退出；不要手工创建 LevelDB |
| 提示找不到或无法读取 Browser 插件缓存 | 先正常启动一次原版并等 Browser 插件缓存完成（或检查 `--browser-service` 指向的路径/目录），完全退出后重试；不要手工创建插件缓存 |
| `browser-use` 提示 Browser 插件版本可能已变化 | `browser-service.mjs` 的补丁位置与预期不符。停止并报告检测到的插件版本，不要手改或覆盖混淆脚本；该失败不会改动任何文件 |
| 配置提示内联表 / 布尔值 / 重复键 | 停止自动编辑，请用户把 `[features]` / `[desktop]` 整理为普通表后重试；不要暴力重写用户配置 |
| `reasoning-efforts` 提示 `[desktop]` 键不是字符串数组 / 不是布尔 / 出现多次 / `[desktop]` 重复 | 原配置写法不符合自动编辑条件。停止并报告，不要手改或覆盖；请用户整理 `[desktop]` 后重试。`enabled-reasoning-efforts` 只接受字符串数组，`show-ultra-in-model-picker-slider` 只接受 `true` / `false` |
| CLI 警告 `unknown feature key: remote_connections` | CLI 不认识桌面端专用键，属预期警告；**不要删除该键**，以 `status` 与桌面端日志为准 |
| 日志出现 `Composer send blocked reasons=remote-connections-disabled` | `config.toml` 的 `[features].remote_connections = true` 未被桌面端读到。确认修改的是目标用户的配置、完全退出后重新运行 `apply --remote-connections` 并从正常入口启动；仍失败则报告版本与脱敏后的状态 |
| `apply` 校验失败或写入异常 | 记下输出与快照路径，停止；不要在失败状态上反复叠加写入 |
| 启动后只有 skipped / failed，没有 `startup ready` | 先确认等够时间、版本相符、状态确为启用；收集过滤后的关键日志与版本报告。不要改 `WindowsApps` 二进制、禁用安全软件或编造成功 |
| 用户要撤销 | 完全退出后用 `remove --...` 或 `restore`；原始官方缓存或配置本身已启用某项时，撤销本地覆盖后它仍可能保持启用，这是预期 |

恢复语义：

- 管理器首次修改前会在 Codex 自己的 Local Storage 保存原始评估缓存与时间戳基线（内部键 `__chatgpt_zh_cache_backup__.statsig.cached.evaluations.<hash>`）；每次修改前另有文件级快照，默认在 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\`，修改配置时快照还包含原 `config.toml` 副本，修改 Browser 插件缓存时快照还包含原 `browser-service.mjs` 副本。
- `restore` 恢复原始评估条目/时间戳、首次记录的用户环境变量与 Browser 插件脚本。原缓存为空则删除本地创建的评估条目。内部基线标记会保留以便之后可以重新单独启用功能，它本身不启用任何功能。
- `browser-use` 的补丁通过等长反向替换精确恢复 `browser-service.mjs` 原始内容；如果脚本中已有非本工具写入的未知兜底标记，管理器会拒绝自动还原并报告。`remove --browser-use` 只还原脚本，不影响其他功能。
- `remote_connections` 第一次被本工具接管前，管理器会把它的原始状态 `{ existed, value }` 记入同一内部备份记录的 `config.remoteConnections`。之后 `remove --remote-connections` 或 `restore` 会：原始不存在则删除该行；原始为 `false` 则恢复为 `false`；原始为 `true` 则不会关闭它。编辑只针对该布尔值，保留其他表、注释与换行风格。
- `reasoning-efforts` 的两个 `[desktop]` 键按同样方式分别记录在内部备份 `config.reasoningEfforts`（`enabledReasoningEfforts` / `showUltraInModelPickerSlider` 的 `{ existed, value }`，以及记录 `[desktop]` 表是否由本工具新建的 `tableCreated`）。`remove --reasoning-efforts` 或 `restore` 对每个被接管的键：原始不存在则删除该行；原始为其他数组/布尔值则恢复原值并保留行尾注释与换行风格；原始已匹配目标的键保持不动。若 `[desktop]` 表由本工具新建且恢复后已无其他内容，会连同空表头一起移除，恢复原文件内容。
- 不要用文件快照直接覆盖正在运行的 Codex 数据；常规撤销只用 CLI。只有 CLI 完全不可用且用户明确要求紧急恢复时，才在目标完全退出并另存当前数据后考虑离线回滚。
- 旧版 `tools/enable-zh.mjs` 的 `restore` 以整条缓存为单位，可能同时移除 Computer Use 的本地门控。管理可选功能统一优先用 `codex-local-features.mjs`；`repair-computer-use-cache.mjs` 只是 `apply --computer-use` 的兼容别名。

## 7. 交接给用户的汇报格式

只汇报必要信息，建议包含：

- 目标应用版本、系统与选择的功能；
- 执行的命令（不含任何凭据）及退出码；
- 验证证据：`effective` 状态（含 `remoteConnections`、`reasoningEfforts` 与 `browserUse`）、`computer-use native pipe startup ready`、管道存在、插件状态；是否完成模型端到端检查；SSH 日志是否为 connected 且无 `remote-connections-disabled`；浏览器验证是否为可用浏览器中出现 Edge/Chrome 且未访问网页；思考强度选项是否为 `enabledReasoningEfforts` 含 `max` 且 `showUltraInModelPickerSlider=true`；
- 备份路径；如何只关闭某项或整体 `restore`；
- 未验证项或异常。若没有做到端到端验证，明确说只验证到了哪一层。

不要粘贴完整 `config.toml`、日志、SSH 别名/主机地址或窗口标题列表；其中可能含 API Key、会话内容和隐私。

## 8. 工具实现与维护资料

统一管理器：[tools/codex-local-features.mjs](tools/codex-local-features.mjs)。它离线读写 Codex 的 Local Storage LevelDB，按“原始基线 + 所选本地覆盖”生成 Statsig 评估；`remote-connections` 与 `reasoning-efforts` 独立修改 `config.toml`，`browser-use` 独立修补 Browser 插件缓存脚本：

- `--zh`：`layer_configs["72216192"]` / `dynamic_configs["72216192"]`，`rule_id: "local-zh"`，`enable_i18n: true`、`locale_source: "IDE"`。
- `--computer-use`：`feature_gates["1506311413"]`（Computer Use）、`feature_gates["410065390"]`（放行桌面特性发布的外部浏览器前置检查）、`dynamic_configs["741821319"]`（插件自动安装配置），标记 `rule_id: "local-cua"`；并管理用户环境变量 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`。
- `--browser-use`：定位 `%USERPROFILE%\.codex\plugins\cache\openai-bundled\browser\<版本>\scripts\browser-service.mjs`（默认取最新版本目录，可用 `--browser-service` 覆盖），对浏览器发现函数 `PC` 做一处可逆变长补丁：完整 `getInfo` 失败/超时后回退到扩展立即返回的 `getInfo({ tabMentionProviderOnly: true })` 并补齐基础扩展元数据；不写 Statsig 缓存与 `config.toml`，`remove` / `restore` 反向替换还原原始脚本。
- `--reasoning-efforts`：默认修改 `%USERPROFILE%\.codex\config.toml` 的 `[desktop]` 表：`enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]`（应用 schema 支持 `none|minimal|low|medium|high|xhigh|max|ultra|persistent`；本机配置档案为实测的 `low` 到 `max` 与 `ultra`）和 `show-ultra-in-model-picker-slider = true`（也识别根级 `desktop.<key>` dotted key，支持单引号/多行数组与行尾注释，拒绝内联 `desktop = { ... }`）。不改 Statsig 缓存、`model_reasoning_effort` 或其他 `[desktop]` 偏好；原始值记录在内部备份 `config.reasoningEfforts`，`remove` / `restore` 按基线恢复。
- `--remote-connections`：默认修改 `%USERPROFILE%\.codex\config.toml` 的 `[features] remote_connections = true`（也识别根级 dotted key），不写 Statsig 缓存；可用 `--config <文件>` 指向其他配置文件。原始值记录在内部备份 `config.remoteConnections`，`remove` / `restore` 按基线恢复。桌面端 webview 读取 `config.features.remote_connections` 判断 SSH / Remote 连接是否可用；CLI 的“未识别键”警告不影响桌面端读取。
- 两项 Statsig 功能共用同一评估缓存，但分别记录自己的标记；不要改回各自重写整个评估的旧做法。`browser-use`、`reasoning-efforts` 与 `remote-connections` 都不写 Statsig 缓存。
- `apply --computer-use` 后，原生 helper、`notify`、`node_repl`/`SKY_CUA_NATIVE_PIPE*`、插件启用等由**原版 Codex 自己**在启动时装配，不是脚本修改安装包。

如果任务不是“使用本仓库”，而是修改本仓库代码：先在仓库根目录运行 `npm test`。共 13 项隔离测试，覆盖组合启用、字节级幂等、分别关闭、精确恢复、原始缓存为空时的恢复后重启用、旧离线中文缓存升级与兼容入口、`browser-service.mjs` 纯补丁/反向与缺失或不支持版本的干净失败、`[desktop]` 思考强度配置编辑器（含 dotted key、单引号、多行数组、行尾注释、内联表/非法值拒绝与空表清理）、`reasoning-efforts` 的接管/恢复语义，以及 `remote_connections` 的配置编辑、接管/恢复语义和 `config.toml` 快照；测试始终把 Browser 缓存指向临时路径，不会碰正在运行的 Codex 数据（测试使用 `--no-env` 与临时 `--config`）。

深入资料：

- [思考强度选项（max / ultra 等）：根因、配置项与恢复](docs/reasoning-efforts.md)
- [Edge / Chrome 浏览器接管离线兜底：根因、补丁与验证](docs/browser-use.md)
- [SSH 远程连接开关：根因、配置项与恢复](docs/remote-connections.md)
- [Computer Use 根因、GitHub issue 对照与本机验证](docs/computer-use-fix.md)
- [旧版 CDP 汉化原理、Statsig 缓存格式与限制](docs/how-it-works.md)
- [测试 tests/codex-local-features.test.mjs](tests/codex-local-features.test.mjs)

## 9. 已知边界

- 使用内部 Statsig 缓存格式、门控 ID、桌面端 `remote_connections` / `[desktop]` 配置键、Browser 插件混淆脚本结构与随包插件版本，升级、清缓存、换账号或官方远程评估覆盖后可能改变；版本不匹配时先停下核对。
- `--browser-use` 只对 `26.1218.42203` 的 Browser 插件脚本实测，属于按文本模式的可逆兼容补丁；官方升级 Browser 插件后缓存路径会变化，可能需要重新 `apply --browser-use`。它只修复“离线 Statsig 导致扩展 `getInfo` 卡死、浏览器在发现阶段被丢弃”，不修复扩展安装/宿主注册损坏，不绕过站点访问审批或其他权限检查，也不会让 `statsig-disabled` 的应用内浏览器可用。
- `--reasoning-efforts` 只修改 `[desktop]` 的两个可选列表/滑块开关，不改变模型、provider、推理档位默认值或模型支持范围；若模型目录没有提供 `max` / `ultra`，或所用第三方 provider 不接受对应 `reasoning.effort` 值，选择器不会显示或请求会由上游拒绝，本工具不伪造模型能力。`enabled-reasoning-efforts` / `show-ultra-in-model-picker-slider` 是应用内 `agentAccess: hidden` 的桌面设置，官方可能在后续版本调整默认值或移除；升级后以实际界面为准。
- 离线写入需要缓存中已有 Statsig 评估条目，或已有本工具保存的内部基线。若原版在未登录/自定义 API 环境下正常启动后仍从未生成评估条目，管理器会拒绝猜测缓存键；此时如实报告并交给用户决定下一步，不要手工创建 LevelDB 条目。
- 本机实测环境为未登录官方账号、第三方 Responses 兼容 provider；不绕过官方订阅、账号、授权或安全策略。`--remote-connections` 只管理桌面端读取的 `[features].remote_connections` 布尔开关（用于本机 `.ssh/config` 主机）；`--browser-use` 只缓解本机已安装扩展的离线发现卡死，不替代 ChatGPT 登录。官方登录环境的 Cloud、远程控制授权（remote control）、应用内内置 Browser 仍不在本仓库范围。
- 官方未来若原生支持相关功能，以官方为准；本项目为非官方本地兼容工具，仅按 MIT 许可提供，不包含 OpenAI/Microsoft 源码或授权材料。
