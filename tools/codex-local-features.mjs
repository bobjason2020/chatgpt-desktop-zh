#!/usr/bin/env node
// Optional local enhancements for the original Microsoft Store Codex/ChatGPT
// desktop app on Windows. Everything is stored in the app's own user-writable
// renderer localStorage cache; installed binaries are never modified.
//
// Features:
//   --zh                  bundled Simplified Chinese UI (offline Statsig layer)
//   --computer-use        native Windows Computer Use gates + user environment flag
//   --browser-use         offline-safe fallback for Browser plugin extension discovery
//                         (patches the cached browser-service.mjs, reversible)
//   --reasoning-efforts   [desktop] reasoning-effort controls in config.toml
//                         (enabled-reasoning-efforts incl. max + Ultra slider)
//   --remote-connections  desktop SSH/Remote connections switch in config.toml
//                         ([features].remote_connections = true)
//
// IMPORTANT: completely quit Codex before changing features. Chromium's
// LocalStorage LevelDB is single-writer, config.toml should not be edited
// while the app is running, and the cached Browser plugin script is loaded by
// node_repl when a conversation starts.
//
// Tested with OpenAI.Codex 26.1215.4371.0 x64 (Statsig features),
// 26.1215.5372.0 x64 (remote_connections switch), 26.1218.5643.0 x64
// (browser-use, Browser plugin 26.1218.42203; reasoning-efforts desktop
// settings) and 26.1218.14179.0 x64 (--zh + auto package discovery).
// Package data directories are discovered for every OpenAI.Codex* package
// (retail, Beta, canary) instead of hard-coding one package family/version.
// See README.md.

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';

export const FEATURES = Object.freeze({
  ZH: 'zh',
  COMPUTER_USE: 'computer-use',
  BROWSER_USE: 'browser-use',
  REASONING_EFFORTS: 'reasoning-efforts',
  REMOTE_CONNECTIONS: 'remote-connections',
});

// The cached Browser plugin's browser-service.mjs performs extension discovery
// by calling getInfo() on the Edge/Chrome extension pipe with a 5s timeout.
// In offline/blocked-Statsig environments the extension's getInfo() can await
// Statsig initialization forever, so discovery returns an empty browser list.
// Patch PC() to retry with the extension's immediate tab-mention-only payload
// and fill the small set of extension metadata fields needed by the runtime.
export const BROWSER = Object.freeze({
  MARKER: 'browser light backend info',
  ORIGINAL: 'async function PC(e,t,r){let n=await D1(t.getInfo(),AC,"browser backend info",{reason:"browser_connect_failed",stage:"connect"}),o=await pne(n,e).catch(a=>(it(a),n)),i=await _Be(e,o,{isFullCdpEnabled:r==null?void 0:()=>r.isFullCdpEnabled()});return rI(e,i)}',
  PATCHED: 'async function PC(e,t,r){let n;try{n=await D1(t.getInfo(),AC,"browser backend info",{reason:"browser_connect_failed",stage:"connect"})}catch(a){n=await D1(t.sendSessionRequest("getInfo",{tabMentionProviderOnly:!0}),AC,"browser light backend info",{reason:"browser_connect_failed",stage:"connect"});n={...n,cdpTimingVersion:2,cursorTimingVersion:1,blobDownloadsSupported:!0,apiSupportOverrides:{"BrowserUser.getTabContext":!0},agentRequestHeaderEnabled:!1,requestHeadersVersion:1,capabilities:{browser:[],tab:[]}}}let o=await pne(n,e).catch(a=>(it(a),n)),i=await _Be(e,o,{isFullCdpEnabled:r==null?void 0:()=>r.isFullCdpEnabled()});return rI(e,i)}',
});

export const CONFIG = Object.freeze({
  REMOTE_TABLE: 'features',
  REMOTE_KEY: 'remote_connections',
  DESKTOP_TABLE: 'desktop',
  ENABLED_EFFORTS_KEY: 'enabled-reasoning-efforts',
  SHOW_ULTRA_KEY: 'show-ultra-in-model-picker-slider',
});

// Desktop-only model-control settings. The stock default for
// enabled-reasoning-efforts is ["low","medium","high","xhigh","ultra","persistent"]
// (no "max") and show-ultra-in-model-picker-slider defaults to false. This
// profile mirrors the verified local config: add "max", keep "ultra", and turn
// the slider flag on. Only levels supported by the selected model are shown.
export const REASONING = Object.freeze({
  VALID_EFFORTS: Object.freeze(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']),
  ENABLED_EFFORTS: Object.freeze(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']),
  SHOW_ULTRA: true,
});

export const CACHE = Object.freeze({
  I18N_LAYER: '72216192',
  AUTO_INSTALL_CONFIG: '741821319',
  CU_GATES: ['410065390', '1506311413'],
  ZH_RULE: 'local-zh',
  CU_RULE: 'local-cua',
  KEY_PREFIX: Buffer.from('_app://-\u0000\u0001', 'latin1'),
  EVAL_PREFIX: 'statsig.cached.evaluations.',
  BACKUP_PREFIX: '__chatgpt_zh_cache_backup__.',
  META_NAME: 'statsig.last_modified_time.evaluations',
  ENV_NAME: 'CODEX_ELECTRON_ENABLE_WINDOWS_COMPUTER_USE',
});

// Legacy fixed path (retail OpenAI.Codex_2p2nqsd0c76g0). Kept for callers that
// imported it directly; run() now auto-discovers every OpenAI.Codex* package
// (retail, OpenAI.CodexBeta, future canary packages) and picks the data
// directory that actually contains Statsig cache data.
export function defaultDatabasePath(home = os.homedir(), localAppData = process.env.LOCALAPPDATA) {
  return path.join(
    localAppData,
    'Packages', 'OpenAI.Codex_2p2nqsd0c76g0',
    'LocalCache', 'Roaming', 'Codex', 'web', 'Codex', 'Default', 'Local Storage', 'leveldb',
  );
}

// ---- Codex package / data-directory auto discovery ---------------------------

/**
 * Parse a Store package directory name such as
 *   OpenAI.CodexBeta_26.727.4816.0_x64__2p2nqsd0c76g0
 * or the package-family directory name OpenAI.CodexBeta_2p2nqsd0c76g0.
 */
export function parsePackageDirName(dirName) {
  const text = String(dirName || '');
  const full = /^(.+?)_(\d+(?:\.\d+)+)_([^_]+)__([a-z0-9]+)$/i.exec(text);
  if (full) {
    return {
      packageDirName: text,
      packageName: full[1],
      version: full[2],
      arch: full[3],
      publisherId: full[4],
      packageFamilyName: `${full[1]}_${full[4]}`,
    };
  }
  const family = /^(.+?)_([a-z0-9]{8,20})$/i.exec(text);
  if (family) {
    return {
      packageDirName: text,
      packageName: family[1],
      version: null,
      arch: null,
      publisherId: family[2],
      packageFamilyName: text,
    };
  }
  return {
    packageDirName: text,
    packageName: text.split('_')[0] || text,
    version: null,
    arch: null,
    publisherId: null,
    packageFamilyName: null,
  };
}

/** Infer Codex package metadata from a Local Storage leveldb path. */
export function packageFromDbPath(dbPath) {
  const m = /[\\/]Packages[\\/]([^\\/]+)[\\/]/i.exec(path.resolve(String(dbPath || '')));
  if (!m) return null;
  const info = parsePackageDirName(m[1]);
  return /^OpenAI\.Codex/i.test(info.packageName) ? info : null;
}

/**
 * List candidate Codex renderer Local Storage LevelDB directories without
 * opening them. Covers every Openai.Codex* Store package (retail, Beta, ...)
 * and the non-packaged %APPDATA%\Codex layout.
 */
export function discoverCodexDatabases({ localAppData = process.env.LOCALAPPDATA, appData = process.env.APPDATA } = {}) {
  const candidates = [];
  const seen = new Set();
  const addCandidate = (dbPath, meta) => {
    const resolved = path.resolve(dbPath);
    if (seen.has(resolved.toLowerCase())) return;
    if (!fs.existsSync(path.join(resolved, 'CURRENT'))) return;
    seen.add(resolved.toLowerCase());
    candidates.push({ dbPath: resolved, ...meta });
  };
  const webProfiles = webRoot => {
    const out = [];
    if (!webRoot) return out;
    let entries = [];
    try { entries = fs.readdirSync(webRoot, { withFileTypes: true }); } catch { return out; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      out.push(path.join(webRoot, entry.name, 'Default', 'Local Storage', 'leveldb'));
    }
    return out;
  };

  if (localAppData) {
    const packagesRoot = path.join(localAppData, 'Packages');
    let dirs = [];
    try { dirs = fs.readdirSync(packagesRoot, { withFileTypes: true }); } catch {}
    for (const dir of dirs) {
      if (!dir.isDirectory() || !/^OpenAI\.Codex/i.test(dir.name)) continue;
      const meta = parsePackageDirName(dir.name);
      const localCache = path.join(packagesRoot, dir.name, 'LocalCache');
      // UserDataDirectoryName is "Codex" in current builds, but do not hard-code
      // it (or Roaming/ChatGPT): enumerate every <LocalCache>\<Roaming|Local>\
      // <AppName>\web\<profile>\Default\Local Storage\leveldb. The in-app
      // browser's own codex-browser-app profile has no Default layer and is
      // therefore never selected.
      for (const base of [path.join(localCache, 'Roaming'), path.join(localCache, 'Local')]) {
        let apps = [];
        try { apps = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
        for (const app of apps) {
          if (!app.isDirectory()) continue;
          for (const dbPath of webProfiles(path.join(base, app.name, 'web'))) {
            addCandidate(dbPath, { source: 'store', ...meta });
          }
        }
      }
    }
  }
  if (appData) {
    for (const webRoot of [path.join(appData, 'Codex', 'web'), path.join(appData, 'ChatGPT', 'web')]) {
      for (const dbPath of webProfiles(webRoot)) {
        addCandidate(dbPath, {
          source: 'roaming', packageDirName: null, packageName: null, version: null, arch: null, publisherId: null, packageFamilyName: null,
        });
      }
    }
  }
  return candidates;
}

async function probeLevelDbCopy(dbPath, ClassicLevel) {
  const result = { evalNames: [], backupNames: [], stableIdKeys: [], error: null };
  let tempDir = null;
  let db = null;
  try {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-lf-probe-'));
    for (const entry of fs.readdirSync(dbPath, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name === 'LOCK') continue;
      fs.copyFileSync(path.join(dbPath, entry.name), path.join(tempDir, entry.name));
    }
    db = new ClassicLevel(tempDir, { keyEncoding: 'buffer', valueEncoding: 'buffer' });
    await db.open();
    for await (const [key] of db.iterator()) {
      const k = Buffer.from(key);
      if (!k.subarray(0, CACHE.KEY_PREFIX.length).equals(CACHE.KEY_PREFIX)) continue;
      const name = k.subarray(CACHE.KEY_PREFIX.length).toString('latin1');
      if (name.startsWith(CACHE.BACKUP_PREFIX + CACHE.EVAL_PREFIX)) result.backupNames.push(name.slice(CACHE.BACKUP_PREFIX.length));
      else if (name.startsWith(CACHE.EVAL_PREFIX)) result.evalNames.push(name);
      else if (name.startsWith('statsig.stable_id.')) result.stableIdKeys.push(name);
    }
  } catch (error) {
    result.error = error?.message || String(error);
  } finally {
    try { if (db) await db.close(); } catch {}
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  }
  return result;
}

function scoreProbe(probe) {
  if (!probe || probe.error) return -1;
  return (probe.evalNames.length ? 4 : 0) + (probe.backupNames.length ? 2 : 0) + (probe.stableIdKeys.length ? 1 : 0);
}

function candidateLabel(c, index = 0) {
  const pkg = c.packageName || c.source || 'Codex';
  return `  ${index + 1}. ${pkg}${c.version ? ` ${c.version}` : ''}\n     ${c.dbPath}`;
}

/**
 * Probe each candidate on a throw-away copy (never touching the originals) and
 * pick the data directory that actually holds Statsig evaluation data.
 */
export async function selectCodexDatabase({ candidates, packageHint, ClassicLevel }) {
  if (!candidates?.length) throw new Error('没有找到任何 Codex 桌面端数据目录。请先正常启动一次原版 Codex（Microsoft Store 的 OpenAI.Codex / OpenAI.CodexBeta 等），等主界面加载后完全退出，再运行本工具。');
  let list = candidates;
  if (packageHint) {
    const hint = String(packageHint).trim().toLowerCase();
    list = candidates.filter(c => {
      const dir = (c.packageDirName || '').toLowerCase();
      const name = (c.packageName || '').toLowerCase();
      const family = (c.packageFamilyName || '').toLowerCase();
      return name === hint || family === hint || dir === hint || (dir && dir.startsWith(hint + '_'));
    });
    if (!list.length) {
      throw new Error(`没有找到匹配 --package "${packageHint}" 的 Codex 数据目录。已发现的候选：\n${candidates.map(candidateLabel).join('\n')}`);
    }
  }
  const probed = [];
  for (const candidate of list) {
    const probe = await probeLevelDbCopy(candidate.dbPath, ClassicLevel);
    probed.push({
      ...candidate,
      probe,
      score: scoreProbe(probe),
      hasEvalCache: probe.evalNames.length > 0,
      hasBackupCache: probe.backupNames.length > 0,
    });
  }
  const maxScore = Math.max(...probed.map(c => c.score));
  const best = probed.filter(c => c.score === maxScore);
  if (maxScore > 0 && best.length === 1) return { chosen: best[0], candidates: probed };
  if (maxScore <= 0) {
    // Fresh offline profile: no Statsig data anywhere yet. Prefer the single
    // Store package over the empty %APPDATA%\Codex fallback directory.
    const storeOnly = probed.filter(c => c.source === 'store');
    if (storeOnly.length === 1) return { chosen: storeOnly[0], candidates: probed };
    if (probed.length === 1) return { chosen: probed[0], candidates: probed };
  }
  const ambiguous = maxScore > 0 ? best : (probed.filter(c => c.source === 'store').length > 1 ? probed.filter(c => c.source === 'store') : probed);
  throw new Error(
    `找到多个 Codex 数据目录，无法确定要处理哪一个（可能同时安装了正式版与 Beta）。请用 --package <包名>（例如 OpenAI.Codex 或 OpenAI.CodexBeta）或 --db <目录> 指定：\n`
    + ambiguous.map(candidateLabel).join('\n')
  );
}

// ---- Installed package lookup + i18n gate probe --------------------------------

function psSingleQuote(value) {
  return String(value).replaceAll("'", "''");
}

/** Locate the installed Store package (supports retail OpenAI.Codex and OpenAI.CodexBeta). */
export function findInstalledPackage(packageName, packageFamilyName = null, { windowsAppsDirs } = {}) {
  if (!packageName) return null;
  const dirs = windowsAppsDirs || [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps'),
    'C:\\Program Files\\WindowsApps',
  ];
  const escaped = String(packageName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}_(\\d+(?:\\.\\d+)+)_([^_]+)__([a-z0-9]+)$`, 'i');
  const publisherId = packageFamilyName && packageFamilyName.includes('_')
    ? packageFamilyName.slice(packageFamilyName.lastIndexOf('_') + 1).toLowerCase()
    : null;
  const found = [];
  for (const dir of new Set(dirs.filter(Boolean))) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const m = re.exec(entry.name);
      if (!m) continue;
      if (publisherId && m[3].toLowerCase() !== publisherId) continue;
      const installLocation = path.join(dir, entry.name);
      const exePath = path.join(installLocation, 'app', 'ChatGPT.exe');
      if (!fs.existsSync(exePath)) continue;
      found.push({
        packageName, version: m[1], arch: m[2], publisherId: m[3],
        packageFamilyName: `${packageName}_${m[3]}`, packageFullName: entry.name,
        installLocation, exePath,
      });
    }
  }
  if (found.length) {
    found.sort((a, b) => compareVersionNames(b.version, a.version));
    return found[0];
  }
  if (process.platform === 'win32') {
    const script = `$ErrorActionPreference='SilentlyContinue'; $p = Get-AppxPackage -Name '${psSingleQuote(packageName)}' | Sort-Object Version -Descending | Select-Object -First 1; if ($p) { $p | Select-Object Name, Version, PackageFamilyName, PackageFullName, InstallLocation, @{n='Exe';e={ Join-Path $_.InstallLocation 'app\\ChatGPT.exe' }} | ConvertTo-Json -Compress }`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    if (r.status === 0 && r.stdout?.trim()) {
      try {
        const p = JSON.parse(r.stdout.trim());
        if (p?.InstallLocation) {
          return {
            packageName: p.Name || packageName,
            version: String(p.Version || ''),
            packageFamilyName: p.PackageFamilyName || packageFamilyName,
            packageFullName: p.PackageFullName || null,
            installLocation: p.InstallLocation,
            exePath: p.Exe || path.join(p.InstallLocation, 'app', 'ChatGPT.exe'),
          };
        }
      } catch {}
    }
  }
  return null;
}

/** Streaming byte search that keeps a small overlap so patterns may cross chunk borders. */
export function scanFileForPatterns(filePath, patterns, { chunkSize = 8 * 1024 * 1024 } = {}) {
  const needles = patterns.map(p => Buffer.from(String(p), 'utf8'));
  const found = new Array(needles.length).fill(false);
  const maxLen = Math.max(...needles.map(n => n.length));
  const span = Math.max(1, Math.floor(chunkSize), maxLen);
  const buf = Buffer.alloc(span + maxLen - 1);
  const fd = fs.openSync(filePath, 'r');
  try {
    let carry = 0;
    let position = 0;
    let remaining = fs.fstatSync(fd).size;
    while (remaining > 0 && found.some(v => !v)) {
      const toRead = Math.min(span, remaining);
      const bytesRead = fs.readSync(fd, buf, carry, toRead, position);
      if (!bytesRead) break;
      position += bytesRead;
      remaining -= bytesRead;
      const view = buf.subarray(0, carry + bytesRead);
      for (let i = 0; i < needles.length; i++) {
        if (!found[i] && view.indexOf(needles[i]) !== -1) found[i] = true;
      }
      const keep = Math.min(maxLen - 1, view.length);
      if (keep > 0) view.copy(buf, 0, view.length - keep, view.length);
      carry = keep;
    }
  } finally {
    fs.closeSync(fd);
  }
  return found;
}

/**
 * Check whether the installed app's bundle still gates the UI language on
 * layer 72216192 / enable_i18n. This replaces hard-coded version allow-lists:
 * if a future build keeps this gate, --zh keeps working; if it moves or is
 * renamed, apply fails cleanly instead of silently writing a useless cache.
 */
export function probeI18nBundle(installLocation, options = {}) {
  const bases = [path.join(installLocation, 'app', 'resources'), path.join(installLocation, 'resources')];
  let firstResult = null;
  for (const base of bases) {
    for (const name of ['webview.asar', 'app.asar']) {
      const file = path.join(base, name);
      let stat;
      try { stat = fs.statSync(file); } catch { continue; }
      if (!stat.isFile()) continue;
      let found;
      try {
        found = scanFileForPatterns(file, ['enable_i18n', CACHE.I18N_LAYER], options);
      } catch (error) {
        return { checked: false, file, compatible: null, enableI18n: null, i18nLayer: null, error: error.message };
      }
      const result = { checked: true, file, enableI18n: found[0], i18nLayer: found[1], compatible: found[0] && found[1] };
      if (result.compatible) return result;
      firstResult ||= result;
    }
  }
  return firstResult || { checked: false, file: null, compatible: null, enableI18n: null, i18nLayer: null };
}

// ---- Fresh-cache bootstrap: ask the running app for the real Statsig key ------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function getFreePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function listCodexProcesses() {
  const script = "Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Select-Object Id, Path | ConvertTo-Json -Compress";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (r.error || r.status !== 0) return null;
  const text = (r.stdout || '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return (Array.isArray(parsed) ? parsed : [parsed]).map(p => ({ id: p.Id, path: p.Path || '' }));
  } catch {
    return null;
  }
}

function closeCodexProcesses(installRoot) {
  const script = `$root = '${psSingleQuote(installRoot)}'
$get = { Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase) } }
& $get | ForEach-Object { try { $_.CloseMainWindow() | Out-Null } catch {} }
Start-Sleep -Seconds 3
& $get | ForEach-Object { try { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } catch {} }
Start-Sleep -Seconds 1`;
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8', timeout: 30000, windowsHide: true });
}

/**
 * Fresh offline profiles have no statsig.cached.evaluations.<hash> entry yet,
 * and that hash depends on the live Statsig user object (account/stableID/SDK
 * key), so it cannot be guessed offline. Launch the original app once with a
 * temporary loopback DevTools port, use its own Statsig client to discover the
 * cache key, write the same local-zh cache (and baseline backup) as the legacy
 * tools/enable-zh.mjs, verify via the app, then close the temporary instance.
 */
export async function bootstrapZhCache({ io, installed, candidateDbPath, ClassicLevel }) {
  if (process.platform !== 'win32') throw new Error('自动获取 Statsig 缓存键仅支持 Windows 桌面版。');
  const procs = listCodexProcesses();
  if (procs === null) throw new Error('无法确认 Codex 是否已退出（PowerShell 进程查询失败），已停止自动取键。请完全退出 Codex 后重试。');
  if (procs.length) throw new Error(`检测到 Codex 仍在运行（PID ${procs.map(p => p.id).join(', ')}）。请先从开始菜单/托盘完全退出 Codex，再重新运行本工具；自动取键需要由工具临时启动一次原版。`);
  const port = await getFreePort();
  io.log(`还没有可用的 Statsig 评估缓存键；正在通过原版自身的 Statsig 客户端获取（临时本机回环调试端口 ${port}）…`);
  const launchScript = `$ErrorActionPreference='Stop'; Invoke-CommandInDesktopPackage -PackageFamilyName '${psSingleQuote(installed.packageFamilyName)}' -AppId 'App' -Command '${psSingleQuote(installed.exePath)}' -Args '--remote-debugging-port=${port} --remote-allow-origins=*'`;
  const launched = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', launchScript], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  if (launched.error && launched.error.code !== 'ETIMEDOUT') throw new Error(`无法启动原版 Codex：${launched.error.message}`);
  if (!launched.error && launched.status !== 0) throw new Error(`无法启动原版 Codex：${(launched.stderr || launched.stdout || '').trim().slice(0, 600)}`);
  const enableZh = path.join(path.dirname(fileURLToPath(import.meta.url)), 'enable-zh.mjs');
  let child = null;
  try {
    io.log('临时启动的原版 Codex 正在加载；等待它给出当前用户的缓存键并写入中文层…');
    child = spawnSync(process.execPath, [enableZh, 'apply', '--port', String(port)], { encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  } finally {
    closeCodexProcesses(installed.installLocation);
    for (let i = 0; i < 20; i++) {
      const remaining = listCodexProcesses();
      if (remaining && !remaining.some(p => p.path && p.path.toLowerCase().startsWith(installed.installLocation.toLowerCase()))) break;
      await sleep(500);
    }
  }
  const output = `${child?.stdout || ''}${child?.stderr || ''}`.trim();
  const probe = await probeLevelDbCopy(candidateDbPath, ClassicLevel);
  if (!probe.evalNames.length && !probe.backupNames.length) {
    const tail = output.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(-6).join('\n');
    throw new Error(`自动获取 Statsig 缓存键失败：原版没有写出中文缓存。${tail ? `\n${tail}` : ''}\n可完全退出 Codex 后重试；或按 docs/how-it-works.md 的旧版步骤手动启动带调试端口的原版并运行 tools/enable-zh.mjs。`);
  }
  if (child?.status === 0) io.log('已通过原版获取当前用户的 Statsig 缓存键并写入中文层，临时启动的 Codex 已关闭。');
  else io.log('已写入中文层缓存，但界面中文校验未通过（通常是应用语言/系统语言不是中文）。若启动后仍为英文，请在 设置 → 通用 → 应用语言 选择 简体中文 后重启。');
  return probe;
}

export function defaultConfigPath(home = os.homedir(), codexHome = process.env.CODEX_HOME) {
  return path.join(codexHome || path.join(home, '.codex'), 'config.toml');
}

export function defaultBrowserCacheRoot(home = os.homedir(), codexHome = process.env.CODEX_HOME) {
  return path.join(codexHome || path.join(home, '.codex'), 'plugins', 'cache', 'openai-bundled', 'browser');
}

function compareVersionNames(a, b) {
  const pa = (String(a).match(/\d+/g) || []).map(Number);
  const pb = (String(b).match(/\d+/g) || []).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return String(a).localeCompare(String(b));
}
function searchBrowserServiceInRoot(root) {
  if (!root) return null;
  let stat;
  try { stat = fs.statSync(root); } catch { return null; }
  if (stat.isFile()) return root;
  if (!stat.isDirectory()) return null;
  const direct = path.join(root, 'scripts', 'browser-service.mjs');
  if (fs.existsSync(direct)) return direct;
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return null; }
  const versions = entries
    .filter(e => (e.isDirectory() || e.isSymbolicLink()) && e.name !== 'latest' && !e.name.startsWith('.'))
    .map(e => e.name)
    .sort(compareVersionNames)
    .reverse();
  for (const version of versions) {
    const candidate = path.join(root, version, 'scripts', 'browser-service.mjs');
    if (fs.existsSync(candidate)) return candidate;
  }
  const latest = path.join(root, 'latest', 'scripts', 'browser-service.mjs');
  return fs.existsSync(latest) ? latest : null;
}

/** Locate the cached Browser plugin's browser-service.mjs. Returns null when absent. */
export function findBrowserServicePath(explicit, home = os.homedir(), codexHome = process.env.CODEX_HOME) {
  if (explicit) {
    const resolved = path.resolve(explicit);
    return searchBrowserServiceInRoot(resolved) || resolved;
  }
  return searchBrowserServiceInRoot(defaultBrowserCacheRoot(home, codexHome));
}

export function isBrowserUsePatched(source) {
  return typeof source === 'string' && source.includes(BROWSER.PATCHED);
}

/** Pure, idempotent text patch for browser-service.mjs. */
export function patchBrowserUseService(source) {
  if (typeof source !== 'string') throw new Error('browser-service.mjs 内容不是文本');
  if (isBrowserUsePatched(source)) return { changed: false, source };
  if (source.includes(BROWSER.MARKER)) {
    throw new Error('browser-service.mjs 里已有未知来源的离线兜底标记，无法安全覆盖');
  }
  const count = source.split(BROWSER.ORIGINAL).length - 1;
  if (count !== 1) {
    throw new Error(`Browser 插件版本可能已变化：预期补丁位置出现 ${count} 处（需要恰好 1 处）`);
  }
  return { changed: true, source: source.replace(BROWSER.ORIGINAL, BROWSER.PATCHED) };
}

/** Pure, idempotent reverse of patchBrowserUseService. */
export function unpatchBrowserUseService(source) {
  if (typeof source !== 'string') throw new Error('browser-service.mjs 内容不是文本');
  if (!source.includes(BROWSER.PATCHED)) {
    if (source.includes(BROWSER.MARKER)) {
      throw new Error('browser-service.mjs 里的离线兜底标记不是本工具写入的格式，无法安全还原');
    }
    return { changed: false, source };
  }
  const count = source.split(BROWSER.PATCHED).length - 1;
  if (count !== 1) {
    throw new Error(`browser-service.mjs 里发现 ${count} 处本工具补丁，无法安全还原`);
  }
  return { changed: true, source: source.replace(BROWSER.PATCHED, BROWSER.ORIGINAL) };
}

const HELP = `Codex 桌面端可选本地增强（Windows）

用法：
  node tools/codex-local-features.mjs status
  node tools/codex-local-features.mjs apply  --zh
  node tools/codex-local-features.mjs apply  --computer-use
  node tools/codex-local-features.mjs apply  --browser-use
  node tools/codex-local-features.mjs apply  --reasoning-efforts
  node tools/codex-local-features.mjs apply  --remote-connections
  node tools/codex-local-features.mjs apply  --zh --computer-use --browser-use --reasoning-efforts --remote-connections
  node tools/codex-local-features.mjs remove --zh
  node tools/codex-local-features.mjs remove --computer-use
  node tools/codex-local-features.mjs remove --browser-use
  node tools/codex-local-features.mjs remove --reasoning-efforts
  node tools/codex-local-features.mjs remove --remote-connections
  node tools/codex-local-features.mjs restore

说明：
  apply   启用指定功能；不关闭其他已启用的本地功能。可同时给多个开关。
  remove  只关闭指定功能；其他项保持原状。--remote-connections / --reasoning-efforts 会恢复对应配置项在首次由本工具接管前的值。
  restore 关闭全部本地增强，并恢复首次修改前的原始评估缓存、用户环境变量、Browser 插件缓存与 config.toml 配置。
  status  查看本地覆盖、原始备份及有效状态（也需要先退出 Codex）。

功能：
  --zh                  原版内置简体中文界面（Statsig 缓存；自动探测 OpenAI.Codex* 包，
                        无评估缓存时会在 Codex 已退出前提下临时启动一次原版自动取键）
  --computer-use        Windows 原生 Computer Use 门控及用户环境变量
  --browser-use         Edge/Chrome 扩展网页接管离线兜底（可逆修补 Browser 插件缓存）
  --reasoning-efforts   config.toml 中 [desktop] 的思考强度选项：列出 low..max 与 ultra，并显示 Ultra 滑块
  --remote-connections  config.toml 中的 [features].remote_connections = true（SSH / Remote 连接开关）

运行前必须从托盘/任务栏完全退出 Codex（apply --zh 需要自动取键时会由工具临时启动一次并关闭原版）。
脚本只改当前用户的 Codex 应用缓存与配置，不修改 WindowsApps 中的任何文件、Edge/Chrome 扩展
或其用户数据，也不需要管理员权限。

高级选项：
  --db <leveldb目录>       指定渲染进程 Local Storage 的 LevelDB 目录（不自动探测）
  --package <包名>         多个 Codex 包并存时指定，例如 OpenAI.Codex 或 OpenAI.CodexBeta
  --config <config.toml>   指定 Codex 配置文件（默认 %USERPROFILE%\\.codex\\config.toml）
  --browser-service <路径> 指定 Browser 插件的 browser-service.mjs 或其缓存目录
  --level-module <目录>    指定 classic-level 模块的位置
  --backup-dir <目录>      指定本次文件级快照的位置
  --cache-key <名称>       有多个 Statsig 评估缓存时明确选择
  --no-bootstrap           完全没有 Statsig 评估缓存时不要自动启动原版取键（只报错）
  --no-env                 不改 Windows 用户环境变量（诊断/测试用）
`;

export function parseCli(argv) {
  const [command = 'help', ...rest] = argv;
  const opts = { command, features: new Set(), manageEnv: true, autoBootstrap: true };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--zh') opts.features.add(FEATURES.ZH);
    else if (arg === '--computer-use') opts.features.add(FEATURES.COMPUTER_USE);
    else if (arg === '--browser-use' || arg === '--browser') opts.features.add(FEATURES.BROWSER_USE);
    else if (arg === '--reasoning-efforts' || arg === '--reasoning') opts.features.add(FEATURES.REASONING_EFFORTS);
    else if (arg === '--remote-connections') opts.features.add(FEATURES.REMOTE_CONNECTIONS);
    else if (arg === '--no-env') opts.manageEnv = false;
    else if (arg === '--no-bootstrap') opts.autoBootstrap = false;
    else if (['--db', '--level-module', '--backup-dir', '--cache-key', '--config', '--browser-service', '--package'].includes(arg)) {
      const value = rest[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 需要一个值`);
      const key = { '--db': 'dbPath', '--level-module': 'levelModule', '--backup-dir': 'backupDir', '--cache-key': 'cacheKey', '--config': 'configPath', '--browser-service': 'browserServicePath', '--package': 'packageHint' }[arg];
      opts[key] = value;
    } else if (arg === '--help' || arg === '-h') opts.command = 'help';
    else throw new Error(`未知参数：${arg}`);
  }
  if (opts.cacheKey && !opts.cacheKey.startsWith(CACHE.EVAL_PREFIX)) opts.cacheKey = CACHE.EVAL_PREFIX + opts.cacheKey;
  return opts;
}

function encodeLocalStorage(value) {
  // Chromium Local Storage LevelDB value: 0x01 = UTF-8/Latin-1 string encoding.
  return Buffer.concat([Buffer.from([1]), Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8')]);
}
function decodeLocalStorage(buffer) {
  if (!buffer?.length || buffer[0] !== 1) throw new Error('不是预期的 Chromium LocalStorage 值编码');
  return JSON.parse(buffer.subarray(1).toString('utf8'));
}
function bufferKey(suffix) {
  return Buffer.concat([CACHE.KEY_PREFIX, Buffer.from(suffix, 'latin1')]);
}
function parseEnvelope(buffer) {
  return decodeLocalStorage(buffer);
}
function parseEvaluation(envelope) {
  return JSON.parse(envelope.data);
}
function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}
function emptyEvaluation(now) {
  return {
    has_updates: true,
    time: now,
    feature_gates: {},
    dynamic_configs: {},
    layer_configs: {},
    param_stores: {},
    sdk_flags: {},
    exposures: {},
  };
}

export function isZhOverride(evaluation) {
  const layer = evaluation?.layer_configs?.[CACHE.I18N_LAYER];
  return layer?.rule_id === CACHE.ZH_RULE && layer?.value?.enable_i18n === true;
}
export function isZhEffectivelyEnabled(evaluation) {
  return evaluation?.layer_configs?.[CACHE.I18N_LAYER]?.value?.enable_i18n === true;
}
export function isCuOverride(evaluation) {
  const gates = CACHE.CU_GATES.some(id => evaluation?.feature_gates?.[id]?.rule_id === CACHE.CU_RULE);
  const install = evaluation?.dynamic_configs?.[CACHE.AUTO_INSTALL_CONFIG]?.rule_id === CACHE.CU_RULE;
  return gates || install;
}
export function isCuEffectivelyEnabled(evaluation) {
  return CACHE.CU_GATES.every(id => evaluation?.feature_gates?.[id]?.value === true);
}
function isPureSynthetic(evaluation) {
  if (!evaluation) return false;
  const featureGateEntries = Object.entries(evaluation.feature_gates || {});
  const dynamicEntries = Object.entries(evaluation.dynamic_configs || {});
  const layerEntries = Object.entries(evaluation.layer_configs || {});
  const ours = new Set([CACHE.ZH_RULE, CACHE.CU_RULE]);
  return (layerEntries.length > 0 || featureGateEntries.length > 0 || dynamicEntries.length > 0)
    && featureGateEntries.every(([, v]) => ours.has(v?.rule_id))
    && dynamicEntries.every(([, v]) => ours.has(v?.rule_id))
    && layerEntries.every(([, v]) => ours.has(v?.rule_id));
}

function applyZhOverride(evaluation) {
  const value = { enable_i18n: true, locale_source: 'IDE' };
  const base = { name: CACHE.I18N_LAYER, rule_id: CACHE.ZH_RULE, value };
  evaluation.dynamic_configs[CACHE.I18N_LAYER] = { ...cloneJson(base), secondary_exposures: [] };
  evaluation.layer_configs[CACHE.I18N_LAYER] = { ...cloneJson(base), group: CACHE.ZH_RULE, secondary_exposures: [] };
}
function applyCuOverride(evaluation) {
  for (const id of CACHE.CU_GATES) {
    evaluation.feature_gates[id] = {
      name: id, value: true, rule_id: CACHE.CU_RULE, id_type: 'userID', secondary_exposures: [],
    };
  }
  evaluation.dynamic_configs[CACHE.AUTO_INSTALL_CONFIG] = {
    name: CACHE.AUTO_INSTALL_CONFIG, rule_id: CACHE.CU_RULE, value: { enabled: true }, secondary_exposures: [],
  };
}

/** Pure state transition: materialize the baseline plus the locally managed features. */
export function buildEvaluation(baselineEvaluation, managedFeatures, now = Date.now()) {
  const evaluation = baselineEvaluation ? cloneJson(baselineEvaluation) : emptyEvaluation(now);
  evaluation.has_updates = true;
  evaluation.time = now;
  evaluation.feature_gates ||= {};
  evaluation.dynamic_configs ||= {};
  evaluation.layer_configs ||= {};
  evaluation.param_stores ||= {};
  evaluation.sdk_flags ||= {};
  evaluation.exposures ||= {};
  if (managedFeatures.has(FEATURES.ZH)) applyZhOverride(evaluation);
  if (managedFeatures.has(FEATURES.COMPUTER_USE)) applyCuOverride(evaluation);
  return evaluation;
}

// ---- Windows user environment variable (only for Computer Use) -------------
function powershell(script) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true,
  });
  if (result.error) throw new Error(`无法调用 PowerShell 管理用户环境变量：${result.error.message}`);
  if (result.status !== 0) throw new Error(`PowerShell 失败：${(result.stderr || result.stdout || '').trim()}`);
  return (result.stdout || '').trim();
}
export function readUserEnv(name = CACHE.ENV_NAME, runner = powershell) {
  return runner(`[Environment]::GetEnvironmentVariable('${name}','User')`) || null;
}
export function writeUserEnv(name, value, runner = powershell) {
  const literal = value == null ? '$null' : `'${String(value).replaceAll("'", "''")}'`;
  runner(`[Environment]::SetEnvironmentVariable('${name}',${literal},'User')`);
}

function findLevelModule(explicit) {
  const home = os.homedir();
  const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const candidates = [
    explicit,
    path.join(repoRoot, 'node_modules', 'classic-level'),
    path.join(home, '.codex', 'marketplaces', 'openai-bundled', 'plugins', 'browser', 'node_modules', 'classic-level'),
    path.join(home, '.codex', 'plugins', 'cache', 'openai-bundled', 'browser', 'latest', 'node_modules', 'classic-level'),
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(path.join(p, 'index.js')));
  if (!found) throw new Error('找不到 classic-level 模块。请先在仓库根目录运行 npm install，或用 --level-module 指向已安装的 classic-level 目录。\n已检查：\n  ' + candidates.join('\n  '));
  return found;
}

function takeRawSnapshot(dbPath, backupRoot, configPath, browserServicePath) {
  let backupDir = backupRoot;
  for (let suffix = 2; fs.existsSync(backupDir) && fs.readdirSync(backupDir).length > 0; suffix++) backupDir = `${backupRoot}-${suffix}`;
  fs.mkdirSync(backupDir, { recursive: true });
  let copied = 0;
  for (const file of fs.readdirSync(dbPath)) {
    if (file === 'LOCK') continue;
    const src = path.join(dbPath, file);
    try {
      if (!fs.statSync(src).isFile()) continue;
      fs.copyFileSync(src, path.join(backupDir, file));
      copied++;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  let configCopied = false;
  if (configPath && fs.existsSync(configPath) && fs.statSync(configPath).isFile()) {
    fs.copyFileSync(configPath, path.join(backupDir, 'config.toml'));
    configCopied = true;
  }
  let browserServiceCopied = false;
  let browserServiceFile = null;
  if (browserServicePath && fs.existsSync(browserServicePath)) {
    try {
      if (fs.statSync(browserServicePath).isFile()) {
        browserServiceFile = path.join(backupDir, 'browser-service.mjs');
        fs.copyFileSync(browserServicePath, browserServiceFile);
        browserServiceCopied = true;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return { backupDir, copied, configCopied, browserServiceCopied, browserServiceFile };
}

function selectEvaluation(entries, requestedKey) {
  const candidates = [];
  for (const [key, value] of entries) {
    if (!key.subarray(0, CACHE.KEY_PREFIX.length).equals(CACHE.KEY_PREFIX)) continue;
    const name = key.subarray(CACHE.KEY_PREFIX.length).toString('latin1');
    if (!name.startsWith(CACHE.EVAL_PREFIX)) continue;
    let envelope;
    let evaluation;
    try {
      envelope = parseEnvelope(value);
      evaluation = parseEvaluation(envelope);
    } catch { continue; }
    candidates.push({ key, name, envelope, evaluation });
  }
  if (requestedKey) {
    const hit = candidates.find(c => c.name === requestedKey);
    if (!hit) throw new Error(`找不到指定的评估缓存：${requestedKey}`);
    return hit;
  }
  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) return null;
  const ours = candidates.filter(c => isZhOverride(c.evaluation) || isCuOverride(c.evaluation));
  if (ours.length === 1) return ours[0];
  throw new Error(`找到 ${candidates.length} 个 Statsig 评估缓存，请用 --cache-key 指定：\n  ` + candidates.map(c => c.name).join('\n  '));
}

function readStableId(entries) {
  for (const [key, value] of entries) {
    if (!key.subarray(0, CACHE.KEY_PREFIX.length).equals(CACHE.KEY_PREFIX)) continue;
    const name = key.subarray(CACHE.KEY_PREFIX.length).toString('latin1');
    if (!name.startsWith('statsig.stable_id.')) continue;
    try {
      const valueParsed = decodeLocalStorage(value);
      if (typeof valueParsed === 'string') return valueParsed;
    } catch {}
  }
  return undefined;
}

// ---- Codex config.toml: [features].remote_connections -----------------------
// The desktop renderer reads config.features.remote_connections as the master
// switch for SSH/Remote connections. The bundled CLI does not know this
// desktop-only key and prints an "unknown feature" warning, but the desktop
// app still honours it. Edit only this one boolean and preserve the rest of the
// user's file byte-for-byte where possible.
function stripLineEnding(line) {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}
function unquoteTomlKeyPart(part) {
  const p = part.trim();
  if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) return p.slice(1, -1);
  return p;
}
function normalizeTomlKeyPath(key) {
  const parts = [];
  let cur = '';
  let quote = null;
  for (const ch of key) {
    if (quote) { cur += ch; if (ch === quote) quote = null; }
    else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === '.') { parts.push(cur); cur = ''; }
    else cur += ch;
  }
  parts.push(cur);
  return parts.map(unquoteTomlKeyPart).join('.');
}
function findUnquotedEquals(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) { if (ch === quote) quote = null; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return -1;
    else if (ch === '=') return i;
  }
  return -1;
}
function parseTomlTableHeader(line) {
  const t = stripLineEnding(line).trim();
  let m = t.match(/^\[\[\s*([^\[\]]+?)\s*\]\]\s*(?:#.*)?$/);
  if (m) return { array: true, name: normalizeTomlKeyPath(m[1]) };
  m = t.match(/^\[([^\[\]]+)\]\s*(?:#.*)?$/);
  if (m) return { array: false, name: normalizeTomlKeyPath(m[1]) };
  return null;
}
function analyzeRemoteConfig(raw) {
  const text = raw ?? '';
  const lines = text.split('\n');
  let table = null; // null = root table
  let hit = null;
  let featuresHeader = -1;
  let featuresCount = 0;
  let hasInlineFeatures = false;
  for (let i = 0; i < lines.length; i++) {
    const line = stripLineEnding(lines[i]);
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const header = parseTomlTableHeader(line);
    if (header) {
      if (header.array) table = '[[' + header.name + ']]';
      else {
        if (header.name === CONFIG.REMOTE_TABLE) {
          featuresCount++;
          if (featuresHeader < 0) featuresHeader = i;
        }
        table = header.name;
      }
      continue;
    }
    if (table && table.startsWith('[[')) continue;
    const eq = findUnquotedEquals(line);
    if (eq < 0) continue;
    const key = normalizeTomlKeyPath(line.slice(0, eq));
    const val = line.slice(eq + 1).trim();
    let kind = null;
    if (table === CONFIG.REMOTE_TABLE && key === CONFIG.REMOTE_KEY) kind = 'features-table';
    else if (table === null && key === CONFIG.REMOTE_TABLE + '.' + CONFIG.REMOTE_KEY) kind = 'dotted-root';
    else if (table === null && key === CONFIG.REMOTE_TABLE && val.startsWith('{')) hasInlineFeatures = true;
    if (!kind) continue;
    const vm = val.match(/^(true|false)\b\s*(?:#.*)?$/);
    if (!vm) throw new Error(`配置项 ${key} 的值不是布尔 true/false，无法安全自动编辑`);
    if (hit) throw new Error('配置项 remote_connections 出现多次，无法安全自动编辑');
    hit = { line: i, kind, value: vm[1] === 'true' };
  }
  if (featuresCount > 1) throw new Error('[features] 表在配置文件中重复，无法安全自动编辑');
  return { hit, featuresHeader, hasInlineFeatures };
}

/** Read [features].remote_connections from config.toml text without modifying it. */
export function parseRemoteConnectionsConfig(raw) {
  const { hit, hasInlineFeatures } = analyzeRemoteConfig(raw);
  return hit
    ? { exists: true, value: hit.value, kind: hit.kind, hasInlineFeatures }
    : { exists: false, value: null, kind: null, hasInlineFeatures };
}

/**
 * Return config.toml text with [features].remote_connections set to `value`.
 * Pass null to delete the key (used when the original file did not have it).
 */
export function setRemoteConnectionsConfig(raw, value) {
  const text = raw ?? '';
  const analysis = analyzeRemoteConfig(text);
  const { hit } = analysis;
  const lines = text.split('\n');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const literal = value === true ? 'true' : 'false';
  if (hit) {
    if (value === null) {
      lines.splice(hit.line, 1);
      return lines.join('\n');
    }
    const original = lines[hit.line];
    const noCr = stripLineEnding(original);
    const cr = original.endsWith('\r') ? '\r' : '';
    const replaced = noCr.replace(
      /^(\s*(?:"[^"]*"|'[^']*'|[^=])+=\s*)(true|false)(\s*(?:#.*)?)$/,
      (match, before, oldValue, after) => before + literal + after,
    );
    if (replaced === noCr && !new RegExp(`=\\s*${literal}(\\s*(?:#.*)?)$`).test(noCr)) {
      throw new Error('无法更新 remote_connections 的值');
    }
    lines[hit.line] = replaced + cr;
    return lines.join('\n');
  }
  if (value === null) return text;
  if (analysis.hasInlineFeatures) throw new Error('配置使用了内联表 features = { ... }，请改为 [features] 表后再试');
  if (analysis.featuresHeader >= 0) {
    let j = analysis.featuresHeader + 1;
    while (j < lines.length && !parseTomlTableHeader(lines[j])) j++;
    let insertPos = j;
    while (insertPos > analysis.featuresHeader + 1 && stripLineEnding(lines[insertPos - 1]).trim() === '') insertPos--;
    lines.splice(insertPos, 0, `${CONFIG.REMOTE_KEY} = ${literal}${eol === '\r\n' ? '\r' : ''}`);
    return lines.join('\n');
  }
  let out = text;
  if (out.length && !out.endsWith('\n')) out += eol;
  if (out.length && !out.endsWith(eol + eol)) out += eol;
  out += `[${CONFIG.REMOTE_TABLE}]${eol}${CONFIG.REMOTE_KEY} = ${literal}${eol}`;
  return out;
}

// ---- Codex config.toml: [desktop] reasoning-effort controls ------------------
// Two hidden desktop settings control which reasoning efforts model controls
// offer:
//   [desktop]
//   enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]
//   show-ultra-in-model-picker-slider = true
// Stock defaults omit "max" from enabled-reasoning-efforts and keep Ultra off
// the model picker slider. The schema accepts "none" ... "persistent"; the
// local profile below mirrors the verified setup on this machine.
function sameStringArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}
function formatTomlStringArray(values) {
  return '[' + values.map(value => JSON.stringify(value)).join(', ') + ']';
}
function findTomlCommentIndex(text) {
  let quote = null;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === '"') {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') quote = null;
    } else if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return i;
  }
  return -1;
}
function stripTomlTrailingComment(text) {
  const index = findTomlCommentIndex(text);
  return index < 0 ? text : text.slice(0, index);
}

/** Parse a TOML array whose items are all basic or literal strings. */
export function parseTomlStringArray(rawValue) {
  const text = String(rawValue);
  let i = 0;
  const n = text.length;
  const skipIgnored = () => {
    while (i < n) {
      const ch = text[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i++; continue; }
      if (ch === '#') {
        while (i < n && text[i] !== '\n') i++;
        continue;
      }
      break;
    }
  };
  skipIgnored();
  if (text[i] !== '[') throw new Error('不是 TOML 字符串数组');
  i++;
  const result = [];
  for (;;) {
    skipIgnored();
    if (i >= n) throw new Error('TOML 字符串数组未闭合');
    if (text[i] === ']') { i++; break; }
    let value = '';
    if (text[i] === '"') {
      i++;
      let closed = false;
      while (i < n) {
        const ch = text[i++];
        if (ch === '"') { closed = true; break; }
        if (ch === '\\') {
          if (i >= n) break;
          const esc = text[i++];
          const simple = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
          if (Object.hasOwn(simple, esc)) value += simple[esc];
          else if (esc === 'u' || esc === 'U') {
            const len = esc === 'u' ? 4 : 8;
            const hex = text.slice(i, i + len);
            if (hex.length !== len || !/^[0-9a-fA-F]+$/.test(hex)) throw new Error('TOML 字符串转义无效');
            value += String.fromCodePoint(parseInt(hex, 16));
            i += len;
          } else throw new Error('TOML 字符串转义无效');
        } else value += ch;
      }
      if (!closed) throw new Error('TOML 字符串数组未闭合');
    } else if (text[i] === "'") {
      i++;
      const end = text.indexOf("'", i);
      if (end < 0) throw new Error('TOML 字符串数组未闭合');
      value = text.slice(i, end);
      i = end + 1;
    } else {
      throw new Error('TOML 数组只能包含字符串');
    }
    result.push(value);
    skipIgnored();
    if (text[i] === ',') { i++; continue; }
    if (text[i] === ']') { i++; break; }
    throw new Error('TOML 字符串数组格式无效');
  }
  skipIgnored();
  if (i !== n) throw new Error('TOML 字符串数组后存在多余内容');
  return result;
}
function tomlArrayClosed(text) {
  let depth = 0;
  let quote = null;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === '"') {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') quote = null;
    } else if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return true;
      if (depth < 0) throw new Error('TOML 数组括号不匹配');
    }
  }
  return false;
}
function collectDesktopArrayValue(lines, startLine, firstSegment, displayKey) {
  if (!firstSegment.trimStart().startsWith('[')) {
    throw new Error(`配置项 ${displayKey} 的值不是字符串数组，无法安全自动编辑`);
  }
  let combined = firstSegment;
  let endLine = startLine;
  while (!tomlArrayClosed(combined)) {
    if (endLine + 1 >= lines.length) throw new Error(`配置项 ${displayKey} 的数组未闭合，无法安全自动编辑`);
    endLine++;
    combined += '\n' + stripLineEnding(lines[endLine]);
  }
  let value;
  try { value = parseTomlStringArray(combined); }
  catch (error) {
    throw new Error(`配置项 ${displayKey} 的值不是可识别的 TOML 字符串数组（${error.message}），无法安全自动编辑`);
  }
  return { endLine, value };
}
function analyzeDesktopConfig(raw) {
  const text = raw ?? '';
  const lines = text.split('\n');
  let table = null;
  const hits = { enabledReasoningEfforts: null, showUltraInModelPickerSlider: null };
  let desktopHeader = -1;
  let desktopCount = 0;
  let hasInlineDesktop = false;
  for (let i = 0; i < lines.length; i++) {
    const line = stripLineEnding(lines[i]);
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const header = parseTomlTableHeader(line);
    if (header) {
      if (header.array) table = '[[' + header.name + ']]';
      else {
        if (header.name === CONFIG.DESKTOP_TABLE) {
          desktopCount++;
          if (desktopHeader < 0) desktopHeader = i;
        }
        table = header.name;
      }
      continue;
    }
    if (table && table.startsWith('[[')) continue;
    const eq = findUnquotedEquals(line);
    if (eq < 0) continue;
    const key = normalizeTomlKeyPath(line.slice(0, eq));
    const val = line.slice(eq + 1).trim();
    if (table === null && key === CONFIG.DESKTOP_TABLE && val.startsWith('{')) hasInlineDesktop = true;
    let name = null;
    let kind = null;
    if (table === CONFIG.DESKTOP_TABLE && key === CONFIG.ENABLED_EFFORTS_KEY) { name = 'enabledReasoningEfforts'; kind = 'desktop-table'; }
    else if (table === CONFIG.DESKTOP_TABLE && key === CONFIG.SHOW_ULTRA_KEY) { name = 'showUltraInModelPickerSlider'; kind = 'desktop-table'; }
    else if (table === null && key === CONFIG.DESKTOP_TABLE + '.' + CONFIG.ENABLED_EFFORTS_KEY) { name = 'enabledReasoningEfforts'; kind = 'dotted-root'; }
    else if (table === null && key === CONFIG.DESKTOP_TABLE + '.' + CONFIG.SHOW_ULTRA_KEY) { name = 'showUltraInModelPickerSlider'; kind = 'dotted-root'; }
    if (!name) continue;
    if (hits[name]) {
      const targetKey = name === 'enabledReasoningEfforts' ? CONFIG.ENABLED_EFFORTS_KEY : CONFIG.SHOW_ULTRA_KEY;
      throw new Error(`配置项 ${CONFIG.DESKTOP_TABLE}.${targetKey} 出现多次，无法安全自动编辑`);
    }
    if (name === 'enabledReasoningEfforts') {
      const collected = collectDesktopArrayValue(lines, i, line.slice(eq + 1), `${CONFIG.DESKTOP_TABLE}.${CONFIG.ENABLED_EFFORTS_KEY}`);
      hits.enabledReasoningEfforts = { startLine: i, endLine: collected.endLine, kind, value: collected.value };
      i = collected.endLine;
    } else {
      const code = stripTomlTrailingComment(line.slice(eq + 1)).trim();
      const vm = code.match(/^(true|false)$/);
      if (!vm) throw new Error(`配置项 ${key} 的值不是布尔 true/false，无法安全自动编辑`);
      hits.showUltraInModelPickerSlider = { startLine: i, endLine: i, kind, value: vm[1] === 'true' };
    }
  }
  if (desktopCount > 1) throw new Error('[desktop] 表在配置文件中重复，无法安全自动编辑');
  return { hits, desktopHeader, desktopCount, hasInlineDesktop };
}

/** Read [desktop] reasoning-effort keys from config.toml text without modifying it. */
export function parseReasoningEffortsConfig(raw) {
  const { hits, desktopHeader, hasInlineDesktop } = analyzeDesktopConfig(raw ?? '');
  const describe = hit => hit
    ? { exists: true, value: Array.isArray(hit.value) ? [...hit.value] : hit.value, kind: hit.kind }
    : { exists: false, value: null, kind: null };
  return {
    enabledReasoningEfforts: describe(hits.enabledReasoningEfforts),
    showUltraInModelPickerSlider: describe(hits.showUltraInModelPickerSlider),
    desktopHeader,
    hasInlineDesktop,
  };
}

function rewriteTomlValueLine(lines, hit, formattedValue) {
  const firstOriginal = lines[hit.startLine];
  const cr = firstOriginal.endsWith('\r') ? '\r' : '';
  const first = stripLineEnding(firstOriginal);
  const eq = findUnquotedEquals(first);
  if (eq < 0) throw new Error('无法定位配置项等号');
  const before = first.slice(0, eq + 1);
  const lead = (first.slice(eq + 1).match(/^[ \t]*/) || [''])[0];
  const last = stripLineEnding(lines[hit.endLine]);
  const commentIndex = findTomlCommentIndex(last);
  const comment = commentIndex >= 0 ? last.slice(commentIndex) : '';
  lines.splice(hit.startLine, hit.endLine - hit.startLine + 1, `${before}${lead}${formattedValue}${comment ? ' ' + comment : ''}${cr}`);
}
function setSingleDesktopKey(text, key, value) {
  const enabledKey = key === 'enabledReasoningEfforts';
  const tomlKey = enabledKey ? CONFIG.ENABLED_EFFORTS_KEY : CONFIG.SHOW_ULTRA_KEY;
  const displayKey = `${CONFIG.DESKTOP_TABLE}.${tomlKey}`;
  let normalized;
  if (enabledKey) {
    if (value === null) normalized = null;
    else if (Array.isArray(value) && value.every(item => typeof item === 'string' && REASONING.VALID_EFFORTS.includes(item))) normalized = [...value];
    else throw new Error(`无效的思考强度列表：${JSON.stringify(value)}`);
  } else {
    if (value === null || typeof value === 'boolean') normalized = value;
    else throw new Error('show-ultra-in-model-picker-slider 必须是布尔值');
  }
  const analysis = analyzeDesktopConfig(text);
  const hit = analysis.hits[key];
  const lines = text.split('\n');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const cr = eol === '\r\n' ? '\r' : '';
  const formatted = enabledKey ? (normalized === null ? '' : formatTomlStringArray(normalized)) : (normalized === null ? '' : normalized ? 'true' : 'false');
  if (hit) {
    const already = enabledKey ? sameStringArray(hit.value, normalized) : hit.value === normalized;
    if (already) return text;
    if (normalized === null) {
      lines.splice(hit.startLine, hit.endLine - hit.startLine + 1);
      return lines.join('\n');
    }
    rewriteTomlValueLine(lines, hit, formatted);
    return lines.join('\n');
  }
  if (normalized === null) return text;
  if (analysis.hasInlineDesktop) throw new Error('配置使用了内联表 desktop = { ... }，请改为 [desktop] 表后再试');
  if (analysis.desktopHeader >= 0) {
    let j = analysis.desktopHeader + 1;
    while (j < lines.length && !parseTomlTableHeader(lines[j])) j++;
    let insertPos = j;
    while (insertPos > analysis.desktopHeader + 1 && stripLineEnding(lines[insertPos - 1]).trim() === '') insertPos--;
    lines.splice(insertPos, 0, `${tomlKey} = ${formatted}${cr}`);
    return lines.join('\n');
  }
  let out = text;
  if (out.length && !out.endsWith('\n')) out += eol;
  if (out.length && !out.endsWith(eol + eol)) out += eol;
  out += `[${CONFIG.DESKTOP_TABLE}]${eol}${tomlKey} = ${formatted}${eol}`;
  return out;
}
function removeEmptyDesktopTable(text) {
  const analysis = analyzeDesktopConfig(text);
  if (analysis.desktopHeader < 0 || analysis.desktopCount !== 1) return text;
  const lines = text.split('\n');
  let end = analysis.desktopHeader + 1;
  while (end < lines.length && !parseTomlTableHeader(lines[end])) {
    const trimmed = stripLineEnding(lines[end]).trim();
    if (trimmed && !trimmed.startsWith('#')) return text;
    end++;
  }
  lines.splice(analysis.desktopHeader, end - analysis.desktopHeader);
  return lines.join('\n');
}

/**
 * Return config.toml text with the [desktop] reasoning-effort keys updated.
 * `desired` maps 'enabledReasoningEfforts' (string[] | null) and/or
 * 'showUltraInModelPickerSlider' (boolean | null) to their new values; null
 * deletes the key. Keys absent from `desired` are left untouched.
 */
export function setReasoningEffortsConfig(raw, desired, options = {}) {
  let text = raw ?? '';
  for (const key of ['enabledReasoningEfforts', 'showUltraInModelPickerSlider']) {
    if (!Object.prototype.hasOwnProperty.call(desired || {}, key)) continue;
    const value = desired[key];
    if (value === undefined) continue;
    text = setSingleDesktopKey(text, key, value);
  }
  if (options.removeEmptyDesktopTable) text = removeEmptyDesktopTable(text);
  return text;
}

function featureLabels(set) {
  const labels = {
    [FEATURES.ZH]: '汉化',
    [FEATURES.COMPUTER_USE]: 'Computer Use',
    [FEATURES.BROWSER_USE]: 'Edge 浏览器接管',
    [FEATURES.REASONING_EFFORTS]: '思考强度选项',
    [FEATURES.REMOTE_CONNECTIONS]: 'SSH 远程连接',
  };
  return [...set].map(x => labels[x] || x);
}
function describeState(evaluation, remoteConnections = { enabled: false, source: 'none' }, browserUse = { enabled: false, source: 'none' }, reasoningEfforts = { enabled: false, source: 'none' }) {
  if (!evaluation) {
    return {
      zh: { enabled: false, source: 'none' },
      computerUse: { enabled: false, source: 'none' },
      browserUse,
      reasoningEfforts,
      remoteConnections,
    };
  }
  const zhEnabled = isZhEffectivelyEnabled(evaluation);
  const cuEnabled = isCuEffectivelyEnabled(evaluation);
  return {
    zh: { enabled: zhEnabled, source: isZhOverride(evaluation) ? 'local-override' : zhEnabled ? 'original-cache' : 'none' },
    computerUse: { enabled: cuEnabled, source: isCuOverride(evaluation) ? 'local-override' : cuEnabled ? 'original-cache' : 'none' },
    browserUse,
    reasoningEfforts,
    remoteConnections,
  };
}

export async function run(argv, io = console) {
  let opts;
  try { opts = parseCli(argv); } catch (error) { io.error(error.message + '\n'); io.error(HELP); return 2; }
  if (opts.command === 'help' || ['--help', '-h'].includes(opts.command)) { io.log(HELP); return 0; }
  if (!['status', 'apply', 'remove', 'restore'].includes(opts.command)) { io.error(`未知命令：${opts.command}\n`); io.error(HELP); return 2; }
  const switchHint = '--zh、--computer-use、--browser-use、--reasoning-efforts 或 --remote-connections';
  if (opts.command === 'apply' && opts.features.size === 0) { io.error(`apply 至少指定 ${switchHint}。\n`); return 2; }
  if (opts.command === 'remove' && opts.features.size === 0) { io.error(`remove 至少指定 ${switchHint}。\n`); return 2; }
  if (opts.command === 'restore' && opts.features.size > 0) { io.error('restore 不接受功能开关；直接运行 restore 即可。\n'); return 2; }

  const configPath = path.resolve(opts.configPath || defaultConfigPath());
  const browserCacheRoot = defaultBrowserCacheRoot();
  let browserServicePath = null;
  let browserServiceRaw = null;
  let browserServiceExists = false;
  let browserServiceReadError = null;
  try {
    browserServicePath = findBrowserServicePath(opts.browserServicePath);
    if (browserServicePath && fs.existsSync(browserServicePath) && fs.statSync(browserServicePath).isFile()) {
      browserServiceRaw = fs.readFileSync(browserServicePath, 'utf8');
      browserServiceExists = true;
    }
  } catch (error) {
    browserServiceReadError = error.message;
  }
  const browserSwitchRequested = opts.features.has(FEATURES.BROWSER_USE);
  if (browserSwitchRequested && (opts.command === 'apply' || opts.command === 'remove') && !browserServiceExists) {
    io.error(`找不到或无法读取 Browser 插件缓存：${browserServicePath || browserCacheRoot}\n请先正常启动一次 Codex，等 Browser 插件完成缓存后再完全退出重试；也可用 --browser-service 指定 browser-service.mjs。${browserServiceReadError ? `\n原因：${browserServiceReadError}` : ''}`);
    return 2;
  }
  let ClassicLevel;
  try {
    const levelPath = findLevelModule(opts.levelModule);
    const require = createRequire(import.meta.url);
    ({ ClassicLevel } = require(levelPath));
  } catch (error) { io.error(error.message); return 2; }

  // Resolve the renderer cache directory: explicit --db, or auto-discover every
  // OpenAI.Codex* package (retail OpenAI.Codex, OpenAI.CodexBeta, future ones).
  let dbPath;
  let selection = null;
  if (opts.dbPath) {
    dbPath = path.resolve(opts.dbPath);
  } else {
    const discovered = discoverCodexDatabases();
    if (!discovered.length) {
      io.error('没有找到 Codex 桌面端数据目录（已检查 %LOCALAPPDATA%\\Packages\\OpenAI.Codex* 与 %APPDATA%\\Codex）。\n请先正常启动一次原版 Codex（Microsoft Store 的 OpenAI.Codex / OpenAI.CodexBeta 等），等主界面加载后完全退出，再运行本工具；也可用 --db 指定 Local Storage\\leveldb 目录。');
      return 2;
    }
    try { selection = await selectCodexDatabase({ candidates: discovered, packageHint: opts.packageHint, ClassicLevel }); }
    catch (error) { io.error(error.message); return 2; }
    dbPath = selection.chosen.dbPath;
  }
  if (!fs.existsSync(dbPath)) {
    io.error(`找不到 Codex 的渲染进程缓存目录：${dbPath}\n请先正常启动一次原版 Codex，让它生成 Local Storage 缓存，再完全退出后运行。`);
    return 2;
  }

  // Identify the installed package and probe whether its bundle still gates the
  // UI language on layer 72216192 / enable_i18n. This replaces a hard-coded
  // version allow-list: newer builds keep working while the gate is unchanged,
  // and a changed mechanism fails cleanly instead of silently writing nothing.
  const pkgMeta = selection?.chosen?.packageName ? selection.chosen : packageFromDbPath(dbPath);
  let installed = null;
  let bundleCheck = null;
  if (pkgMeta?.packageName) {
    installed = findInstalledPackage(pkgMeta.packageName, pkgMeta.packageFamilyName);
    if (installed?.installLocation) bundleCheck = probeI18nBundle(installed.installLocation);
  }
  if (opts.command === 'apply' && opts.features.has(FEATURES.ZH) && bundleCheck?.checked && !bundleCheck.compatible) {
    io.error(`当前 Codex 安装包的界面语言门控与预期不符（未在 ${bundleCheck.file} 中同时找到 enable_i18n 与 ${CACHE.I18N_LAYER}）。\n这通常意味着新版本改了多语言机制；本工具没有修改任何数据。请先查阅仓库最新说明，不要盲写缓存。`);
    return 2;
  }

  // Fresh offline profile: there is no statsig.cached.evaluations.<hash> entry
  // yet and the hash depends on the live Statsig user. Launch the original app
  // once with a temporary loopback debug port to let its own Statsig client
  // reveal the cache key, write the same local-zh cache + baseline backup, then
  // close the temporary instance. Only runs when Codex is fully quit and only
  // for auto-discovered Store packages (never for explicit --db / --no-bootstrap).
  if (opts.command === 'apply' && opts.features.has(FEATURES.ZH) && opts.autoBootstrap
      && selection && !selection.chosen.hasEvalCache && !selection.chosen.hasBackupCache) {
    if (!installed?.exePath || !installed?.packageFamilyName) {
      io.error('还没有可用的 Statsig 评估缓存键，且无法定位已安装的 Codex 包来自动取键。请先正常启动一次原版 Codex，等界面加载后完全退出，再运行本工具。');
      return 2;
    }
    try {
      await bootstrapZhCache({ io, installed, candidateDbPath: dbPath, ClassicLevel });
    } catch (error) {
      io.error(error.message);
      return 1;
    }
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const backupRoot = path.resolve(opts.backupDir || (opts.dbPath
    ? path.join(process.cwd(), '.backups', 'codex-local-features', stamp)
    : path.join(os.homedir(), '.codex', 'backups', `codex-local-features-${stamp}`)));

  // Take a file-level safety snapshot before opening a writable LevelDB (it may compact files on open).
  let rawSnapshot = null;
  if (opts.command !== 'status') {
    try { rawSnapshot = takeRawSnapshot(dbPath, backupRoot, configPath, browserServiceExists ? browserServicePath : null); } catch (error) { io.error(`无法创建备份快照：${error.message}`); return 1; }
  }

  let db;
  try {
    db = new ClassicLevel(dbPath, { keyEncoding: 'buffer', valueEncoding: 'buffer' });
    await db.open();
  } catch (error) {
    if (rawSnapshot) fs.rmSync(rawSnapshot.backupDir, { recursive: true, force: true });
    const cause = error?.cause?.code || error?.code || '';
    if (String(cause).includes('LOCKED') || String(error?.cause?.message || '').includes('LOCK')) {
      io.error('Codex 仍占用本地缓存。请从开始菜单/托盘完全退出 Codex（确认没有 ChatGPT 进程）后重试。');
    } else io.error(`无法打开缓存：${error?.message || error}${error?.cause?.message ? ` (${error.cause.message})` : ''}`);
    return 1;
  }

  let mutated = false;
  try {
    const entries = [];
    for await (const [k, v] of db.iterator()) entries.push([Buffer.from(k), Buffer.from(v)]);

    let current = null;
    try { current = selectEvaluation(entries, opts.cacheKey); } catch (error) { io.error(error.message); return 2; }
    if (!current && opts.cacheKey) { io.error(`找不到指定的评估缓存：${opts.cacheKey}`); return 2; }
    let cacheName;
    if (current) cacheName = current.name;
    else {
      // After a full restore the original profile may have no evaluation entry.
      // The internal baseline key remembers the Statsig cache name for re-enabling.
      const remembered = entries.filter(([k]) => {
        if (!k.subarray(0, CACHE.KEY_PREFIX.length).equals(CACHE.KEY_PREFIX)) return false;
        return k.subarray(CACHE.KEY_PREFIX.length).toString('latin1').startsWith(CACHE.BACKUP_PREFIX + CACHE.EVAL_PREFIX);
      }).map(([k]) => k.subarray(CACHE.KEY_PREFIX.length).toString('latin1').slice(CACHE.BACKUP_PREFIX.length));
      if (remembered.length === 1) cacheName = remembered[0];
      else if (remembered.length > 1) {
        io.error(`找到多个历史备份，请用 --cache-key 指定：\n  ${remembered.join('\n  ')}`);
        return 2;
      } else {
        const hint = readStableId(entries) ? '' : ' 当前缓存里也没有 statsig.stable_id；';
        const autoHint = opts.command === 'status'
          ? ' 全新离线环境可直接运行 apply --zh，由工具自动取键。'
          : opts.autoBootstrap && !opts.dbPath ? '' : '（自动取键仅在未指定 --db 且未加 --no-bootstrap 时启用）';
        io.error(`还没有可用的 Statsig 评估缓存。${hint}请先正常启动一次原版 Codex，等界面加载后完全退出，再运行本工具${autoHint}。`);
        return 2;
      }
    }
    const evalKey = bufferKey(cacheName);
    const backupName = CACHE.BACKUP_PREFIX + cacheName;
    const backupKey = bufferKey(backupName);
    const metaKey = bufferKey(CACHE.META_NAME);
    const backupEntry = entries.find(([k]) => k.equals(backupKey));
    const metaEntry = entries.find(([k]) => k.equals(metaKey));
    let savedBackup = null;
    if (backupEntry) {
      try { savedBackup = decodeLocalStorage(backupEntry[1]); } catch (error) { throw new Error(`本地备份键无法解析：${error.message}`); }
    }

    // The baseline is the original cache captured before this project's first edit.
    let baselineRaw = null;
    let baselineMetaRaw = null;
    let baselineFromBackup = false;
    if (savedBackup) {
      baselineRaw = typeof savedBackup.cache === 'string' ? savedBackup.cache : null;
      baselineMetaRaw = typeof savedBackup.meta === 'string' ? savedBackup.meta : null;
      baselineFromBackup = true;
    } else if (!current || isPureSynthetic(current.evaluation)) {
      baselineRaw = null;
      baselineMetaRaw = null;
    } else {
      baselineRaw = encodeLocalStorage(current.envelope).subarray(1).toString('utf8');
      baselineMetaRaw = metaEntry ? JSON.stringify(decodeLocalStorage(metaEntry[1])) : null;
    }
    let baselineEnvelope = null;
    let baselineEvaluation = null;
    if (baselineRaw !== null) {
      baselineEnvelope = JSON.parse(baselineRaw);
      baselineEvaluation = parseEvaluation(baselineEnvelope);
    }

    // Read the user's Codex config for the desktop-only settings (remote_connections,
    // reasoning-effort controls).
    let configRaw = null;
    let configExists = false;
    try {
      if (fs.existsSync(configPath)) {
        configRaw = fs.readFileSync(configPath, 'utf8');
        configExists = true;
      }
    } catch (error) { io.error(`无法读取 Codex 配置 ${configPath}：${error.message}`); return 1; }
    let currentRc;
    try { currentRc = parseRemoteConnectionsConfig(configRaw ?? ''); }
    catch (error) { io.error(`无法解析 Codex 配置 ${configPath}：${error.message}`); return 1; }
    let currentRe;
    try { currentRe = parseReasoningEffortsConfig(configRaw ?? ''); }
    catch (error) { io.error(`无法解析 Codex 配置 ${configPath}：${error.message}`); return 1; }

    const currentEvaluation = current?.evaluation || null;
    const managed = new Set();
    if (isZhOverride(currentEvaluation)) managed.add(FEATURES.ZH);
    if (isCuOverride(currentEvaluation)) managed.add(FEATURES.COMPUTER_USE);
    const managedEval = new Set(managed);
    const browserPatched = browserServiceExists && isBrowserUsePatched(browserServiceRaw);
    if (browserPatched) managed.add(FEATURES.BROWSER_USE);
    const savedRc = savedBackup?.config?.remoteConnections;
    const rcBaseline = savedRc && typeof savedRc === 'object' && typeof savedRc.existed === 'boolean'
      ? { existed: savedRc.existed, value: savedRc.existed ? savedRc.value === true : null }
      : null;
    const rcEnabled = currentRc.exists && currentRc.value === true;
    const rcOriginalTrue = !!(rcBaseline && rcBaseline.existed && rcBaseline.value === true);
    if (rcBaseline && rcEnabled && !rcOriginalTrue) managed.add(FEATURES.REMOTE_CONNECTIONS);
    const rcSource = !rcEnabled ? 'none' : rcBaseline && !rcOriginalTrue ? 'local-override' : 'config';

    // Saved baseline for [desktop] reasoning-effort keys (only keys this tool changed).
    const savedRe = savedBackup?.config?.reasoningEfforts;
    const reBaseline = { enabledReasoningEfforts: null, showUltraInModelPickerSlider: null, tableCreated: false };
    if (savedRe != null) {
      if (typeof savedRe !== 'object' || Array.isArray(savedRe)) throw new Error('本地备份中的 reasoningEfforts 基线无效');
      const savedEnabled = savedRe.enabledReasoningEfforts;
      if (savedEnabled != null) {
        if (typeof savedEnabled !== 'object' || typeof savedEnabled.existed !== 'boolean') throw new Error('本地备份中的 enabledReasoningEfforts 基线无效');
        if (savedEnabled.existed && (!Array.isArray(savedEnabled.value) || !savedEnabled.value.every(item => typeof item === 'string'))) throw new Error('本地备份中的 enabledReasoningEfforts 基线无效');
        reBaseline.enabledReasoningEfforts = { existed: savedEnabled.existed, value: savedEnabled.existed ? [...savedEnabled.value] : null };
      }
      const savedUltra = savedRe.showUltraInModelPickerSlider;
      if (savedUltra != null) {
        if (typeof savedUltra !== 'object' || typeof savedUltra.existed !== 'boolean') throw new Error('本地备份中的 showUltraInModelPickerSlider 基线无效');
        if (savedUltra.existed && typeof savedUltra.value !== 'boolean') throw new Error('本地备份中的 showUltraInModelPickerSlider 基线无效');
        reBaseline.showUltraInModelPickerSlider = { existed: savedUltra.existed, value: savedUltra.existed ? savedUltra.value : null };
      }
      if (savedRe.tableCreated === true) reBaseline.tableCreated = true;
    }
    const enabledEffortTarget = [...REASONING.ENABLED_EFFORTS];
    const enabledEffortCurrent = currentRe.enabledReasoningEfforts.exists ? [...currentRe.enabledReasoningEfforts.value] : null;
    const showUltraCurrent = currentRe.showUltraInModelPickerSlider.exists ? currentRe.showUltraInModelPickerSlider.value : null;
    const enabledEffortIsTarget = sameStringArray(enabledEffortCurrent, enabledEffortTarget);
    const showUltraIsTarget = showUltraCurrent === REASONING.SHOW_ULTRA;
    const reasoningEffortsActive = enabledEffortIsTarget && showUltraIsTarget;
    const reasoningOverridden = !!(
      (reBaseline.enabledReasoningEfforts && enabledEffortIsTarget)
      || (reBaseline.showUltraInModelPickerSlider && showUltraIsTarget)
    );
    if (reasoningOverridden) managed.add(FEATURES.REASONING_EFFORTS);
    const reasoningSource = reasoningOverridden ? 'local-override' : reasoningEffortsActive ? 'config' : 'none';
    const reasoningState = {
      enabled: reasoningEffortsActive,
      source: reasoningSource,
      configPath,
      enabledReasoningEfforts: { present: currentRe.enabledReasoningEfforts.exists, value: enabledEffortCurrent },
      showUltraInModelPickerSlider: { present: currentRe.showUltraInModelPickerSlider.exists, value: showUltraCurrent },
    };

    const state = describeState(currentEvaluation, {
      enabled: rcEnabled,
      source: rcSource,
      configPath,
      present: currentRc.exists,
      value: currentRc.exists ? currentRc.value : null,
    }, {
      enabled: browserPatched,
      source: browserPatched ? 'local-override' : 'none',
    }, reasoningState);

    if (opts.command === 'status') {
      io.log(JSON.stringify({
        ok: true,
        appCache: dbPath,
        package: installed
          ? {
              name: installed.packageName,
              version: installed.version,
              familyName: installed.packageFamilyName,
              installLocation: installed.installLocation,
            }
          : (pkgMeta?.packageName ? { name: pkgMeta.packageName, version: pkgMeta.version, familyName: pkgMeta.packageFamilyName, installLocation: null } : null),
        bundleCheck,
        candidates: selection
          ? selection.candidates.map(c => ({
              packageName: c.packageName,
              version: c.version,
              dbPath: c.dbPath,
              hasEvalCache: c.hasEvalCache,
              hasBackupCache: c.hasBackupCache,
              probeError: c.probe?.error || undefined,
              chosen: c === selection.chosen,
            }))
          : undefined,
        cacheKey: cacheName,
        originalBackup: baselineFromBackup ? 'present' : 'not-created',
        originalState: baselineRaw === null ? 'empty' : 'cached-evaluation',
        locallyManaged: featureLabels(managed),
        effective: state,
        codexConfig: {
          path: configPath,
          exists: configExists,
          remoteConnections: { present: currentRc.exists, value: currentRc.exists ? currentRc.value : null },
          reasoningEfforts: {
            enabledReasoningEfforts: { present: currentRe.enabledReasoningEfforts.exists, value: enabledEffortCurrent },
            showUltraInModelPickerSlider: { present: currentRe.showUltraInModelPickerSlider.exists, value: showUltraCurrent },
          },
        },
        browserService: {
          path: browserServicePath,
          exists: browserServiceExists,
          patched: browserPatched,
        },
        userEnvironment: {
          name: CACHE.ENV_NAME,
          value: opts.manageEnv ? readUserEnv() : '(not read)',
        },
      }, null, 2));
      return 0;
    }

    let desired = new Set(managed);
    if (opts.command === 'apply') {
      for (const f of opts.features) desired.add(f);
    } else if (opts.command === 'remove') {
      for (const f of opts.features) desired.delete(f);
    } else if (opts.command === 'restore') {
      desired = new Set();
    }

    // Browser plugin cache patch target. Compute the new text before any
    // mutation so an unsupported Browser plugin version fails cleanly without
    // leaving the other stores half-updated.
    const wantBrowserUse = desired.has(FEATURES.BROWSER_USE);
    let browserNewRaw = null;
    if (browserServiceExists && browserPatched !== wantBrowserUse) {
      let patched;
      try {
        patched = wantBrowserUse ? patchBrowserUseService(browserServiceRaw) : unpatchBrowserUseService(browserServiceRaw);
      } catch (error) {
        io.error(`无法${wantBrowserUse ? '启用' : '关闭'} Browser 插件离线兜底：${error.message}`);
        return 1;
      }
      if (patched.changed) browserNewRaw = patched.source;
    }
    const browserNeedsWrite = browserNewRaw !== null;

    // The Statsig cache only carries zh and computer-use. remote-connections and
    // reasoning-efforts live in config.toml and browser-use lives in the cached
    // Browser plugin script; all of them are handled separately below.
    const evalFeatures = new Set([...desired].filter(f => f !== FEATURES.REMOTE_CONNECTIONS && f !== FEATURES.REASONING_EFFORTS && f !== FEATURES.BROWSER_USE));
    const desiredMaterialized = [...evalFeatures].every(f => f === FEATURES.ZH
      ? isZhOverride(currentEvaluation) && isZhEffectivelyEnabled(currentEvaluation)
      : isCuOverride(currentEvaluation) && isCuEffectivelyEnabled(currentEvaluation));
    const evalNeedsChange = !(evalFeatures.size === managedEval.size && [...evalFeatures].every(f => managedEval.has(f)) && desiredMaterialized);

    // Target config action for remote_connections. The original value is
    // remembered the first time this tool has to change it; if the user's
    // original config already had `true`, we treat it as untouched original
    // configuration (apply is a no-op and remove will not disable it).
    let rcTarget = null;
    let rcRecordBaseline = null;
    if (desired.has(FEATURES.REMOTE_CONNECTIONS)) {
      if (rcBaseline) {
        if (!rcEnabled) rcTarget = { action: 'set', value: true };
      } else if (!rcEnabled) {
        rcRecordBaseline = { existed: currentRc.exists, value: currentRc.exists ? currentRc.value : null };
        rcTarget = { action: 'set', value: true };
      }
    } else if (rcBaseline) {
      const already = rcBaseline.existed
        ? (currentRc.exists && currentRc.value === (rcBaseline.value === true))
        : !currentRc.exists;
      if (!already) rcTarget = rcBaseline.existed ? { action: 'set', value: rcBaseline.value === true } : { action: 'delete' };
    }
    const rcNeedsWrite = rcTarget !== null;

    // Target config actions for [desktop] reasoning-effort controls. Keys are
    // only baselined when this tool actually has to change them; an original
    // value that already matches the target is left untouched by remove/restore.
    const reChanges = {};
    let reRecordBaseline = null;
    const reKeySpecs = [
      {
        key: 'enabledReasoningEfforts',
        current: enabledEffortCurrent,
        target: enabledEffortTarget,
        same: (a, b) => (a === null || b === null ? a === b : sameStringArray(a, b)),
      },
      {
        key: 'showUltraInModelPickerSlider',
        current: showUltraCurrent,
        target: REASONING.SHOW_ULTRA,
        same: (a, b) => a === b,
      },
    ];
    if (desired.has(FEATURES.REASONING_EFFORTS)) {
      for (const spec of reKeySpecs) {
        const base = reBaseline[spec.key];
        if (base) {
          if (!spec.same(spec.current, spec.target)) reChanges[spec.key] = spec.target;
        } else if (!spec.same(spec.current, spec.target)) {
          reRecordBaseline ||= {};
          reRecordBaseline[spec.key] = {
            existed: spec.current !== null,
            value: spec.current === null ? null : Array.isArray(spec.current) ? [...spec.current] : spec.current,
          };
          reChanges[spec.key] = spec.target;
        }
      }
      if (reRecordBaseline && currentRe.desktopHeader < 0) reRecordBaseline.tableCreated = true;
    } else {
      for (const spec of reKeySpecs) {
        const base = reBaseline[spec.key];
        if (!base) continue;
        const already = base.existed ? spec.same(spec.current, base.value) : spec.current === null;
        if (!already) reChanges[spec.key] = base.existed ? base.value : null;
      }
    }
    const reNeedsWrite = Object.keys(reChanges).length > 0;
    const reRemoveEmptyDesktopTable = !desired.has(FEATURES.REASONING_EFFORTS) && reBaseline.tableCreated === true;

    const envName = CACHE.ENV_NAME;
    const baselineEnv = savedBackup
      ? (savedBackup.env && Object.hasOwn(savedBackup.env, envName) ? savedBackup.env[envName] : null)
      : (opts.manageEnv ? readUserEnv() : null);
    let currentEnv = null;
    if (opts.manageEnv) currentEnv = readUserEnv();
    // The environment flag is ours to manage only while Computer Use is
    // requested/active, or for an explicit full restore. Other operations
    // must not clobber a flag the user changed independently.
    const envRelevant = opts.command === 'restore'
      || opts.features.has(FEATURES.COMPUTER_USE)
      || desired.has(FEATURES.COMPUTER_USE)
      || managed.has(FEATURES.COMPUTER_USE);
    const wantComputerUse = desired.has(FEATURES.COMPUTER_USE);
    const desiredEnv = wantComputerUse ? '1' : baselineEnv;
    const envNeedsChange = opts.manageEnv && envRelevant && desiredEnv !== currentEnv;
    const backupNeedsEnv = opts.manageEnv && desired.has(FEATURES.COMPUTER_USE) && savedBackup && !(savedBackup.env && Object.hasOwn(savedBackup.env, envName));
    const backupNeedsRc = rcRecordBaseline !== null;
    const backupNeedsRe = reRecordBaseline !== null;

    if (!evalNeedsChange && !rcNeedsWrite && !reNeedsWrite && !envNeedsChange && !backupNeedsEnv && !backupNeedsRc && !backupNeedsRe && !browserNeedsWrite) {
      if (rawSnapshot) fs.rmSync(rawSnapshot.backupDir, { recursive: true, force: true });
      io.log(opts.command === 'restore' ? '已是原始状态，无需修改。' : `已就绪：${featureLabels(desired).join('、') || '（无）'}，无需修改。`);
      return 0;
    }

    const now = Date.now();
    if (desired.size === 0) {
      // Restore the user's original cache byte-for-byte at the JSON-value level.
      mutated = true;
      if (evalNeedsChange) {
        if (baselineRaw === null) await db.del(evalKey);
        else await db.put(evalKey, encodeLocalStorage(baselineRaw));
        if (baselineMetaRaw === null) await db.del(metaKey);
        else await db.put(metaKey, encodeLocalStorage(baselineMetaRaw));
      }
      if (rcNeedsWrite || reNeedsWrite) {
        let newRaw = configRaw ?? '';
        try {
          if (rcNeedsWrite) newRaw = setRemoteConnectionsConfig(newRaw, rcTarget.action === 'set' ? rcTarget.value : null);
          if (reNeedsWrite) newRaw = setReasoningEffortsConfig(newRaw, reChanges, { removeEmptyDesktopTable: reRemoveEmptyDesktopTable });
        } catch (error) { throw new Error(`无法更新 Codex 配置：${error.message}`); }
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, newRaw, 'utf8');
        configRaw = newRaw;
        configExists = true;
      }
      if (browserNeedsWrite) fs.writeFileSync(browserServicePath, browserNewRaw, 'utf8');
      if (opts.manageEnv && envRelevant && currentEnv !== baselineEnv) writeUserEnv(envName, baselineEnv);
      io.log('已恢复首次修改前的原始缓存，并移除本工具添加的本地增强。');
      io.log(`原始状态：${baselineRaw === null ? '缓存条目不存在（应用默认）' : '保留的原始 Statsig 评估缓存'}`);
      const finalRc = configRaw === null ? false : parseRemoteConnectionsConfig(configRaw).value === true;
      const finalRe = parseReasoningEffortsConfig(configRaw ?? '');
      const finalReEnabled = finalRe.enabledReasoningEfforts.exists ? finalRe.enabledReasoningEfforts.value : null;
      const finalShowUltra = finalRe.showUltraInModelPickerSlider.exists ? finalRe.showUltraInModelPickerSlider.value : null;
      if (reBaseline.enabledReasoningEfforts) {
        const ok = reBaseline.enabledReasoningEfforts.existed
          ? sameStringArray(finalReEnabled, reBaseline.enabledReasoningEfforts.value)
          : finalReEnabled === null;
        if (!ok) throw new Error('写入校验失败：enabled-reasoning-efforts 未恢复到原始状态');
      }
      if (reBaseline.showUltraInModelPickerSlider) {
        const ok = reBaseline.showUltraInModelPickerSlider.existed
          ? finalShowUltra === reBaseline.showUltraInModelPickerSlider.value
          : finalShowUltra === null;
        if (!ok) throw new Error('写入校验失败：show-ultra-in-model-picker-slider 未恢复到原始状态');
      }
      const finalReActive = sameStringArray(finalReEnabled, enabledEffortTarget) && finalShowUltra === REASONING.SHOW_ULTRA;
      const finalBrowser = browserServiceExists && browserNeedsWrite
        ? isBrowserUsePatched(fs.readFileSync(browserServicePath, 'utf8'))
        : browserPatched;
      if (browserServiceExists && finalBrowser) throw new Error('写入校验失败：Browser 插件离线兜底未还原');
      io.log(`生效功能：汉化=${isZhEffectivelyEnabled(baselineEvaluation)}；Computer Use=${isCuEffectivelyEnabled(baselineEvaluation)}；SSH 远程连接=${finalRc}；Edge 浏览器接管=${finalBrowser}；思考强度选项=${finalReActive}`);
      if (rawSnapshot) io.log(`本次修改前的文件级快照：${rawSnapshot.backupDir}`);
      return 0;
    }

    let verified = currentEvaluation;
    if (evalNeedsChange) {
      mutated = true;
      const evaluation = buildEvaluation(baselineEvaluation, evalFeatures, now);
      const envelope = baselineEnvelope
        ? { ...baselineEnvelope, data: JSON.stringify(evaluation), receivedAt: now }
        : { source: 'Network', data: JSON.stringify(evaluation), receivedAt: now, stableID: readStableId(entries) };
      await db.put(evalKey, encodeLocalStorage(envelope));

      const meta = metaEntry ? decodeLocalStorage(metaEntry[1]) : {};
      meta[cacheName] = now;
      await db.put(metaKey, encodeLocalStorage(meta));
      // Re-read from LevelDB and verify the materialized state.
      verified = parseEvaluation(parseEnvelope(await db.get(evalKey)));
    }

    if (rcNeedsWrite || reNeedsWrite) {
      let newRaw = configRaw ?? '';
      try {
        if (rcNeedsWrite) newRaw = setRemoteConnectionsConfig(newRaw, rcTarget.action === 'set' ? rcTarget.value : null);
        if (reNeedsWrite) newRaw = setReasoningEffortsConfig(newRaw, reChanges, { removeEmptyDesktopTable: reRemoveEmptyDesktopTable });
      } catch (error) { throw new Error(`无法更新 Codex 配置：${error.message}`); }
      mutated = true;
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, newRaw, 'utf8');
      configRaw = newRaw;
      configExists = true;
    }

    if (!savedBackup) {
      mutated = true;
      const configBaseline = {};
      if (rcRecordBaseline) configBaseline.remoteConnections = rcRecordBaseline;
      if (reRecordBaseline) configBaseline.reasoningEfforts = reRecordBaseline;
      const backup = {
        cache: baselineRaw,
        meta: baselineMetaRaw,
        savedAt: now,
        ...(opts.manageEnv ? { env: { [envName]: currentEnv } } : {}),
        ...(Object.keys(configBaseline).length ? { config: configBaseline } : {}),
      };
      await db.put(backupKey, encodeLocalStorage(backup));
    } else if (backupNeedsEnv || backupNeedsRc || backupNeedsRe) {
      mutated = true;
      if (backupNeedsEnv) savedBackup.env = { ...(savedBackup.env || {}), [envName]: baselineEnv };
      if (backupNeedsRc || backupNeedsRe) {
        savedBackup.config = { ...(savedBackup.config || {}) };
        if (backupNeedsRc) savedBackup.config.remoteConnections = rcRecordBaseline;
        if (backupNeedsRe) savedBackup.config.reasoningEfforts = { ...(savedBackup.config.reasoningEfforts || {}), ...reRecordBaseline };
      }
      await db.put(backupKey, encodeLocalStorage(savedBackup));
    }
    if (browserNeedsWrite) {
      mutated = true;
      fs.writeFileSync(browserServicePath, browserNewRaw, 'utf8');
    }
    if (opts.manageEnv && envNeedsChange) {
      mutated = true;
      writeUserEnv(envName, desiredEnv);
    }

    for (const f of evalFeatures) {
      if (f === FEATURES.ZH && !isZhEffectivelyEnabled(verified)) throw new Error('写入校验失败：汉化语言层未生效');
      if (f === FEATURES.COMPUTER_USE && !isCuEffectivelyEnabled(verified)) throw new Error('写入校验失败：Computer Use 门控未生效');
    }
    for (const f of [FEATURES.ZH, FEATURES.COMPUTER_USE]) {
      if (!evalFeatures.has(f) && (f === FEATURES.ZH ? isZhOverride(verified) : isCuOverride(verified))) throw new Error(`写入校验失败：${f} 本地覆盖未清除`);
    }
    const finalRcState = parseRemoteConnectionsConfig(configRaw ?? '');
    if (desired.has(FEATURES.REMOTE_CONNECTIONS)) {
      if (!(finalRcState.exists && finalRcState.value === true)) throw new Error('写入校验失败：remote_connections 未生效');
    } else if (rcBaseline) {
      const ok = rcBaseline.existed
        ? (finalRcState.exists && finalRcState.value === (rcBaseline.value === true))
        : !finalRcState.exists;
      if (!ok) throw new Error('写入校验失败：remote_connections 未恢复到原始状态');
    }
    const finalReState = parseReasoningEffortsConfig(configRaw ?? '');
    const finalReEnabled = finalReState.enabledReasoningEfforts.exists ? finalReState.enabledReasoningEfforts.value : null;
    const finalShowUltra = finalReState.showUltraInModelPickerSlider.exists ? finalReState.showUltraInModelPickerSlider.value : null;
    if (desired.has(FEATURES.REASONING_EFFORTS)) {
      if (!(sameStringArray(finalReEnabled, enabledEffortTarget) && finalShowUltra === REASONING.SHOW_ULTRA)) {
        throw new Error('写入校验失败：思考强度选项未生效');
      }
    } else {
      if (reBaseline.enabledReasoningEfforts) {
        const ok = reBaseline.enabledReasoningEfforts.existed
          ? sameStringArray(finalReEnabled, reBaseline.enabledReasoningEfforts.value)
          : finalReEnabled === null;
        if (!ok) throw new Error('写入校验失败：enabled-reasoning-efforts 未恢复到原始状态');
      }
      if (reBaseline.showUltraInModelPickerSlider) {
        const ok = reBaseline.showUltraInModelPickerSlider.existed
          ? finalShowUltra === reBaseline.showUltraInModelPickerSlider.value
          : finalShowUltra === null;
        if (!ok) throw new Error('写入校验失败：show-ultra-in-model-picker-slider 未恢复到原始状态');
      }
    }
    const finalReActive = sameStringArray(finalReEnabled, enabledEffortTarget) && finalShowUltra === REASONING.SHOW_ULTRA;
    let finalBrowserPatched = browserPatched;
    if (browserServiceExists) {
      try { finalBrowserPatched = isBrowserUsePatched(fs.readFileSync(browserServicePath, 'utf8')); }
      catch (error) { throw new Error(`写入校验失败：无法读取 Browser 插件缓存：${error.message}`); }
      if (wantBrowserUse && !finalBrowserPatched) throw new Error('写入校验失败：Browser 插件离线兜底未生效');
      if (!wantBrowserUse && managed.has(FEATURES.BROWSER_USE) && finalBrowserPatched) throw new Error('写入校验失败：Browser 插件离线兜底未还原');
    }

    io.log(`${opts.command === 'apply' ? '已启用' : '已更新'}：${featureLabels(desired).join('、')}`);
    io.log(`汉化=${isZhEffectivelyEnabled(verified)}；Computer Use=${isCuEffectivelyEnabled(verified)}；SSH 远程连接=${finalRcState.value === true}；Edge 浏览器接管=${finalBrowserPatched}；思考强度选项=${finalReActive}`);
    if (opts.manageEnv) io.log(`用户环境变量 ${envName}=${desiredEnv ?? '（未设置）'}`);
    io.log(`本次修改前的文件级快照：${rawSnapshot.backupDir}`);
    if (!desired.has(FEATURES.ZH)) io.log('提示：未启用汉化，界面语言将取决于原版设置/原始缓存。');
    io.log('下一步：从原来的开始菜单入口正常打开 Codex；Computer Use、SSH 远程连接、思考强度选项与 Edge 浏览器接管请新建或重新打开会话再测试。');
    return 0;
  } catch (error) {
    io.error(`操作失败：${error?.message || error}`);
    if (rawSnapshot) io.error(`修改前的文件级快照仍在：${rawSnapshot.backupDir}`);
    return 1;
  } finally {
    try { await db.close(); } catch {}
    if (!mutated && rawSnapshot && fs.existsSync(rawSnapshot.backupDir)) fs.rmSync(rawSnapshot.backupDir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (isMain) {
  const code = await run(process.argv.slice(2));
  process.exitCode = code;
}
