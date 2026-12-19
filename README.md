# Codex Windows 本地可选增强：汉化 / Computer Use

这个仓库为 Microsoft Store 原版 **Codex / ChatGPT 桌面端（Windows x64）** 提供两项互相独立、可恢复的本地增强：**简体中文界面**与 **原生 Windows Computer Use**。它只改当前用户下 Codex 自己的运行缓存（及 Computer Use 所需的用户环境变量），不改 `WindowsApps` 安装文件。

> 非官方、本地、可恢复。当前统一管理器实测版本：`OpenAI.Codex 26.1215.4371.0` x64（应用资源 `26.1215.40051`），Windows 11。若官方/你的账号环境已原生支持所需功能，不需要本仓库。

## 给使用 Agent 的人

直接复制下面任意一句发给你的 agent。第一条两项都启用；后面两条分别只启用其中一项：

```text
请先阅读并严格按 https://github.com/bobjason2020/chatgpt-desktop-zh 的 README「Agent 执行手册」操作，为我的 Windows 版 Codex 同时启用「汉化 + Computer Use」，先核对版本与前置条件、保留备份，完成后验证并汇报如何恢复。
```

只要中文界面：

```text
请先阅读并严格按 https://github.com/bobjason2020/chatgpt-desktop-zh 的 README「Agent 执行手册」操作，为我的 Windows 版 Codex 只启用「汉化」，先核对版本与前置条件、保留备份，完成后验证并汇报如何恢复。
```

只要 Computer Use：

```text
请先阅读并严格按 https://github.com/bobjason2020/chatgpt-desktop-zh 的 README「Agent 执行手册」操作，为我的 Windows 版 Codex 只启用「Computer Use」，先核对版本与前置条件、保留备份，完成后验证并汇报如何恢复。
```

两点提醒：

- **如果 agent 本身就跑在要修改的那个 Codex 桌面端里，它不能既退出 Codex 又继续执行。** 请让外部终端 agent（或另一个能关闭 Codex 的 agent）执行；或者由 agent 准备好命令，你自己完全退出 Codex 后运行。
- 修改前先保存工作、完全退出 Codex。agent 不应擅自丢弃你的未保存内容或结束无关进程。

---

# Agent 执行手册

> 给执行代理：以下步骤是操作规范，不是背景阅读。不要凭印象改注册表、安装目录或 LevelDB；使用仓库脚本完成写入并验证。只有用户明确要求的可选项才启用，不要默认全开。不要向用户复述 API Key、Token 或其他配置机密。

## 0. 目标、范围与硬约束

目标：按用户选择，在目标机器上启用以下一项或两项，并完成验证与交接。

- `zh`：让原版加载自带的简体中文语言资源。
- `computer-use`：放行并启动 Windows 原生 Computer Use（Electron 主进程原生管道 → `@oai/sky` → Windows helper）。

硬约束：

1. 目标平台仅 Windows x64；统一管理器只对已验证的 `OpenAI.Codex 26.1215.4371.0`（资源 `26.1215.40051`）负责。版本不同先停下核对并告知用户，不要盲写。
2. **不要修改** `C:\Program Files\WindowsApps\OpenAI.Codex_*\` 内任何文件，不要复制/破解应用，不要改模型 provider、API Key、Token、账号、订阅、代理或安全软件。
3. 所有缓存写入必须使用 [codex-local-features.mjs](tools/codex-local-features.mjs)。不要手改 LevelDB；不要用脚本发 UI 输入或注入进程。
4. 运行任何管理器命令（包括 `status`）前，目标 Codex 必须**完全退出**：Chromium LocalStorage LevelDB 是单写者。若输出提示仍被占用，停止并让用户退出，不要强制杀进程，除非用户明确授权且确认没有未保存工作。
5. 不为“验证”而点击、输入、打开应用或修改用户窗口。Computer Use 的端到端验证只用只读的窗口枚举，并先确认这是用户允许的。
6. 不要把本机备份、日志全文、配置全文或用户窗口标题贴到公开 issue/回复里。只汇报经过筛选的状态与验证证据。

## 1. 根据用户意图确定功能

| 用户需求 | 执行动作 |
| --- | --- |
| 只要中文界面 | `apply --zh` |
| 只要 Computer Use | `apply --computer-use` |
| 两项都要 | `apply --zh --computer-use` |
| 只关闭 Computer Use，保留汉化 | `remove --computer-use` |
| 只关闭汉化，保留 Computer Use | `remove --zh` |
| 还原首次修改前的原始评估缓存与环境变量 | `restore` |
| 只检查状态 | `status` |
| 想重新启用其中一项 | 再运行对应 `apply`，不会关闭另一项 |

`apply` 是**增量启用**。用户意图不明确时先问一句，不要默认全开。若用户是来“修复无法使用 Computer Use”，且未要求关闭中文，通常目标是 `apply --computer-use`（保留已有汉化）。

## 2. 只读预检

在 PowerShell 中核对，不要在这一步写缓存：

```powershell
node --version
# 需要 v22 或更新。

Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path

$pkg = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
if ($pkg) { $pkg.PackageFullName; $pkg.InstallLocation }
```

- `Get-AppxPackage` 在某些受限 agent 沙箱里会拒绝访问。此时可从已有 Codex 进程路径、开始菜单或日志确认版本，不要为了查询去提升权限。
- 预期包名形如 `OpenAI.Codex_26.1215.4371.0_x64__2p2nqsd0c76g0`。不是 `26.1215.4371.0` 就停下，报告检测到的版本与 README 支持范围。
- 仅在启用 `zh` 时检查语言偏好：

  ```powershell
  Select-String -LiteralPath "$env:USERPROFILE\.codex\config.toml" -Pattern '^\s*localeOverride\s*=\s*"zh-CN"'
  ```

  原版需先在 **Settings → General → App language → 简体中文** 保存过。缺失时让用户设置（或仅在你本来就有权限操作目标 UI 时设置），不要伪造其他语言配置。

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

# 两者同时启用
node .\tools\codex-local-features.mjs apply --zh --computer-use
```

期望：退出码 `0`；末行显示 `下一步：...正常打开 Codex`；输出给出本次修改前的文件级快照路径。重复执行不会重写已就绪的缓存（幂等）。`--no-env` 只供测试/诊断，真实交付不要使用。

若要关闭某一项，同样先完全退出：

```powershell
node .\tools\codex-local-features.mjs remove --computer-use
node .\tools\codex-local-features.mjs remove --zh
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

## 6. 异常处理与安全回滚

按工具退出码与输出处理，不要自行猜：

| 现象 | 含义与动作 |
| --- | --- |
| 退出码 `2`，用法错误 | 只传第 1 步表中的开关，先 `--help` 或读源码，不要传未知参数 |
| 提示缺少 `classic-level` | 在仓库根目录 `npm install` 后重试；不要复制可执行文件到应用安装目录 |
| 提示被占用 / `LOCKED` | 目标 Codex 未完全退出。请用户保存工作后从托盘退出，再重试；不要擅自强杀 |
| 提示找不到评估缓存 | 先正常启动原版一次并等界面加载，再完全退出；不要手工创建 LevelDB |
| `apply` 校验失败或写入异常 | 记下输出与快照路径，停止；不要在失败状态上反复叠加写入 |
| 启动后只有 skipped / failed，没有 `startup ready` | 先确认等够时间、版本相符、状态确为启用；收集过滤后的关键日志与版本报告。不要改 `WindowsApps` 二进制、禁用安全软件或编造成功 |
| 用户要撤销 | 完全退出后用 `remove --...` 或 `restore`；原始官方缓存本身已启用某项时，撤销本地覆盖后它仍可能保持启用，这是预期 |

恢复语义：

- 管理器首次修改前会在 Codex 自己的 Local Storage 保存原始评估缓存与时间戳基线（内部键 `__chatgpt_zh_cache_backup__.statsig.cached.evaluations.<hash>`）；每次修改前另有文件级快照，默认在 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\`。
- `restore` 恢复原始评估条目/时间戳和首次记录的用户环境变量。原缓存为空则删除本地创建的评估条目。内部基线标记会保留以便之后可以重新单独启用功能，它本身不启用任何功能。
- 不要用文件快照直接覆盖正在运行的 Codex 数据；常规撤销只用 CLI。只有 CLI 完全不可用且用户明确要求紧急恢复时，才在目标完全退出并另存当前数据后考虑离线回滚。
- 旧版 `tools/enable-zh.mjs` 的 `restore` 以整条缓存为单位，可能同时移除 Computer Use 的本地门控。管理可选功能统一优先用 `codex-local-features.mjs`；`repair-computer-use-cache.mjs` 只是 `apply --computer-use` 的兼容别名。

## 7. 交接给用户的汇报格式

只汇报必要信息，建议包含：

- 目标应用版本、系统与选择的功能；
- 执行的命令（不含任何凭据）及退出码；
- 验证证据：`effective` 状态、`computer-use native pipe startup ready`、管道存在、插件状态；是否完成模型端到端检查；
- 备份路径；如何只关闭某项或整体 `restore`；
- 未验证项或异常。若没有做到端到端验证，明确说只验证到了哪一层。

不要粘贴完整 `config.toml`、日志或窗口标题列表；其中可能含 API Key、会话内容和隐私。

## 8. 工具实现与维护资料

统一管理器：[tools/codex-local-features.mjs](tools/codex-local-features.mjs)。它离线读写 Codex 的 Local Storage LevelDB，按“原始基线 + 所选本地覆盖”生成 Statsig 评估：

- `--zh`：`layer_configs["72216192"]` / `dynamic_configs["72216192"]`，`rule_id: "local-zh"`，`enable_i18n: true`、`locale_source: "IDE"`。
- `--computer-use`：`feature_gates["1506311413"]`（Computer Use）、`feature_gates["410065390"]`（放行桌面特性发布的外部浏览器前置检查）、`dynamic_configs["741821319"]`（插件自动安装配置），标记 `rule_id: "local-cua"`；并管理用户环境变量 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`。
- 两项共用同一 Statsig 评估缓存，但分别记录自己的标记；不要改回各自重写整个评估的旧做法。
- `apply --computer-use` 后，原生 helper、`notify`、`node_repl`/`SKY_CUA_NATIVE_PIPE*`、插件启用等由**原版 Codex 自己**在启动时装配，不是脚本修改安装包。

如果任务不是“使用本仓库”，而是修改本仓库代码：先在仓库根目录运行 `npm test`。测试在隔离的临时 LevelDB 上覆盖组合启用、字节级幂等、分别关闭、精确恢复、原始缓存为空时的恢复后重启用、旧离线中文缓存升级与兼容入口；不得修改正在运行的 Codex 数据来跑测试（测试使用 `--no-env`）。

深入资料：

- [Computer Use 根因、GitHub issue 对照与本机验证](docs/computer-use-fix.md)
- [旧版 CDP 汉化原理、Statsig 缓存格式与限制](docs/how-it-works.md)
- [测试 tests/codex-local-features.test.mjs](tests/codex-local-features.test.mjs)

## 9. 已知边界

- 使用内部 Statsig 缓存格式、门控 ID 与随包插件版本，升级、清缓存、换账号或官方远程评估覆盖后可能改变；版本不匹配时先停下核对。
- 离线写入需要缓存中已有 Statsig 评估条目，或已有本工具保存的内部基线。若原版在未登录/自定义 API 环境下正常启动后仍从未生成评估条目，管理器会拒绝猜测缓存键；此时如实报告并交给用户决定下一步，不要手工创建 LevelDB 条目。
- 本机实测环境为未登录官方账号、第三方 Responses 兼容 provider；不绕过官方订阅、账号、授权或安全策略。官方登录环境的应用内 Browser、Chrome 原生扩展桥、Remote、Cloud 等不在本仓库范围。
- 官方未来若原生支持相关功能，以官方为准；本项目为非官方本地兼容工具，仅按 MIT 许可提供，不包含 OpenAI/Microsoft 源码或授权材料。
