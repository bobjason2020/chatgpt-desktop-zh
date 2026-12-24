# 可选思考强度（`max` / `ultra` 等）

> 实测环境：Microsoft Store 版 `OpenAI.Codex 26.1218.5643.0`（x64，应用资源 `26.1218.42203`），Windows 11；未登录官方 ChatGPT 账号、使用第三方 Responses 兼容 provider。
> 首次记录：2026-12-24。

## 现象

模型选择器的思考强度（reasoning effort）默认只有基础几档；即使所用模型本身支持更高的 `max` 和带自动任务委派的 `ultra`，也不一定能选到：

- 默认配置下 `max` 不出现在可选列表里；
- `ultra` 即使出现在允许列表里，也不会显示在模型选择器的滑块上。

## 根因

桌面端在 `config.toml` 的 `[desktop]` 表里读取两个隐藏设置（应用设置 schema 中 `agentAccess: "hidden"`，普通设置界面不展示）：

```toml
[desktop]
enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]
show-ultra-in-model-picker-slider = true
```

在 `26.1218.5643.0` 中，应用对这两个键的定义是：

- `enabled-reasoning-efforts`（对应 `enabledReasoningEfforts`）：默认 `["low", "medium", "high", "xhigh", "ultra", "persistent"]`，描述为“Reasoning effort levels available in model controls”；应用 schema 允许的档位为 `none`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`、`ultra`、`persistent`。默认列表里**没有 `max`**。
- `show-ultra-in-model-picker-slider`（对应 `showUltraInModelPickerSlider`）：默认 `false`，描述为“Whether Ultra appears in the model picker slider”。默认不把 `ultra` 放到滑块上。

本机原有配置已经把两项改成：

```toml
enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]
show-ultra-in-model-picker-slider = true
```

它和 schema 默认值的差异是：**新增 `max`**、**打开 Ultra 滑块显示开关**，并把默认中的 `persistent` 从列表里去掉。模型最终能看到哪些档位还受模型目录 `supported_reasoning_levels` 约束（本机 `models_cache.json` 中 `gpt-6.3-astra` 声明支持 `low`、`medium`、`high`、`xhigh`、`max`、`ultra`、`persistent`），所以这里的配置只是放开“可选列表”，不是给模型增加能力。在 `26.1218.5643.0` 的 `webview.asar` 中，模型选择器直接读取 `enabledReasoningEfforts` 配置来过滤可选档位；`show-ultra-in-model-picker-slider` 在本版设置 schema 中存在但未见直接消费点（滑块中的 `ultra` 在本版还受应用内部版本门控影响），管理器按本机原配置把两个键一并写入，后续版本若恢复读取即可生效。

## 管理器用法

先完全退出 Codex，再执行：

```powershell
node tools/codex-local-features.mjs apply  --reasoning-efforts
node tools/codex-local-features.mjs status
node tools/codex-local-features.mjs remove --reasoning-efforts
node tools/codex-local-features.mjs restore
```

- `--reasoning-efforts` 可和 `--zh`、`--computer-use`、`--browser-use`、`--remote-connections` 任意组合；`--reasoning` 是兼容别名。
- 只修改 `%USERPROFILE%\.codex\config.toml` 的 `[desktop]` 表中上述两个键；也兼容根级 dotted key `desktop.enabled-reasoning-efforts = [...]` / `desktop.show-ultra-in-model-picker-slider = true`（`--config <文件>` 可指向其他配置文件，测试/诊断用）。
- 保留 `[desktop]` 的其他设置（如 `localeOverride`、`appearanceTheme`）、其他表、注释、缩进与 CRLF/LF 换行风格；支持单引号数组、多行数组与行尾注释。
- 只启用本功能时不会改写 Statsig 评估缓存、用户环境变量或 Browser 插件缓存；也不会修改当前选中的 `model_reasoning_effort`。
- 每次修改前的文件级快照默认保存在 `%USERPROFILE%\.codex\backups\codex-local-features-<UTC时间>\`，其中包含原 `config.toml` 副本；重复 `apply` 幂等且不重写已相同的值。

### 基线与恢复语义

管理器在两个键的原始值与本工具目标值不一致时，才会接管该键并把原始状态 `{ existed, value }` 记录到内部备份的 `config.reasoningEfforts`（同时记录 `[desktop]` 表是否由本工具新建）：

- 原始没有该键：`apply` 写入目标值；`remove` / `restore` 删除该行；
- 原始为其他值（例如 `["low", "medium", "high"]` 或 `false # 注释`）：`apply` 改为目标值并保留行尾注释；`remove` / `restore` 精确恢复原值；
- 原始已经是目标值（本机当前状态即如此）：`apply` 判定已就绪、不修改，也不写接管基线；`remove` / `restore` 不会改动它；
- 只有一个键与目标不同（例如列表已含 `max` 但滑块开关缺失）：只接管并恢复那一个键；
- 若 `[desktop]` 表原本不存在、由本工具新建，恢复后表内为空时会移除该表头，还原原文件内容。

## 验证记录

- 应用内定义核对：`app.asar` 与 `webview.asar` 中都包含 `enabled-reasoning-efforts` / `show-ultra-in-model-picker-slider` 的 schema（隐藏桌面设置）；`webview.asar` 的模型选择器用 `enabledReasoningEfforts` 过滤可用档位，并对 `ultra` 做单独开关控制。
- 本机 `config.toml` 原本已包含上述目标值：管理器的只读解析输出 `enabledReasoningEfforts.exists = true`、`value = ["low", "medium", "high", "xhigh", "max", "ultra"]`，`showUltraInModelPickerSlider.exists = true`、`value = true`，且对目标值 `setReasoningEffortsConfig` 为逐字节无操作。
- `npm test` 覆盖：`[desktop]` 配置编辑器（保留其他键/注释/CRLF、dotted key、单引号、多行数组、幂等、精确反向、空表清理、内联表/非法值/重复键拒绝）；`--reasoning-efforts` 仅改 `config.toml` 且 Statsig 缓存与 Browser 缓存字节不变；快照包含原 `config.toml`；与 `--zh` 组合、定向移除、`restore` 精确还原；原始已匹配时 apply/remove/restore 均不改动；原始自定义值时更新并保留注释、移除后恢复原文；仅部分匹配时只接管不同键。

## 边界与版本适配

- 依赖桌面端 `[desktop]` 隐藏设置键名与模型目录的 `supported_reasoning_levels`；官方升级后若调整设置名、默认值或模型支持列表，需要重新从对应版本的 `app.asar` / `webview.asar` 核对。
- 若当前模型不支持 `max` / `ultra`，或第三方 provider 不接受对应的 `reasoning.effort` 值，选择器可能不显示该档位或请求被上游拒绝；本功能不伪造模型能力，也不修改 provider、模型名、模型目录缓存或 `model_reasoning_effort` 默认值。
- `enabled-reasoning-efforts` 必须是字符串数组，`show-ultra-in-model-picker-slider` 必须是 `true` / `false`；若原文件用了内联表 `desktop = { ... }`、值类型不对、重复键或重复 `[desktop]` 表，管理器会拒绝自动编辑并报告，请先整理配置后再试。
- 其他说明见根目录 [中文 README](../README.zh-CN.md)、[SSH 远程连接开关说明](remote-connections.md)、[Edge / Chrome 浏览器接管离线兜底](browser-use.md) 与 [Computer Use 修复记录](computer-use-fix.md)。
