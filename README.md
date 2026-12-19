# Codex / ChatGPT 桌面端本地可选增强：汉化与 Computer Use

> **非官方、本地、可恢复。** 针对 Microsoft Store 原版 ChatGPT（内部名 `OpenAI.Codex`，内核 Codex）的 Windows x64 桌面端。
> 不改 `WindowsApps` 安装文件、不做应用副本、不需要管理员权限；所有增强都写入当前用户的 Codex 应用资料。

## 可选功能

两项功能互相独立，可只启用一项或同时启用：

| 功能 | 启用开关 | 作用 | 是否必须 |
| --- | --- | --- | --- |
| 简体中文界面 | `--zh` | 让原版读取自带简体中文语言包，界面、菜单为中文 | 可选；官方账号/网络已正常显示中文则无需使用 |
| Windows Computer Use | `--computer-use` | 补齐原生 Windows 电脑控制所需的 Statsig 门控与用户环境变量，让桌面端启动原生管道并暴露给模型 | 可选；官方环境已可用则无需使用 |

当前推荐使用**统一的离线功能管理器** [codex-local-features.mjs](tools/codex-local-features.mjs)。它直接读写 Codex 自己的 Local Storage LevelDB，不需要调试端口；旧版 CDP 汉化工具 [enable-zh.mjs](tools/enable-zh.mjs) 保留兼容。

## 快速开始

### 1. 前提

| 项目 | 已验证 / 要求 |
| --- | --- |
| 应用 | Microsoft Store 版 ChatGPT 桌面端，包名 `OpenAI.Codex_2p2nqsd0c76g0` |
| 版本 | 统一管理器与 Computer Use：**26.1215.4371.0 x64**（应用资源 `26.1215.40051`）；旧版 CDP 汉化：**26.1212.4238.0 x64** |
| 系统 | Windows 11 x64 |
| Node.js | **22 或更新**（实测 v26.13.1） |
| 依赖 | 统一管理器使用 `classic-level`；本机若已从旧版 Browser 插件缓存带有该依赖会自动找到，否则在仓库根目录执行一次 `npm install` |

在“可选汉化”场景，先在原版 **Settings → General → App language → 简体中文** 保存一次，让配置里有 `localeOverride = "zh-CN"`。界面此时仍可能是英文，属于正常现象。

先正常打开一次原版，等待界面加载，让它生成自己的 Statsig 评估缓存；然后从托盘/任务栏**完全退出 Codex**，确认没有残留进程：

```powershell
Get-Process ChatGPT -ErrorAction SilentlyContinue | Select-Object Id, Path
# 修改缓存前应无输出
```

### 2. 选择要启用的功能

在仓库根目录打开 PowerShell：

```powershell
# 只启用中文界面
node .\tools\codex-local-features.mjs apply --zh

# 只启用 Computer Use（不启用汉化，界面语言取决于原版设置/原始缓存）
node .\tools\codex-local-features.mjs apply --computer-use

# 两项都启用
node .\tools\codex-local-features.mjs apply --zh --computer-use
```

`apply` 是**增量启用**：只打开列出的功能，已启用的另一项保持不变。脚本幂等，已就绪时不会改缓存。

### 3. 正常打开 Codex

从原来的开始菜单/固定入口正常打开，不需要脚本注入或调试端口。Computer Use 请**新建一个会话**，例如让它用 Computer Use 查看当前打开了多少个窗口。

### 4. 查看、关闭某一项或恢复原样

操作前同样先完全退出 Codex：

```powershell
# 查看当前哪些功能由本工具管理、用户环境变量和原始备份状态
node .\tools\codex-local-features.mjs status

# 只关闭 Computer Use，保留中文
node .\tools\codex-local-features.mjs remove --computer-use

# 只关闭汉化，保留 Computer Use
node .\tools\codex-local-features.mjs remove --zh

# 两项都关闭，并恢复首次修改前的原始评估缓存与环境变量
node .\tools\codex-local-features.mjs restore
```

`status` 输出中的 `locallyManaged` 是本地覆盖项，`effective` 是当前缓存的实际生效值。若缓存里的真实官方值本来就开启了某项功能，关闭本地覆盖后它仍可能显示为官方来源启用。

## 统一管理器具体做了什么

### 汉化 `--zh`

在原版自己的 Statsig 评估缓存里确保存在：

```json
{
  "dynamic_configs": {
    "72216192": {
      "name": "72216192", "rule_id": "local-zh",
      "value": { "enable_i18n": true, "locale_source": "IDE" },
      "secondary_exposures": []
    }
  },
  "layer_configs": {
    "72216192": {
      "name": "72216192", "rule_id": "local-zh", "group": "local-zh",
      "value": { "enable_i18n": true, "locale_source": "IDE" },
      "secondary_exposures": []
    }
  }
}
```

原版启动时从自己的缓存识别该 Layer，加载安装包自带的中文语言资源。无需替换 `webview.asar`。

### Computer Use `--computer-use`

在同一评估缓存的 `feature_gates` / `dynamic_configs` 中补入标记为 `local-cua` 的本地门控：

- `1506311413`：Computer Use 功能门控；
- `410065390`：让外部浏览器前置检查不再阻塞渲染进程发布桌面特性；
- `741821319`：自动安装 Computer Use 插件的动态配置项。

同时设置当前 Windows 用户的 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`，放行主进程的 Windows 原生 Computer Use。关闭该项或 `restore` 时恢复原用户环境变量。

之后由**原版 Codex 自己**在启动时完成运行时装配：解析内置 `cua_node` helper、更新 `openai-bundled` 运行时市场、安装/启用 `computer-use@openai-bundled`、写入当前版本对应的 `notify` 与 `node_repl`/`SKY_CUA_NATIVE_PIPE*` 配置、创建 `\\.\pipe\codex-computer-use-<GUID>` 原生管道。模型通过内置 `node_repl` MCP 的 `@oai/sky` 服务使用它。

### 独立、保留与恢复

- 两项开关分别只管理自己的标记；先 `apply --zh` 再 `apply --computer-use`，或者只启用任意一项，都受支持。
- 首次修改前，工具在同一个 Local Storage 中保存原始评估缓存与时间戳的基线备份；并在 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\` 留一份修改前的文件级 LevelDB 快照。
- `restore` 按逻辑基线恢复原始评估缓存与时间戳；如果原版本没有评估条目，就删除本工具创建的条目。文件级快照用于极端情况下的离线回滚，不建议在 Codex 运行时直接覆盖 LevelDB。
- `restore` 会保留内部基线标记（`__chatgpt_zh_cache_backup__.*`），因此原缓存为空时也能随后单独重新启用 Computer Use；它不是有效功能配置，不会启用任何功能。
- 原缓存若已有其他真实门控、Layer、配置或元数据，工具在其基础上合并/还原，不会清空无关内容。

### 不会做什么

- 不修改 `C:\Program Files\WindowsApps\OpenAI.Codex_*\` 下的 `webview.asar`、`ChatGPT.exe`、`codex.exe` 或任何安装文件；
- 不新建或复制应用，不做“中文版/破解版”快捷方式；
- 不修改第三方模型 provider、API Key、账号、模型、代理、系统审核或授权策略；除 Computer Use 放行变量外不改其他环境变量；
- 不保证其他版本、其他账号或未来更新仍使用相同缓存结构。

Windows Computer Use 在未登录官方账号、使用第三方 Responses 兼容 provider 的已测环境中可用；官方登录账号下的原生权限/订阅规则不被绕过。

## 验证记录

### 本机实测（2026-12-19，26.1215.4371.0 x64）

- 修复前日志只有 `bundled_plugins_reconcile_skipped_features_unavailable reason=focus`，无原生 pipe 启动；
- 补齐门控后正常入口启动，日志出现 `computer-use native pipe startup ready`，`cua-helper` 解析到安装包内 `codex-computer-use.exe`；
- `codex plugin list`：`computer-use@openai-bundled installed, enabled 26.1215.40051`；
- 通过正在运行的桌面端原生管道调用只读 `sky.list_windows()`，返回 8 个可控制窗口；
- 用实际配置的第三方模型发起只读 Codex 测试，事件流显示 `mcp_tool_call server=node_repl tool=js status=completed`，模型汇报“Computer Use 连接成功，当前共有 8 个可控制的窗口”；
- 中文语言层在加入 Computer Use 门控后保持启用。

完整排障与 GitHub issue 对照见 [Computer Use 修复记录](docs/computer-use-fix.md)。

### 自动化测试

`npm test`（或直接 `node --test tests/codex-local-features.test.mjs`）会在隔离的临时 LevelDB 副本上验证：

- 纯函数状态构建保留原始门控/动态配置/Layer；
- 只汉化、只 Computer Use、两者同时启用；
- `apply` 重复运行字节级幂等；
- 分别移除任一功能；`restore` 精确恢复原始评估与元数据；恢复后可单独重新启用；
- 原有离线汉化缓存（含旧工具的基线备份格式）升级；`repair-computer-use-cache.mjs` 兼容入口。

本次更新共 4 个测试（含多条组合断言）全部通过。测试不修改正在运行的 Codex 缓存，也不改本机用户环境变量（使用 `--no-env`）。

## 旧版：仅汉化的 CDP 流程（兼容保留）

[enable-zh.mjs](tools/enable-zh.mjs) 是首个汉化版本使用的在线 DevTools 方法，在 `26.1212.4238.0` 上实测通过；新用户建议直接用上面的离线统一管理器。若需沿用旧流程：

1. 在原版设置中选择简体中文并保存。
2. 完全退出 ChatGPT，以原版包身份带临时本机调试端口启动：

   ```powershell
   $pkg = Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
   if (-not $pkg) { throw '没有找到 Microsoft Store 版 OpenAI.Codex / ChatGPT' }
   $exe = Join-Path $pkg.InstallLocation 'app\ChatGPT.exe'
   Invoke-CommandInDesktopPackage -PackageFamilyName $pkg.PackageFamilyName -AppId 'App' -Command $exe -Args '--remote-debugging-port=9225 --remote-allow-origins=*'
   ```

3. 等主界面可用后写入并重载验证：

   ```powershell
   node .\tools\enable-zh.mjs apply
   ```

4. 从菜单/托盘彻底退出调试实例，再从普通入口打开。

旧的 `restore` 需再次用调试端口启动后运行 `node .\tools\enable-zh.mjs restore`。注意：`enable-zh.mjs` 的 `restore` 会恢复整个原始评估缓存，可能同时移除 Computer Use 的本地门控；管理可选功能请优先使用统一管理器的 `remove` / `restore`。更新后的 `enable-zh.mjs apply` 会合并保留已有本地门控，不再清空 Computer Use 所需配置。

旧方法原理、缓存格式与限制见 [技术原理](docs/how-it-works.md)。

## 常见问题

**Q：为什么只设置 `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1` 不够？**
该变量放行主进程，但渲染进程需要先通过 Statsig 门控并发布桌面特性。离线中文缓存若只有 `feature_gates: {}`，同步会被阻塞。统一管理器的 `--computer-use` 同时处理缓存门控和用户环境变量。

**Q：为什么不能直接开一个只汉化的脚本和另一个只 Computer Use 的脚本？**
两者写同一个 `statsig.cached.evaluations.<hash>`，各自覆盖会冲突。现在由同一管理器保存一份原始基线，按所选功能合并生成；开关独立、备份共享。

**Q：应用升级、清缓存或换账号后失效？**
可能。Statsig 缓存键、SDK 格式、门控 ID 和随包插件版本都可能变化。完全退出后先运行 `status`；若原评估被重置，再次 `apply` 所需功能。新版本若不识别旧门控，需要重新核对，不应盲目写入。

**Q：脚本会联网或上传数据吗？**
统一管理器只读写本机 Codex 缓存、快照和 Windows 用户环境变量，不发起网络请求。`npm install` 仅在缺少 `classic-level` 时由用户主动拉取依赖。

**Q：需要管理员/UAC 吗？**
正常不需要。写的是当前用户资料目录和 `HKCU` 用户环境变量。部分企业策略可能限制打包应用调试（旧 CDP 流程）或应用数据访问。

**Q：这是官方认可的吗？**
不是。它使用当前构建未公开的内部 Statsig/本地存储行为，仅作为个人学习与兼容性修复；若官方更新已原生支持中文或 Computer Use，请优先用官方方案。修改客户端运行数据可能受适用服务条款约束。

## 仓库结构

```text
.
├─ README.md
├─ LICENSE                              # MIT
├─ package.json                         # classic-level 依赖与测试入口
├─ docs/
│  ├─ computer-use-fix.md               # Computer Use 根因、GitHub 对照、实测与可选管理
│  ├─ how-it-works.md                   # 汉化 Statsig 原理及旧 CDP 方法
│  └─ assets/language-setting-zh.png
├─ tools/
│  ├─ codex-local-features.mjs          # 统一离线管理器：可选 --zh / --computer-use
│  ├─ enable-zh.mjs                     # 旧版 CDP 汉化，保留兼容
│  └─ repair-computer-use-cache.mjs     # 兼容别名：apply --computer-use
└─ tests/
   └─ codex-local-features.test.mjs     # 隔离缓存上的组合、幂等、恢复测试
```

## 免责声明

本仓库与 OpenAI、Microsoft 无关，不包含官方源码或授权材料。所有修改均在当前用户的客户端运行数据中；仅供学习与个人使用。第三方模型/API 的费用、条款和可用性由用户与服务商约定，本项目不绕过任何订阅、授权或安全边界。
