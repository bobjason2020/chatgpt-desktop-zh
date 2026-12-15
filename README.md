# ChatGPT 桌面端简体中文修复指南

> **非官方、可回滚的 Windows 本地修复。** 当前仅针对 Microsoft Store 版 ChatGPT（包名 `OpenAI.Codex`）**26.1212.4238.0 x64** 实测；其他版本请先看[适用版本](#适用版本)。

[![应用语言为简体中文](docs/assets/language-setting-zh.png)](docs/assets/language-setting-zh.png)

*图：修复后「设置 → 通用 → 应用语言」显示简体中文，界面本身也已是中文。图片仅截取通用的语言设置行。*

如果你在设置里选过 **简体中文**，但 ChatGPT 桌面端仍然显示英文；或者你看过“改一个字节就能汉化”的教程，却在当前版本上遇到找不到 `enable_i18n`、修改后闪退等问题，这份指南就是为这个场景准备的。

---

## 适用版本

| 项目 | 本指南已验证 |
| --- | --- |
| 应用 | ChatGPT 桌面端，Microsoft Store 包的内部名 `OpenAI.Codex` |
| 版本 | **26.1212.4238.0**（x64） |
| 系统 | Windows 10/11 x64 |
| 运行依赖 | Node.js 20 或更新（实测 v26.13.1），无需 `npm install` |
| 测试日期 | 2026-12-15 |
| 不适用 | 网页版 ChatGPT、macOS/Linux 版、Microsoft Store 自动更新后的新版本 |

补丁脚本会自己定位数据并校验完整性，**不靠硬编码偏移**。同结构的其他构建可能直接可用，但只有上表版本经过实测。若代码结构不符合预期，脚本的安全检查会报错并退出，请不要绕过它，先看[适配新版本](#其他版本或补丁失败怎么办)。

> 相关上游问题：[openai/codex#24741](https://github.com/openai/codex/issues/24741)、[openai/codex#52471](https://github.com/openai/codex/issues/52471)。如果官方后来已经修复，优先更新官方客户端或使用官方设置，不必再打补丁。

---

## 为什么设置里选“简体中文”不生效

这是当前版本桌面端在特定环境下的一个**语言包门控 bug**：

1. 在 `设置 → 通用 → 应用语言` 选简体中文，应用会把偏好写进 `%USERPROFILE%\.codex\config.toml` 的 `[desktop] localeOverride = "zh-CN"`。语言包也随安装包一起提供，并不缺翻译。
2. 但渲染界面的 `LocaleProvider` 还要读取远程动态配置 `72216192` 中的 `enable_i18n`。取不到时，这里的本地默认值是 `false`，于是直接跳过中文语言包加载。
3. 设置页自己的语言列表用的是另一个默认值 `true`，所以下拉框能显示、能保存“简体中文”，主页却一直是英文。原生菜单可能部分变中文，更显得像“只汉化了一半”。

本仓库的修复只针对第 2 步：在**本地副本**里把语言包门控强制设为真，让客户端加载它**本来自带的**中文资源。

> 旧教程（针对 2026 年中版本）让你改 `app.asar` 里的 `enable_i18n` 字节。到了 `26.1212.4238.0`，这个开关只出现在 `webview.asar` 的前端代码里，`app.asar` 里已经没有它了。

更多代码层面的分析、为什么只改会闪退、如何适配新版，见 [技术原理与适配说明](docs/how-it-works.md)。

---

## 修复会做什么、不会做什么

**会：**

- 把商店原版应用目录完整复制到 `%LOCALAPPDATA%\Programs\ChatGPT-ZH`，所有修改只发生在副本。
- 在副本的前端归档 `webview.asar` 中，将中文加载的门控 `let L=t` 改为 `let L=1`（1 个有效载荷字节）。
- 同步更新 Electron 要求的完整性校验值：ASAR 中该文件的整文件/分块 SHA-256，以及副本启动器 `ChatGPT.exe` 内嵌的 ASAR 头哈希，保证副本能通过启动校验。
- 自动保留原文件备份，并提供 `verify` / `restore` 命令。

**不会：**

- 不改 `C:\Program Files\WindowsApps` 里的原版，不替换系统签名，不拦截或修改网络请求。
- 不需要管理员权限，不修改账号、订阅、模型、API 地址；不绕过任何付费、登录或授权检查。
- 不是官方项目，不保证适用于所有账号模式或其他版本。修改客户端可能受服务条款约束，请自行评估并备份。

> 由于是手工副本，**原来的商店图标依然打开英文原版**。打补丁后请用新创建的“ChatGPT 中文版”快捷方式。副本首次启动可能较慢（实测约 20–40 秒到主界面）。

---

## 开始之前

1. 安装 [Node.js](https://nodejs.org/) 20+（终端能运行 `node --version`）。
2. 下载本仓库，在**仓库根目录**打开 PowerShell。
3. 确认原版 ChatGPT 已在设置中选过简体中文；建议先启动一次原版。

---

## 快速开始

### 1. 记录原版安装目录

原版正在运行时，可在 PowerShell 里直接从进程取得路径：

```powershell
$exe = Get-Process ChatGPT | Where-Object { $_.Path -like '*\OpenAI.Codex_*\app\ChatGPT.exe' } | Select-Object -First 1 -ExpandProperty Path
if (-not $exe) { throw '没找到商店原版进程。请先启动一次原版 ChatGPT。' }
$src = Split-Path -Parent (Split-Path -Parent $exe)   # 含 app、AppxManifest.xml 的包目录
$src
```

若输出类似下面的路径，说明找对了：

```text
C:\Program Files\WindowsApps\OpenAI.Codex_26.1212.4238.0_x64__2p2nqsd0c76g0
```

也可以手动查：任务管理器 → 详细信息 → `ChatGPT.exe` → 打开文件位置，再向上找到含 `AppxManifest.xml` 的那一层。**版本号或路径字符串可能与你机器不同。**

### 2. 先让官方设置保存“简体中文”

在原版中打开 **Settings → General → App language → 简体中文**（中文菜单为 **设置 → 通用 → 应用语言 → 简体中文**）。此时界面可能仍是英文，这是正常的。

确认配置已经写入：

```powershell
Select-String -LiteralPath "$env:USERPROFILE\.codex\config.toml" -Pattern 'localeOverride'
# 应能看到：localeOverride = "zh-CN"
```

### 3. 彻底退出原版

从**系统托盘图标**或菜单选择退出 ChatGPT，而不是只点窗口的 ×。然后在 PowerShell 确认没有残留进程：

```powershell
Start-Sleep -Seconds 2
Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path
# 应无输出
```

### 4. 复制为可写副本

```powershell
$dest = Join-Path $env:LOCALAPPDATA 'Programs\ChatGPT-ZH'
if (Test-Path -LiteralPath $dest) { throw "目标已存在：$dest。不要覆盖，请先改名或备份旧副本。" }

New-Item -ItemType Directory -Path $dest -ErrorAction Stop | Out-Null
robocopy.exe $src $dest /E /COPY:DAT /R:1 /W:1 /MT:8 /NP /NFL /NDL /NJH /NJS
if ($LASTEXITCODE -ge 8) { throw "复制失败，robocopy 退出码：$LASTEXITCODE" }
Write-Host "已复制到：$dest"
```

`robocopy` 的退出码 0–7 都代表成功，所以上面的判断用 `-ge 8`。复制命令里的 `$src` 来自第 1 步，**请保持同一个 PowerShell 窗口**；若中途关掉了终端，请重新启动原版获取 `$src`，或手动把 `$src` 设为第 1 步确认过的完整路径（要带引号）。

### 5. 应用补丁并验证

```powershell
node .\tools\patch-chatgpt-zh.mjs apply "$dest\app\resources\webview.asar"
node .\tools\patch-chatgpt-zh.mjs verify "$dest\app\resources\webview.asar"
```

`apply` 会自动把原始 `webview.asar` 和 `ChatGPT.exe` 备份到 `%LOCALAPPDATA%\Programs\ChatGPT-ZH\backup`。成功时输出应包含：

```text
Patched gate: webview/assets/async/785732.dc176e03e0.js ...
launcher integrity: OK
per-file integrity: OK ...
patched gate: YES
```

如果 `apply` 报错，请把完整输出保留下来提 issue；**不要用十六进制编辑器手动改字节或跳过校验**。

### 6. 启动中文版

```powershell
Start-Process -FilePath "$dest\app\ChatGPT.exe" -WorkingDirectory "$dest\app"
```

启动等待 20–40 秒，看到菜单、侧栏、设置和输入框均为中文即生效。再退出一次并重新启动，确认中文仍然保持。

### 7. 创建快捷方式（可选，推荐）

```powershell
$ws = New-Object -ComObject WScript.Shell
$dirs = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')
)
foreach ($dir in $dirs) {
  $link = Join-Path $dir 'ChatGPT 中文版.lnk'
  if (Test-Path -LiteralPath $link) { Write-Host "已存在，跳过：$link"; continue }
  $sc = $ws.CreateShortcut($link)
  $sc.TargetPath = "$dest\app\ChatGPT.exe"
  $sc.WorkingDirectory = "$dest\app"
  $sc.IconLocation = "$dest\app\resources\chatgpt-app-dark.ico,0"
  $sc.Description = 'ChatGPT 桌面端 · 简体中文'
  $sc.Save()
  Write-Host "已创建：$link"
}
```

之后双击桌面/开始菜单里的 **ChatGPT 中文版** 即可。

---

## 验证与回滚

### 再次校验

```powershell
node .\tools\patch-chatgpt-zh.mjs verify "$env:LOCALAPPDATA\Programs\ChatGPT-ZH\app\resources\webview.asar"
```

退出码为 0 且看到 `per-file integrity: OK`、`launcher integrity: OK`、`patched gate: YES` 即正常。

### 恢复副本为英文/原样

先在“文件 → 退出 ChatGPT”中完全退出中文版，然后：

```powershell
$target = "$env:LOCALAPPDATA\Programs\ChatGPT-ZH\app\resources\webview.asar"
node .\tools\patch-chatgpt-zh.mjs restore $target

# 恢复后可以重新打补丁，工具会再次校验
node .\tools\patch-chatgpt-zh.mjs apply $target
node .\tools\patch-chatgpt-zh.mjs verify $target
```

`restore` 会把 `backup\webview.asar.orig` 和 `backup\ChatGPT.exe.orig` 写回副本。不想保留副本时，直接退出相关进程并删除 `%LOCALAPPDATA%\Programs\ChatGPT-ZH` 与新建的两个快捷方式即可；原版不受影响。副本运行时另建了 `%APPDATA%\Codex`、`%LOCALAPPDATA%\Codex` 资料目录，如确认不需要可一并清理。

> 本机实测过完整流程：恢复备份 → 文件哈希与商店原版一致 → 重新 `apply` → 重启后仍为中文。

---

## 常见问题与排错

**Q：启动后还是英文？**

先确认原版设置里确实选中了简体中文并写入了 `config.toml`。仍不行时，把 `verify` 的完整输出和 `%LOCALAPPDATA%\Codex\Logs` 里最新日志的末尾贴到 issue（自行删除敏感信息）。

**Q：应用启动即闪退，日志或转储里有 `Integrity check failed for asar archive`？**

不要继续手改。说明只改了归档或只更新了一层哈希。执行：

```powershell
node .\tools\patch-chatgpt-zh.mjs restore "$env:LOCALAPPDATA\Programs\ChatGPT-ZH\app\resources\webview.asar"
node .\tools\patch-chatgpt-zh.mjs apply "$env:LOCALAPPDATA\Programs\ChatGPT-ZH\app\resources\webview.asar"
```

**Q：`apply` 说找不到 gate / 版本不匹配？**

你的应用结构不是这个经过验证的构建，硬改偏移很危险。先确认原版是否已修复或升级；若没有，按[技术原理与适配说明](docs/how-it-works.md)自行分析，或带版本号提 issue。**本脚本只会在完整匹配时才动手。**

**Q：为什么原桌面图标还是英文？**

因为原版没被改。请用新快捷方式。如果你不想保留副本，按上面的回滚步骤删除即可。

**Q：第一次打开好久都停在启动画面？**

本机副本首次建立独立资料目录时实测约 20–40 秒，之后会进入主界面；若超过 1 分钟仍卡住，查看日志确认是否在扫描大型工作区或被杀毒软件拦截。

**Q：它会自动跟着商店更新吗？**

不会。商店更新的是原版目录，副本是固定版本。确认新版本兼容后，再重新从新原版复制并应用。若副本内出现自动更新导致语言失效，不要对更新后的文件直接 `restore`（旧备份可能与新版本不匹配）；请先从新原版重新复制并按指南适配，或临时改用原版。

**Q：修改客户端安全吗？会上传数据吗？**

本仓库的脚本是纯文本、无第三方依赖、无网络请求的 Node 脚本，只改界面语言加载并维护哈希。但修改非官方客户端可能受服务条款限制，且副本是本地未签名修改版，请只为学习/个人使用自行评估风险；不要把修改后的 `ChatGPT.exe` 再分发给别人。

**Q：可以用于繁体中文、日文吗？**

同一门控影响多个语言包，强制打开后语言由 `localeOverride` 决定；但本指南只在 `zh-CN` 上验证，其他语言未测试。

---

## 已验证范围

- 在 Windows x64、`OpenAI.Codex 26.1212.4238.0` 的本地副本上：启动正常，顶部菜单（文件/编辑/视图/帮助）、侧栏、设置页、输入框均为中文；已有会话和自定义模型配置可见；彻底退出并重新启动后仍为中文。
- 补丁前后的 ASAR 文件完整性、分块哈希和启动器内嵌哈希均通过校验。
- 未逐一验证：其他版本、其他系统语言、官方账号登录态的云端会话、发消息给模型的实际生成（本机使用自定义 API 提供商）、插件/自动更新等扩展功能。请在自己的环境先在副本中确认。

---

## 仓库结构

```text
.
├─ README.md                       # 本指南
├─ LICENSE                         # MIT License
├─ .gitignore
├─ docs/
│  ├─ how-it-works.md              # 原理、完整性校验与适配新版本
│  └─ assets/
│     └─ language-setting-zh.png   # 脱敏后的简体中文设置示意图
└─ tools/
   └─ patch-chatgpt-zh.mjs         # 校验 / 打补丁 / 回滚 脚本
```

## 致谢与说明

- 感谢 [openai/codex#24741](https://github.com/openai/codex/issues/24741) 和 [openai/codex#52471](https://github.com/openai/codex/issues/52471) 中提供根因线索的社区用户。
- 本仓库与 OpenAI 无关，不包含官方源码或授权材料；截图仅作效果说明。
- 本仓库代码与文档采用 [MIT License](LICENSE) 开源。
