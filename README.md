# Codex Desktop Local Enhancements (Windows)

[简体中文](README.zh-CN.md) | English

Unofficial, opt-in, and reversible local enhancements for the Microsoft Store **Codex / ChatGPT desktop app (Windows x64)**.

> **中文说明 / Chinese documentation:** [打开中文页 README.zh-CN.md](README.zh-CN.md) — 完整中文介绍、可复制的 Agent 提示词与《Agent 执行手册》。

The project provides one offline manager script, [`tools/codex-local-features.mjs`](tools/codex-local-features.mjs), for five independent enhancements. It only touches per-user Codex data: its Statsig evaluation cache, the cached Browser plugin script, one current-user environment variable, and selected keys in `%USERPROFILE%\.codex\config.toml`. It does **not** modify files under `C:\Program Files\WindowsApps\OpenAI.Codex_*`, crack the app, or change browser extensions/profiles, model providers, API keys, tokens, accounts, subscriptions, proxies, or security software.

## Features

| Flag | Enhancement | What it does |
| --- | --- | --- |
| `--zh` | Simplified Chinese UI | Enables the built-in Simplified Chinese language resources in the local Statsig evaluation cache. The app must have saved `localeOverride = "zh-CN"` once via **Settings → General → App language → 简体中文**. |
| `--computer-use` | Native Windows Computer Use | Enables the Computer Use Statsig gates and sets `CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE=1`; the original app assembles its own native helper and bundled plugin at launch. |
| `--browser-use` | Edge / Chrome browser takeover (offline fallback) | Reversibly patches the cached Browser plugin `browser-service.mjs` so browser discovery falls back to the extension's lightweight `getInfo` when the full call stalls offline. Does not modify Edge/Chrome extensions, browser profiles, or browser data. |
| `--reasoning-efforts` | Extra reasoning levels (`max` / `ultra`, etc.) | Sets hidden `[desktop]` keys in `config.toml`: `enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]` and `show-ultra-in-model-picker-slider = true`. Only changes the selectable list and slider flag, not the selected `model_reasoning_effort` or model capabilities. `--reasoning` is an alias. |
| `--remote-connections` | SSH / Remote connections switch | Sets `[features].remote_connections = true` in `config.toml`, enabling hosts discovered from `.ssh/config` and allowing remote threads to send messages. |

Every feature is independent: applying one does not enable or disable another. A setting that already matched the target before this tool ran is treated as user-owned and is not recorded or reverted by `remove` / `restore`.

## Tested versions

Tested on Windows 11 x64 with Node.js v26.13.1 (Node.js 22+ required):

- `OpenAI.Codex 26.1215.4371.0` x64 (app resources `26.1215.40051`): `--zh` and `--computer-use` Statsig cache behavior.
- `OpenAI.Codex 26.1215.4371.0` and `26.1215.5372.0`: `--remote-connections`.
- `OpenAI.Codex 26.1218.5643.0` x64 (Browser plugin `26.1218.42203`, Edge extension `1.26.1215.11034`): `--browser-use` and `--reasoning-efforts`.

These are tested versions, not a guarantee for later releases. If your app version differs, read the Chinese Agent Runbook before applying and stop if the version or patch target does not match.

## Quick start

Requirements: Windows x64, Node.js 22+, and the original app launched normally at least once (so Codex has created its Statsig cache and Browser plugin cache). **Fully quit Codex before running any manager command, including `status`.**

```powershell
git clone https://github.com/bobjason2020/chatgpt-desktop-zh.git
Set-Location .\chatgpt-desktop-zh

# Read-only status: managed items, effective values, backups
node .\tools\codex-local-features.mjs status

# Enable one feature
node .\tools\codex-local-features.mjs apply --reasoning-efforts

# Or enable all five
node .\tools\codex-local-features.mjs apply --zh --computer-use --browser-use --reasoning-efforts --remote-connections

# Remove one feature, or restore everything to the original baseline
node .\tools\codex-local-features.mjs remove --reasoning-efforts
node .\tools\codex-local-features.mjs restore
```

- If the manager reports that `classic-level` is missing, run `npm install` in the repository root.
- Each modifying run saves a file-level snapshot under `%USERPROFILE%\.codex\backups\codex-local-features-<UTC time>\`, including the original `config.toml` and/or `browser-service.mjs` when they are changed.
- Repeated `apply` calls are idempotent and do not rewrite already-configured data.
- Preflight checks, per-feature verification steps, rollback semantics, exception handling, and reporting rules are all in the [Chinese Agent Runbook](README.zh-CN.md).

## Using an AI agent

Copy either prompt below to an AI agent. The agent reads the Chinese page containing the full Agent Runbook.

**Enable everything (Simplified Chinese UI + Computer Use + Edge/Chrome takeover + reasoning efforts + SSH remote connections):**

```text
Follow the "Agent Runbook" in README.zh-CN.md to enable all local enhancements for my Windows Codex:
Simplified Chinese UI, Computer Use, Edge/Chrome browser takeover, extra reasoning efforts (max/ultra), and SSH remote connections.
https://github.com/bobjason2020/chatgpt-desktop-zh/blob/main/README.zh-CN.md
```

**Choose features on demand (the agent should ask with the Question tool before making changes):**

```text
Follow the "Agent Runbook" in README.zh-CN.md to configure optional local enhancements for my Windows Codex.
https://github.com/bobjason2020/chatgpt-desktop-zh/blob/main/README.zh-CN.md
```

Notes:

- If the agent itself runs inside the Codex desktop app that will be modified, it cannot quit Codex and keep running. Use an external terminal agent, or have the agent prepare the commands for you to run after fully quitting Codex.
- Save your work and quit Codex completely first. The agent must not discard unsaved work or terminate unrelated processes.
- The agent should apply only the features you explicitly request and report filtered status/verification evidence, never full config files, logs, API keys, or SSH host aliases.

## Safety and rollback

- **Opt-in:** nothing is enabled unless requested; `apply` adds only the selected features.
- **Per-feature removal:** `remove --zh`, `remove --computer-use`, `remove --browser-use`, `remove --reasoning-efforts`, and `remove --remote-connections` each reverse only that item.
- **Baseline-aware restore:** original values are recorded in Codex's internal backup key before this tool first overrides them. `restore` returns the original Statsig evaluations/timestamps, environment variable, Browser plugin script, and managed `config.toml` keys. Values that already matched the target are preserved.
- **No binary edits:** nothing in `WindowsApps` is patched, and browser extensions/profiles stay untouched.

## Documentation

The detailed notes are currently written in Chinese:

- [完整中文说明与 Agent 执行手册](README.zh-CN.md)
- [Reasoning-effort options (`max` / `ultra`): config keys, baseline, and verification](docs/reasoning-efforts.md)
- [Edge / Chrome browser takeover offline fallback: root cause, patch, and verification](docs/browser-use.md)
- [SSH / Remote connections switch: config key and restore semantics](docs/remote-connections.md)
- [Computer Use fix notes, upstream issue comparison, and local verification](docs/computer-use-fix.md)
- [Legacy CDP Chinese UI approach, Statsig cache format, and limitations](docs/how-it-works.md)
- [Test suite](tests/codex-local-features.test.mjs)

## Development

Run the isolated test suite from the repository root:

```powershell
npm test
```

The 13 tests use temporary LevelDB, temporary `config.toml`, temporary Browser plugin scripts, `--no-env`, and temporary `--config` / `--browser-service` paths, so they never touch a running Codex profile, registry environment variables, or the real Browser plugin cache.

## License

[MIT](LICENSE). This is an unofficial local compatibility project; it contains no OpenAI or Microsoft source code or authorization material. If the official app natively supports a feature you need, use the official feature instead.
