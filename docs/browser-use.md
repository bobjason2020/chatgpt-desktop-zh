# Edge / Chrome 浏览器接管离线兜底（`--browser-use`）

> 实测环境：Microsoft Store 版 `OpenAI.Codex 26.1218.5643.0`（x64，应用资源 `26.1218.42203`），内置 Browser 插件 `26.1218.42203`，Microsoft Edge `159.0.4402.72`，ChatGPT Edge 扩展 `1.26.1215.11034`，Windows 11；未登录官方 ChatGPT 账号、使用自定义 provider，且本机无法直达 `ab.chatgpt.com` / `chatgpt.com`。
> 首次记录：2026-12-24。

## 现象

Codex 的桌面截图、鼠标、键盘都正常；Edge 里 ChatGPT 扩展已安装并启用，本机消息宿主 `extension-host.exe` 与命名管道也都在运行，但让 Codex 通过 Browser / Chrome 插件连接 Edge 时失败：

- 浏览器运行时初始化成功，但 `agent.browsers.list()` 返回空数组；
- `agent.browsers.get("edge")` 报 `Browser is not available: edge`；
- 桌面日志反复出现 `browser_use_availability_resolved available=false ... reason=statsig-disabled`；
- 更新客户端当天还出现过一次 Browser 插件缓存更新 `拒绝访问 (os error 5)`。

## 根因

### 1. Edge 扩展与本机宿主是连通的，卡在 Codex 的浏览器发现

实际检查发现 Edge 已拉起 `codex-chrome-native-host.exe`（即 `extension-host.exe`），并创建了

```text
\\.\pipe\codex-browser-use\<uuid>
```

直接向管道发 JSON-RPC 请求时：

- 不存在的扩展方法会立即返回 `No handler registered for method: ...`；
- `getTabs` 会立即返回结果（没有已接管标签页时为空数组）；
- 带 `{ tabMentionProviderOnly: true }` 的 `getInfo` 会立即返回扩展基础信息（`type: "extension"`、`family`、`version`、`extensionInstanceId` 等）；
- **完整的 `getInfo` 超过 45 秒仍不返回**。

原因在 Edge 扩展的 `getInfo`：它除了返回基础信息，还会等待 Statsig 初始化（访问 `https://ab.chatgpt.com`）。在无法直达 OpenAI 域名的网络环境里，该请求长期卡在 TCP 连接阶段；扩展的 `getInfo` Promise 一直不结束。而 Codex 的 Browser 插件 `browser-service.mjs` 在发现浏览器时会对每个候选管道调用完整 `getInfo`，超时只有 5 秒，超时失败被吞掉后就把该浏览器丢弃，于是返回空列表。

### 2. `statsig-disabled` 是内置浏览器门控，与 Edge 外部接管是两回事

桌面日志里的 `reason=statsig-disabled` 指 **应用内内置浏览器（in-app browser）**：它依赖 Statsig 的 `browser_use` 与 `410262010` 等门控；未登录 ChatGPT / 使用自定义 provider / 离线时，Codex 的渲染层直接使用 no-op Statsig 客户端，这些门控必然不可用。本功能不伪造账号、登录状态或 Statsig 评估，因此不会让内置浏览器出现。

### 3. Browser 插件「拒绝访问」通常是更新瞬间的文件占用

客户端升级到 `26.1218.5643.0` 时，旧版本 `node_repl` / Browser 插件缓存仍被占用，`BundledPluginsMarketplace` 在替换缓存目录时出现 `failed to detach plugin cache entry: 拒绝访问 (os error 5)`。完整退出并重启客户端后，缓存版本匹配，日志变为 `bundled_plugin_install_skipped_current pluginName=browser`，该错误不再出现，无需手工重装插件。

## 修复方式

`tools/codex-local-features.mjs apply --browser-use` 只对当前用户缓存的 Browser 插件脚本做一处可逆补丁：

```text
%USERPROFILE%\.codex\plugins\cache\openai-bundled\browser\<版本>\scripts\browser-service.mjs
```

具体是在浏览器发现函数 `PC(e,t,r)` 中：

1. 保持原有的完整 `getInfo()` 调用不变，正常网络与扩展版本下行为完全一致；
2. 仅当完整 `getInfo()` 失败或超时（原有 5 秒超时）时，改发一次扩展能立即返回的 `getInfo({ tabMentionProviderOnly: true })`；
3. 用轻量结果补齐 Browser 运行时所需要的基础字段：`cdpTimingVersion: 2`、`cursorTimingVersion: 1`、`blobDownloadsSupported: true`、`apiSupportOverrides: { "BrowserUser.getTabContext": true }`、`agentRequestHeaderEnabled: false`、`requestHeadersVersion: 1`、`capabilities: { browser: [], tab: [] }`；
4. 继续走原有的 `pne` / `_Be` / `rI` 流程完成握手与浏览器注册。

轻量结果已经带有 `type: "extension"`、浏览器家族、扩展 ID 与 `extensionInstanceId`，可以正常完成 `agent.browsers.list()`、`agent.browsers.get("edge")`、标签页列表/新建/关闭、导航（仍受原有站点审批约束）、Playwright 定位器、DOM CUA、内容导出与截图等核心 Tab 能力。兜底信息不声明可选能力（`pageAssets`、`siwc`、`browserAuth`、`webmcp`、`management`）；扩展默认不启用的无障碍 `Tab.ax` 本来在扩展后端也不可用，不属于本次回归。

## 管理器用法

先完全退出 Codex，再执行：

```powershell
node tools/codex-local-features.mjs apply  --browser-use
node tools/codex-local-features.mjs status
node tools/codex-local-features.mjs remove --browser-use
node tools/codex-local-features.mjs restore
```

- `--browser-use` 可和 `--zh`、`--computer-use`、`--reasoning-efforts`、`--remote-connections` 任意组合；`--browser` 是兼容别名。
- 默认按版本号选择 `%USERPROFILE%\.codex\plugins\cache\openai-bundled\browser` 下最新的 `browser-service.mjs`；也支持 `--browser-service <文件或缓存目录>` 指定路径（诊断/测试用）。
- 只改缓存的 `browser-service.mjs`，不改 `WindowsApps` 安装包、Edge/Chrome 扩展文件、浏览器 profile 或 `config.toml`；只启用本功能时不会改写 Statsig 评估缓存或 `config.toml`。
- 每次修改前的文件级快照默认保存在 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\`，其中包含原 `browser-service.mjs` 副本。
- `remove --browser-use` 与 `restore` 通过等长反向替换把文件恢复为原内容；重复 `apply` 幂等且不重写文件。
- 若 `browser-service.mjs` 是工具不认识的混淆布局（通常是 Browser 插件升级），`apply` 会以非零退出码拒绝修改并保持文件与缓存原状；此时停手核对版本，不要手改。
- 若 Browser 插件缓存还不存在，请先正常启动一次 Codex，让插件完成缓存并完全退出后再执行。

## 验证记录

- 原始状态下：Edge 扩展已启用，本机宿主进程存在且管道可连接；直接调用管道完整 `getInfo` 超时无响应；Edge 网络进程对 `ab.chatgpt.com` 解析出的地址存在长期 `SynSent` 连接。
- 应用 `--browser-use` 并完整重启 Codex 后，在真实 Codex 会话中只让模型执行只读验证：初始化浏览器运行时、列出可用浏览器、调用一次标签页列表；结果确认**可用浏览器中出现 Edge、扩展连接正常、标签页列表调用成功**，未访问网页。
- 相同的兜底版本在隔离的 Node REPL 测试环境中还能成功新建 `about:blank` 标签页、调用 Playwright 定位器读取 `body`（`isVisible=true`）以及获取截图字节；未授予访问的导航仍被 Codex 的站点审批门控拦下，说明没有绕过安全审批。
- `npm test` 覆盖：补丁纯函数（幂等、精确反向）、CLI 参数、仅启用 `--browser-use` 时 Statsig 缓存与 `config.toml` 字节不变、快照包含原 `browser-service.mjs`、与 `--zh` 组合及定向移除、`restore` 精确还原、缺失缓存与不支持的插件布局干净失败。
- 正常启动日志显示 Browser 插件为 `bundled_plugin_install_skipped_current pluginName=browser`，不再出现更新拒绝访问。

## 局限与版本适配

- 这是对 Browser 插件混淆脚本的窄补丁，只对 `26.1218.42203` 实测；官方更新 Browser 插件版本后缓存路径会变化，旧补丁可能被新缓存覆盖，需要重新运行 `apply --browser-use` 并核对是否仍能匹配补丁模式。
- 依赖 Edge/Chrome 的 ChatGPT 扩展已安装启用、本机消息宿主已正确注册。扩展缺失或宿主注册损坏时，本功能不修复扩展安装，也不会把扩展替换成其他浏览器后端。
- 不绕过 Codex 的站点访问审批、确认弹窗、敏感操作确认或其他权限检查；只修复“离线 Statsig 导致扩展 `getInfo` 卡死，使浏览器在发现阶段被丢弃”的问题。
- 不修改账号、订阅、provider 或 API Key，不启用需要 ChatGPT 登录/Statsig 门控的应用内 Browser、Cloud 或远程控制功能。
- 其他说明见根目录 [中文 README](../README.zh-CN.md)、[技术原理](how-it-works.md) 与 [Computer Use 修复记录](computer-use-fix.md)。
