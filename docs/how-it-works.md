# 技术原理、验证与限制

本文记录最初的 CDP 汉化方法：它在 `OpenAI.Codex 26.1212.4238.0`（x64，Microsoft Store 版 ChatGPT 桌面端）上实际验证成功，只写当前用户下的原版渲染进程 localStorage，不修改安装包。

> **更新（2026-12-24）**：现在推荐使用免调试端口的离线统一管理器 [`tools/codex-local-features.mjs`](../tools/codex-local-features.mjs)，可独立选择 `--zh`、`--computer-use`、`--browser-use`、`--reasoning-efforts` 与 `--remote-connections`，并保留原始基线、精确恢复。其中 `--zh` / `--computer-use` 管理本文所述 Statsig 缓存；`--browser-use` 独立可逆地修补 Browser 插件缓存脚本 `browser-service.mjs`，解决离线 Statsig 导致 Edge/Chrome 扩展发现卡死的问题（见 [Edge / Chrome 浏览器接管离线兜底](browser-use.md)）；`--reasoning-efforts` 管理 `config.toml` 中桌面端读取的 `[desktop]` 思考强度选项（见 [思考强度选项（max / ultra 等）](reasoning-efforts.md)）；`--remote-connections` 管理 `config.toml` 中桌面端读取的 `[features].remote_connections` 开关（见 [SSH 远程连接开关说明](remote-connections.md)）。本文的 Statsig 原理和旧 CDP 工具 `enable-zh.mjs` 继续保留兼容；Computer Use 门控与 GitHub 对照见 [Computer Use 修复记录](computer-use-fix.md)。
>
> **更新（2026-12-30）**：`--zh` 支持跨包、跨版本自动适配。管理器不再写死 `OpenAI.Codex_2p2nqsd0c76g0` 或 26.1215/26.1218：它枚举所有 `OpenAI.Codex*` 包（含 `OpenAI.CodexBeta`、未来同前缀包）以及 `%APPDATA%\Codex` 回退目录的 Local Storage leveldb，在临时副本上探测 Statsig 条目并选择真正有数据的那个（`--package` / `--db` 可手工指定）。写入前还会流式扫描已安装包的 `webview.asar`（旧布局为 `app.asar`）确认 `enable_i18n` 与 layer `72216192` 仍存在，机制变化时在写入前报错。全新离线环境没有 `statsig.cached.evaluations.<hash>` 时，`apply --zh` 会在确认没有任何 `ChatGPT` / `Codex` 进程后，通过 `Invoke-CommandInDesktopPackage` 用临时本机回环调试端口启动一次原版，让原版 Statsig 客户端计算真实缓存键并调用本文第 2 节的写入逻辑（与 `enable-zh.mjs` 相同），写入/验证后关闭临时实例；`--no-bootstrap` 可关闭该自动步骤。`OpenAI.Codex 26.1218.14179.0` 上已实测包的自动发现、门控探测与中文界面；`OpenAI.CodexBeta 26.727` 未在作者机器上实机复测。

## 1. 三个关键事实

### 1.1 语言偏好已经保存，语言包也在本机

在界面中选择中文后，应用会写入 `%USERPROFILE%\.codex\config.toml`：

```toml
[desktop]
localeOverride = "zh-CN"
```

安装包本身带有简体中文界面资源。问题不在翻译缺失或设置没有保存。

### 1.2 界面实际读取的是 Statsig 的 **Layer**，不是 Dynamic Config

在本构建中，`LocaleProvider` 通过内部 Statsig hooks 模块的 `O` 导出读取 `72216192`：

```js
// O 的实现调用：client.getLayer(name, options)
const D = p.O("72216192");
const enabled = D?.get("enable_i18n", false); // 默认 false
const localeSource = D?.get("locale_source", "IDE");
```

`enable_i18n` 才决定是否加载内置语言包。设置页的语言选择器使用另一个默认值 `true`，并调用 `getDynamicConfig` 读取远程配置。于是会出现“设置里能选、能保存，界面仍回退英文”。

本机在未登录官方账号、使用自定义 API 的环境下，Statsig layer `72216192` 返回：

```json
{
  "name": "72216192",
  "details": { "reason": "NoValues" },
  "__value": {}
}
```

本地没有可用的远程评估。值得注意的是：只覆盖 `getDynamicConfig` 无效；必须让 `getLayer("72216192")` 返回带 `enable_i18n: true` 的 layer。

### 1.3 原版启动时可以使用 Statsig 的本地缓存

此构建的 Statsig SDK 在初始化时读取缓存。命中后 `getLayer` 的详情 Reason 为 `Cache:Recognized`，值来自缓存里的 `layer_configs["72216192"]`。正常启动不需要调试端口或注入脚本。

## 2. 缓存格式

Statsig 4.2.0 的 `EvaluationsDataAdapter` 以 `statsig.cached.evaluations.<hash>` 为键保存在渲染进程 localStorage。可以从原版自身取得当前用户对应的键：

```js
const inst = Object.values(window.__STATSIG__.instances)[0];
const cacheKey = inst.dataAdapter._getCacheKey(inst._user);
const stableID = inst._user.customIDs.stableID;
```

本机某次运行的键为 `statsig.cached.evaluations.3849523280`，但**这个后缀属于特定账号或本地用户，不应硬编码**。哈希随用户标识、稳定 ID 或 SDK 变化而变化。

需要保存的外层对象：

```json
{
  "source": "Network",
  "data": "<EvaluationResponse 的 JSON 字符串>",
  "receivedAt": 1797397076782,
  "stableID": "<当前用户的 customIDs.stableID>"
}
```

`data` 的 JSON 是一个最小的 Statsig EvaluationResponse：

```json
{
  "has_updates": true,
  "time": 1797397076782,
  "feature_gates": {},
  "dynamic_configs": {
    "72216192": {
      "name": "72216192",
      "rule_id": "local-zh",
      "value": { "enable_i18n": true, "locale_source": "IDE" },
      "secondary_exposures": []
    }
  },
  "layer_configs": {
    "72216192": {
      "name": "72216192",
      "rule_id": "local-zh",
      "group": "local-zh",
      "value": { "enable_i18n": true, "locale_source": "IDE" },
      "secondary_exposures": []
    }
  },
  "param_stores": {},
  "sdk_flags": {},
  "exposures": {}
}
```

空 gates/layers 的行为与原版 `NoValues` 时一致（其他功能本来也取不到远程值）；唯一改变的是 `72216192` 这一层。`rule_id: "local-zh"` 是本工具写入值的识别标记，用于恢复时区分原本的真实缓存。

SDK 还维护 `statsig.last_modified_time.evaluations`，记录各缓存键的写入时间用于淘汰。脚本优先调用原版自己的 `dataAdapter._writeToCache(key, envelope)` 保存，让它同步维护元数据；若该方法不存在，则退回写 localStorage 原始值，并在恢复时清理对应时间戳。

## 3. 工具执行流程

`tools/enable-zh.mjs` 的工作方式：

1. 连接本机 `http://127.0.0.1:9225` 的 Chrome DevTools Protocol（原版由 `Invoke-CommandInDesktopPackage` 以打包上下文启动）。
2. 找到 `window.__STATSIG__.instances` 中加载完成的原版 Statsig 客户端。
3. 用客户端自己的 `dataAdapter._getCacheKey(inst._user)` 计算当前用户的缓存键，并确认 `statsig.stable_id.*` 中确实存在同一 `stableID`。
4. 如果缓存槽里原先有非本工具写入的值，先把原始缓存和 `statsig.last_modified_time.evaluations` 备份到同源 localStorage 的 `__chatgpt_zh_cache_backup__.<cacheKey>`；如果原本为空，则备份记录为空值。
5. 通过 `dataAdapter._writeToCache` 写入上面的最小评估，重读验证外层 `stableID` 与 `data` 后，重载页面。
6. 轮询页面直到 `document.documentElement.lang` 为中文且在正文前 600 字内至少出现两个已知中文界面词（`文件`、`新聊天`、`插件`、`项目`、`更多`、`设置`、`常规`、`语言`；纯 `lang` 在消息回退英文时也会被改成中文，不能单独作为依据），同时 Statsig 层为 `enable_i18n=true` 且来源为 `Cache:Recognized`。统一管理器自动取键时即使界面校验未通过，也会在关闭原版后复查 Local Storage：只要评估缓存条目/备份已经写出就继续，并提示用户把应用语言设为简体中文。

再次运行 `apply` 不会覆盖已保存的原始备份，并会保留已有合成缓存里的其他 `feature_gates` / `dynamic_configs` / `layer_configs`（例如统一管理器或 [`repair-computer-use-cache.mjs`](../tools/repair-computer-use-cache.mjs) 补入的 Computer Use 门控），只确保中文语言层存在。旧 CDP 工具的 `restore` 仍以整条原始缓存为单位恢复，因此管理可选功能时应优先用统一管理器的 `remove` / `restore`。

`restore` 的逻辑：

- 有 `__chatgpt_zh_cache_backup__.<cacheKey>`：恢复原始缓存字符串与原始时间元数据，删除备份键；
- 没有备份但缓存中的 `72216192` 是本工具合成的条目：删除缓存项及对应时间戳；
- 都不是：报告“没有找到本工具写入的缓存”，不修改任何内容。

## 4. 本机验证记录

- 操作前：界面英文，Statsig layer `72216192` 为 `NoValues`，`enable_i18n=false`。
- `apply` 后自动重载：完整中文，`enable_i18n=true`，来源 `Cache:Recognized`。
- 再次 `apply`：`already=true`，不重写，Backup 保持 `already-saved`。
- `restore`：恢复原始缓存（原为空），重载后回到英文，来源 `NoValues`；`apply` 再次恢复中文。
- 关闭带调试端口的进程，从普通入口启动两次：均为中文，9225 端口未监听，进程命令行无调试开关。
- 检查安装目录：`webview.asar` 与 `ChatGPT.exe` 的 SHA-256 保持原始值，所有者/DACL 与操作前快照一致。原版二进制从未写入。
- 验证版本：`OpenAI.Codex 26.1212.4238.0 x64`，Statsig SDK `4.2.0`，Electron `159.0.8154.59`。

## 5. 为什么最终没有改安装包

早期思路是修改 `webview.asar` 里的 `enable_i18n` 门控并更新 Electron ASAR 完整性哈希。原版位于 `C:\Program Files\WindowsApps`，该位置即使取得所有权、添加完全控制、使用高完整性管理员令牌甚至 `SYSTEM` 令牌，本机仍由系统筛选器拒绝对安装文件的写入。强行继续需要停用安全软件/驱动，侵入性和风险都不划算。

写用户自己的 Statsig 缓存不改可执行代码、不需要提权，而且正常启动后持久生效，所以成为更短路径。

## 6. 局限与版本适配

- 使用了未公开的内部接口：Statsig `instances`、`dataAdapter._getCacheKey`、`_writeToCache`、缓存 JSON 格式，以及原版 hooks 的导出。内部结构随版本变化就会失效；脚本会在写入前检查，若找不到所需对象会失败退出。
- 仅针对 `72216192` 这个 layer。若未来版本修复为根据 `localeOverride` 直接加载，不要使用本方法；统一管理器的门控探测会发现 `enable_i18n` / `72216192` 不再同时存在并在写入前报错；若只是更换 layer ID 或 SDK 缓存结构，需要重新用 DevTools 检查实际读取值与存储形式后再适配。
- 缓存属于当前 Windows 用户的本地应用资料。退出登录并切换账号、清除应用数据、重装或应用更新后可能需要重新执行 `apply`。
- 远程 Statsig 以后若成功返回真实评估并覆盖合成缓存，会回到官方下发的值；此时若是官方已开启中文，直接使用即可。
- 临时 `--remote-debugging-port` 会使本机进程可控制该应用窗口，且 `--remote-allow-origins=*` 放宽了 DevTools 来源检查。脚本只访问回环地址；运行完请从菜单彻底退出调试启动的实例，不要在不受信任的多用户机器上使用。统一管理器自动取键时会把调试端口绑定在 `127.0.0.1` 的随机空闲端口，写入校验后自动关闭它临时启动的原版；不使用时加 `--no-bootstrap`。
- 作者机器未安装 `OpenAI.CodexBeta 26.727.4816.0`；该旧包按 Store 包通用规则（包目录/包族名/AppId `App`）自动识别，若其安装包仍含同一门控与 Statsig 缓存机制即可工作，否则会在门控探测或自动取键阶段失败并报告。极端情况（例如某构建完全不初始化 Statsig 客户端）无法用写缓存方式汉化，可改用社区“复制正版包、改包把 `enable_i18n` 默认值改为 true、启动副本”的方案。
