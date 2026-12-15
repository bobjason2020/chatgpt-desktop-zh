# 技术原理与适配说明

本文记录 `OpenAI.Codex 26.1212.4238.0`（x64，Microsoft Store 版 ChatGPT 桌面端）的本地化门控分析，以及补丁脚本为什么必须同时处理归档和启动器。文中的文件名、偏移和哈希**只对应这个构建**，不能直接套到其他版本。

## 1. 现象背后的代码路径

### 1.1 语言偏好已经保存

用户在设置页选择简体中文后，`%USERPROFILE%\.codex\config.toml` 会写入：

```toml
[desktop]
localeOverride = "zh-CN"
```

因此“下拉框里是简体中文，但界面没变”不是设置没保存，也不是系统区域设置或中文语言包缺失。

### 1.2 设置页与界面加载器用了两个不同的默认值

在 `app\resources\webview.asar` 的前端 bundle 里：

- **语言下拉框**读取动态配置 `72216192` 的 `enable_i18n` 时默认给 `true`：

  ```js
  if (getConfig("72216192")?.get("enable_i18n", true) === false) return null;
  // 否则返回语言列表；因此“简体中文”总能被看到和选中。
  ```

- **真正加载语言包的 `LocaleProvider`** 在同一个键上默认给 `false`。这个版本的核心逻辑（压缩后的变量名随版本可能变化）相当于：

  ```js
  let t = remoteConfig?.get("enable_i18n", false);
  let L = t;                 // L 是语言包加载门控
  // ...
  if (!L) {
    // 不加载 messages，回退英文
  }
  ```

`enable_i18n` 来自远程 Statsig 配置（动态配置 ID `72216192`）。未登录官方账号、使用自定义 API 提供商或启动时无法取得配置的环境，拿不到对应的评测值，`false` 默认值就生效。原生主进程菜单是另一套逻辑，可能已按 `localeOverride` 显示中文；这解释了“菜单里是中文、主页面却是英文”的割裂现象。

截至 2026-12-15 的调研，上游 [openai/codex#24741](https://github.com/openai/codex/issues/24741) 与 [openai/codex#52471](https://github.com/openai/codex/issues/52471) 仍在开放，后者还讨论了离线/API 模式下拿不到 Statsig 值的问题。

### 1.3 为什么旧教程改 `app.asar` 没用了

对 `26.1212.4238.0` 的实际归档扫描结果：

| 归档 | 大小 | 文件数 | 含 `enable_i18n` 的条目 |
| --- | ---: | ---: | --- |
| `app.asar` | 29,280,957 字节 | 723 | **0** |
| `webview.asar` | 437,013,672 字节 | 15,147 | 4 个前端 JS 文件 |

`webview.asar` 的 4 处命中里，3 处是出现于不同前端块的语言选择列表逻辑，默认值是 `true`；只有 `webview/assets/async/785732.dc176e03e0.js` 里的是决定是否加载本地化 messages 的 `LocaleProvider`，默认值是 `false`。旧教程针对旧版 `app.asar` 的位置和语法，在当前构建已不适用。

## 2. 本补丁改了什么

入口 bundle：`webview/assets/async/785732.dc176e03e0.js`（9,290,907 字节）。在其中定位到唯一的 `LocaleProvider` 门控并变为：

```diff
- let L=t,U=D?.get("locale_source","IDE")
+ let L=1,U=D?.get("locale_source","IDE")
```

也就是说，不再依赖远程 `enable_i18n` 的值，直接把加载门控 `L` 设为真值常量 `1`，让客户端加载其自带的 `zh-CN` 语言块。`localeOverride = "zh-CN"` 仍负责决定目标语言，因此**没有硬编码中文文本，也没有联网替换资源**。

只修改了一个内容字节，因为 `t` 和 `1` 都是单字符，文件大小、ASAR 偏移、JSON 长度都保持不变。在本次构建中，该字节位于归档绝对偏移 `207010878`（相对入口文件偏移 `5559333`）。**这些数字不要复用到其他构建。**

## 3. Electron 的两层 ASAR 完整性校验

这是当前版本最容易踩坑的地方：**只改那一个字节，或只更新 ASAR 头里的哈希，都会直接闪退。**

### 3.1 归档内逐文件校验

`webview.asar` 头是一个 JSON，`files` 树中的每个条目带：

```json
{
  "size": 9290907,
  "offset": "197389517",
  "integrity": {
    "algorithm": "SHA256",
    "hash": "<整文件 SHA-256>",
    "blockSize": 4194304,
    "blocks": ["<第 1 块 SHA-256>", "<第 2 块 SHA-256>", "<第 3 块 SHA-256>"]
  }
}
```

本构建中该入口文件的旧值/新值：

| 字段 | 修补前 | 修补后 |
| --- | --- | --- |
| `integrity.hash` | `a9133c352e30584a54584925547cdfc452a8087781507ca031b239601c6c0b3b` | `678dacf55df5829c25941a7606871e60e96dcb65ac06247e491c79b567e57053` |
| `integrity.blocks[1]` | `4fba9db549391f78f40db28a64363e9a6e00c13d5dfa3a4e646c85c5f68ce1af` | `0e4b4a6e3dce31b3df5d38bc84709ab2e064c3c4c45bc13225c97852bf25141a` |

整文件和分块哈希都用原文件验证过与实际 SHA-256 一致。`blocks[0]` 和 `blocks[2]` 对应的分块没有改动，所以无需更改。

### 3.2 启动器内嵌的“归档头哈希”

`ChatGPT.exe` 尾部嵌有 Electron 的完整性清单（ASCII JSON），包含两个条目：

```json
[
  {"file":"resources\\app.asar","alg":"SHA256","value":"<app.asar 头的哈希>"},
  {"file":"resources\\webview.asar","alg":"SHA256","value":"<webview.asar 头的哈希>"}
]
```

它校验的是 **ASAR 头的 SHA-256**，而不是整个 ASAR 文件。本构建的旧头哈希为：

```text
e679453be88893670bf5078b5b4c92e94739a465f546e9edfb20ec4ff85fc60c
```

只要更新逐文件校验，就已经改动了头里的两个哈希字符串，于是计算出的头哈希变为：

```text
b49e70281e8af3fa93675a23e961c5e976f8305199597cdf9f4a7431e3266169
```

如果只改 `webview.asar` 而不改 `ChatGPT.exe`，启动时 Electron 会直接中止。本机崩溃转储中实际记录到的报错是：

```text
FATAL:third_party\electron\shell\common\asar\asar_util.cc:144
Integrity check failed for asar archive
(e679453be88893670bf5078b5b4c92e94739a465f546e9edfb20ec4ff85fc60c
 vs b49e70281e8af3fa93675a23e961c5e976f8305199597cdf9f4a7431e3266169)
```

括号里正是“启动器里记录的旧头哈希 vs 修改后的实际头哈希”。如果反过来只改启动器里的清单，也会在头哈希不匹配时失败。因此脚本把两层元数据一起更新，并在写盘前完整重算、重读校验。

> 因为修改了副本的 `ChatGPT.exe`，该副本的原始代码签名已与内容不匹配；这是本地未签名修改版，仅限本机自用，不要再分发修改后的二进制。

## 4. 脚本做了什么检查

`tools/patch-chatgpt-zh.mjs` 只依赖 Node.js 内置模块，没有第三方依赖。`apply` 的顺序：

1. 解析 `webview.asar` 的 ASAR 头和所有条目；
2. 找出包含 `enable_i18n` 的 JS 条目，在其中要求**恰好一处** `let L=t,U=`，并要求上下文同时包含 `enable_i18n` 和 `locale_source`，排除语言选择列表等无关命中；
3. 验证待改文件现有整文件与分块哈希均正确；
4. 在 `ChatGPT.exe` 中查找 `resources\\webview.asar` 的清单条目并确认其记下的头哈希与当前归档头一致；
5. 在**确认所有前提和备份之后**，才写一个字节 `t → 1`；
6. 重算受影响文件的整文件哈希及其所在块的哈希，更新 ASAR 头，再把新头哈希写入副本 `ChatGPT.exe`；
7. 最后用与 Electron 相同的算法再验证。找不到唯一模式、长度变化或任何校验不符都会抛错，不写文件。

`verify` 可独立检查上述状态；`restore` 从 `backup` 写回原始归档和启动器。`apply` 在已打补丁的归档上会拒绝重复运行，先 `restore` 再 `apply` 即可。

## 5. 本构建的参考哈希

仅用于核对“是不是同一版安装包”；不同版本或不同商店构建的这些值会不同。

| 文件 | SHA-256 |
| --- | --- |
| 原 `webview.asar` | `e40eeadcdb710dd4539e6dba7d788191008dccb8251019291da2c30e8db407da` |
| 补丁后 `webview.asar` | `ffac550c5dd1b95cb936b615e5b35de34017023000dbba75b27776c830aeaf0b` |
| 原 `ChatGPT.exe`（副本的 `backup\ChatGPT.exe.orig`） | `c570339ed2962e0dcfbe51483433ec67b007b919c9490debb8ce2066e5d1571f` |
| 补丁后 `ChatGPT.exe` | `9f2169196ef8293b37b5a2ac4d27e9ef696ca0d3224d58fa366ea488f04f784a` |

## 6. 其他版本或补丁失败怎么办

1. **先看上游是否已修复。** 如果更新后的官方版设置已经生效，直接使用官方版，不要打补丁。
2. 先确认版本：`(Get-Item (Get-Process ChatGPT | Select-Object -First 1).Path).VersionInfo.ProductVersion` 不一定可靠；以 `AppxManifest.xml` 的 `<Identity Version="...">` 或应用“关于”页为准。本指南只验证过 `26.1212.4238.0`。
3. 脚本没有写死偏移，而是按模式搜索。若新版本只是换了 bundle 文件名/哈希，但 `LocaleProvider` 的压缩结构和变量名仍是 `let L=t,U=`，`apply` 可能直接成功（仍请先备份并检查 verify 输出）。
4. 若 `apply` 报“Expected exactly one LocaleProvider gate, found 0/多个”，说明新的前端 bundle 已改变。需要重新在 `webview.asar` 中搜索 `enable_i18n`：
   - 忽略语言列表里 `get("enable_i18n", true)` 这类选择器代码；
   - 找到控制 messages 加载的语言提供器（附近通常有 `locale_source`、`enable_i18n` 默认 `false`）；
   - 更新脚本顶部的 `GATE_UNPATCHED` / `GATE_PATCHED` 常量为等长替换。脚本会动态计算偏移、整文件/分块哈希及启动器清单位置，不要求手改哈希。
5. 不要沿用本文的绝对偏移或哈希，也不要绕过 `apply` 里的前置校验。如果新版本名变化导致模式不唯一，宁可失败也不要试错覆盖。

更上游、长期的解决方式仍然是官方在 `LocaleProvider` 中对非空 `localeOverride` 直接加载内置语言包，而不依赖远程门控；本仓库只是针对当前版本的本地过渡修复。
