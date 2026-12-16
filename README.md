# ChatGPT 桌面端简体中文修复指南（原版，不改安装文件）

> **非官方、本地、可恢复。** 直接让 Microsoft Store 原版 ChatGPT（内部名 `OpenAI.Codex`）加载它自带的中文语言包：不复制应用、不制作“中文版”副本、不修改 `WindowsApps` 中的任何二进制、不需要管理员权限。

![中文设置页](docs/assets/language-setting-zh.png)

*实测效果：原版 26.1212.4238.0 x64，界面、菜单与设置均为简体中文。图片只保留通用设置行。*

## 适用版本与前提

| 项目 | 本指南已验证 |
| --- | --- |
| 应用 | Microsoft Store 版 ChatGPT 桌面端，包名 `OpenAI.Codex`（内核 Codex） |
| 版本 | **26.1212.4238.0 x64** |
| 系统 | Windows 11 x64（理论上适用于支持 `Invoke-CommandInDesktopPackage` 的 Windows 10/11 x64） |
| 运行依赖 | Node.js **22 或更新**（实测 v26.13.1；脚本只用内置 `fetch`/`WebSocket`，无需 `npm install`） |
| 测试日期 | 2026-12-16 |
| 不适用 | 网页版、macOS/Linux 客户端；未实测的其他版本或其他语言 |

这个修复针对的是：**设置里已经能选“简体中文”，配置也保存成功，但界面主体仍是英文**。在本机环境中，未登录官方账号、走自定义 API 时，Statsig 拿不到远程配置（`NoValues`），于是中文加载开关默认关闭。

> 如果官方更新已经修复了这个问题，或者你的官方账号/网络环境本来就能正常显示中文，不需要本工具。请优先使用官方方案。

---

## 快速开始

在仓库根目录打开 PowerShell。整个流程**不需要管理员权限**。

### 1. 在原版里选好简体中文

打开原版 ChatGPT → **Settings → General → App language → 简体中文**。这时界面可能仍是英文，这是正常的，设置其实已经写入：

```powershell
Select-String -LiteralPath "$env:USERPROFILE\.codex\config.toml" -Pattern 'localeOverride'
# 应包含：localeOverride = "zh-CN"
```

### 2. 彻底退出原版，带临时调试端口启动一次

从菜单或托盘退出 ChatGPT，确认没有残留进程：

```powershell
Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path
# 应无输出
```

然后用 Windows 自带的打包应用启动命令，以**原版身份**启动并临时开启本机调试端口：

```powershell
$pkg = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
if (-not $pkg) { throw '没有找到 Microsoft Store 版 OpenAI.Codex / ChatGPT' }
$exe = Join-Path $pkg.InstallLocation 'app\ChatGPT.exe'
Invoke-CommandInDesktopPackage -PackageFamilyName $pkg.PackageFamilyName -AppId 'App' -Command $exe -Args '--remote-debugging-port=9225 --remote-allow-origins=*'
```

等 ChatGPT 窗口进入可用的主界面（首次可能约 20–40 秒）。调试端口只监听本机回环地址，仅用于下面一次性写入缓存；不要把它暴露到公网，也不要长时间开着。

### 3. 写入中文开关缓存并验证

```powershell
node .\tools\enable-zh.mjs apply
```

脚本会连接原版自己的 Statsig 客户端，写入一个最小的评估缓存，然后自动重载页面并等待界面加载。成功输出类似：

```text
本地缓存操作： {"cacheKey":"statsig.cached.evaluations.<用户哈希>",...,"backup":"saved-empty-original",...}
加载后：界面中文=true；enable_i18n=true；来源=Cache:Recognized
成功：原版界面已显示中文，而且启动时没有注入脚本。
```

### 4. 退出调试实例，正常打开原版

从菜单彻底退出这次带调试端口的 ChatGPT（或托盘退出），然后从**原来的开始菜单图标/原版入口**正常打开。

这时不需要调试端口、不需要运行脚本，也不用任何“中文版”快捷方式。可以确认一下：

```powershell
Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path
# Path 应为 ...\WindowsApps\OpenAI.Codex_...\app\ChatGPT.exe
```

---

## 它到底改了什么

只改当前 Windows 用户下**原版 ChatGPT 自己的渲染进程 localStorage 缓存**，写入一条最小的 Statsig 评估结果：

```json
{
  "layer_configs": {
    "72216192": {
      "rule_id": "local-zh",
      "value": { "enable_i18n": true, "locale_source": "IDE" }
    }
  }
}
```

这条评估由应用自带的 Statsig SDK 按它真实使用的 `stableID`、缓存键和响应格式保存。随后正常启动时，原版会将其识别为 `Cache:Recognized` 并加载自带的中文界面。

**不会：**

- 不修改 `C:\Program Files\WindowsApps\OpenAI.Codex_*` 里的 `webview.asar`、`ChatGPT.exe` 或任何文件；
- 不新建应用副本，不写 `Program Files`、`Program Files (x86)` 或 `%LOCALAPPDATA%\Programs` 下的新程序；
- 不需要管理员/UAC、不停止服务、不改注册表、不改系统代理、不拦截网络；
- 不修改账号、模型、API 配置，不绕过订阅或授权；
- 不是官方项目，不保证适用于其他版本。

为什么这么修、为什么不是改二进制、如何恢复与排错，见 [技术原理](docs/how-it-works.md)。

---

## 验证范围

在本机 `OpenAI.Codex 26.1212.4238.0` 上实际验证：

- 清除缓存后原版为英文，Statsig 层为 `NoValues`；
- `apply` 后重载：界面完整中文，`enable_i18n=true`，来源 `Cache:Recognized`；
- 再运行一次 `apply`：幂等，不重复覆盖原始备份；
- `restore` 后重载：恢复为修改前英文状态；再次 `apply` 又恢复中文；
- 彻底退出并正常启动两次：**从日常入口打开原版即为中文，无调试端口、无脚本注入**；
- 原版 `webview.asar`、`ChatGPT.exe` 的 SHA-256、文件所有者、DACL 全部与操作前一致；测试过程中临时添加的权限/标签最后都已还原。

未逐一验证：其他版本、官方登录账号、清空应用数据后的情形、插件与其他语言。请先备份并在自己的环境确认。

---

## 恢复原样

先把当前正常运行的 ChatGPT 退出，然后按“快速开始”第 2 步带调试端口启动原版，再运行：

```powershell
node .\tools\enable-zh.mjs restore
```

- 如果原版原本没有 Statsig 缓存（大多数中文不生效的自定义 API 环境就是如此），`restore` 会删除本工具写入的条目及备份标记；重载后回到英文原状。之后正常退出、重开即可。
- 如果原本已有真实的 Statsig 缓存，`apply` 前会把它备份到 `localStorage` 的私有键 `__chatgpt_zh_cache_backup__.*`；`restore` 会原样还原缓存及修改时间元数据。
- 只想彻底移除本工具：使用 `restore` 后再退出调试实例。也可以在退出 ChatGPT 后清除该应用的网站/本地存储数据（这会重置本地缓存类设置）。

---

## 常见问题

**Q：更新后失效了？**
可能。该方法依赖此构建的 Statsig 缓存格式、层 ID 与用户 `stableID`。应用更新可能改变内部结构；退出登录换账号、清除应用数据、重装也会让缓存键或内容改变。重新按“快速开始”运行一次即可；若层 ID 或 SDK 结构变化，脚本会报错而不是盲目写入。

**Q：脚本会联网上传数据吗？**
脚本只访问 `http://127.0.0.1:9225` 上的本机 DevTools 协议，不发起外部网络请求。但它会临时开启本机调试端口；仅建议在自己的可信电脑上运行，完成后立刻退出该调试实例。不要在多人共用或不受信任的机器上运行，也不要把 9225 端口转发到外部。

**Q：为什么不用改归档或做副本了？**
修改原安装的二进制会被 WindowsApps 的完整性/系统保护拦截；做副本能生效但会增加目录、快捷方式和更新后重新打补丁的维护成本。写原版自己的 Statsig 缓存更快、侵入更小。详细分析见 [docs/how-it-works.md](docs/how-it-works.md)。

**Q：需要管理员/UAC 吗？**
不需要。脚本工作在原版进程自己的窗口上下文内，写的是当前用户的应用缓存。部分企业策略可能禁用打包应用调试或限制开发者功能，这种情况下 `Invoke-CommandInDesktopPackage` 或 DevTools 端口可能不可用。

**Q：`apply` 后显示成功但界面仍是英文？**
确认原版设置里确实保存了 `localeOverride = "zh-CN"`，且运行的是上述版本。重新运行 `apply` 并查看输出里的 `layerEnabled` 与 `layerSource`；若 `layerEnabled=false`，检查原版是否在运行期间覆盖了缓存。提交 issue 时附上脚本完整输出（不要泄露会话内容或账号信息）。

**Q：这是官方认可的方式吗？**
不是。它利用的是当前构建未公开的内部 Statsig/DevTools 行为，仅作为本地过渡方案；有安全或合规顾虑请直接使用原版官方设置或等待官方修复。

---

## 仓库结构

```text
.
├─ README.md
├─ LICENSE                         # MIT
├─ docs/
│  ├─ how-it-works.md              # 原理、验证记录、限制
│  └─ assets/language-setting-zh.png
└─ tools/
   └─ enable-zh.mjs               # apply / restore，仅用 Node 内置 API
```

## 免责声明

本仓库与 OpenAI、Microsoft 无关，不包含官方源码或授权材料。修改客户端运行数据可能受适用服务条款约束；仅供学习与个人使用。若官方后续提供了正式语言修复，建议优先采用官方版本。
