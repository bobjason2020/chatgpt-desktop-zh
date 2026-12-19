#!/usr/bin/env node
// Optional local enhancements for the original Microsoft Store Codex/ChatGPT
// desktop app on Windows. Everything is stored in the app's own user-writable
// renderer localStorage cache; installed binaries are never modified.
//
// Features:
//   --zh             bundled Simplified Chinese UI (offline Statsig layer)
//   --computer-use   native Windows Computer Use gates + user environment flag
//
// IMPORTANT: completely quit Codex before changing features. Chromium's
// LocalStorage LevelDB is single-writer.
//
// Tested with OpenAI.Codex 26.1215.4371.0 x64. See README.md.

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export const FEATURES = Object.freeze({
  ZH: 'zh',
  COMPUTER_USE: 'computer-use',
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

export function defaultDatabasePath(home = os.homedir(), localAppData = process.env.LOCALAPPDATA) {
  return path.join(
    localAppData,
    'Packages', 'OpenAI.Codex_2p2nqsd0c76g0',
    'LocalCache', 'Roaming', 'Codex', 'web', 'Codex', 'Default', 'Local Storage', 'leveldb',
  );
}

const HELP = `Codex 桌面端可选本地增强（Windows）

用法：
  node tools/codex-local-features.mjs status
  node tools/codex-local-features.mjs apply  --zh
  node tools/codex-local-features.mjs apply  --computer-use
  node tools/codex-local-features.mjs apply  --zh --computer-use
  node tools/codex-local-features.mjs remove --zh
  node tools/codex-local-features.mjs remove --computer-use
  node tools/codex-local-features.mjs restore

说明：
  apply   启用指定功能；不关闭其他已启用的本地功能。可同时给两个开关。
  remove  只关闭指定功能；另一项保持原状。
  restore 关闭两项本地增强，并恢复首次修改前的原始评估缓存和用户环境变量。
  status  查看本地覆盖、原始备份及有效状态（也需要先退出 Codex）。

运行前必须从托盘/任务栏完全退出 Codex。脚本只改当前用户的 Codex 应用缓存，
不修改 WindowsApps 中的任何文件，也不需要管理员权限。

高级选项：
  --db <leveldb目录>       指定渲染进程 Local Storage 的 LevelDB 目录
  --level-module <目录>    指定 classic-level 模块的位置
  --backup-dir <目录>      指定本次文件级快照的位置
  --cache-key <名称>       有多个 Statsig 评估缓存时明确选择
  --no-env                 不改 Windows 用户环境变量（诊断/测试用）
`;

export function parseCli(argv) {
  const [command = 'help', ...rest] = argv;
  const opts = { command, features: new Set(), manageEnv: true };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--zh') opts.features.add(FEATURES.ZH);
    else if (arg === '--computer-use') opts.features.add(FEATURES.COMPUTER_USE);
    else if (arg === '--no-env') opts.manageEnv = false;
    else if (['--db', '--level-module', '--backup-dir', '--cache-key'].includes(arg)) {
      const value = rest[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 需要一个值`);
      const key = { '--db': 'dbPath', '--level-module': 'levelModule', '--backup-dir': 'backupDir', '--cache-key': 'cacheKey' }[arg];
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

function takeRawSnapshot(dbPath, backupRoot) {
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
  return { backupDir, copied };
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

function featureLabels(set) {
  return [...set].map(x => x === FEATURES.ZH ? '汉化' : 'Computer Use');
}
function describeState(evaluation) {
  if (!evaluation) return { zh: { enabled: false, source: 'none' }, computerUse: { enabled: false, source: 'none' } };
  const zhEnabled = isZhEffectivelyEnabled(evaluation);
  const cuEnabled = isCuEffectivelyEnabled(evaluation);
  return {
    zh: { enabled: zhEnabled, source: isZhOverride(evaluation) ? 'local-override' : zhEnabled ? 'original-cache' : 'none' },
    computerUse: { enabled: cuEnabled, source: isCuOverride(evaluation) ? 'local-override' : cuEnabled ? 'original-cache' : 'none' },
  };
}

export async function run(argv, io = console) {
  let opts;
  try { opts = parseCli(argv); } catch (error) { io.error(error.message + '\n'); io.error(HELP); return 2; }
  if (opts.command === 'help' || ['--help', '-h'].includes(opts.command)) { io.log(HELP); return 0; }
  if (!['status', 'apply', 'remove', 'restore'].includes(opts.command)) { io.error(`未知命令：${opts.command}\n`); io.error(HELP); return 2; }
  if (opts.command === 'apply' && opts.features.size === 0) { io.error('apply 至少指定 --zh 或 --computer-use。\n'); return 2; }
  if (opts.command === 'remove' && opts.features.size === 0) { io.error('remove 至少指定 --zh 或 --computer-use。\n'); return 2; }
  if (opts.command === 'restore' && opts.features.size > 0) { io.error('restore 不接受功能开关；直接运行 restore 即可。\n'); return 2; }

  const dbPath = path.resolve(opts.dbPath || defaultDatabasePath());
  if (!fs.existsSync(dbPath)) {
    io.error(`找不到 Codex 的渲染进程缓存目录：${dbPath}\n请先正常启动一次原版 Codex，让它生成 Local Storage 缓存，再完全退出后运行。`);
    return 2;
  }
  let ClassicLevel;
  try {
    const levelPath = findLevelModule(opts.levelModule);
    const require = createRequire(import.meta.url);
    ({ ClassicLevel } = require(levelPath));
  } catch (error) { io.error(error.message); return 2; }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const backupRoot = path.resolve(opts.backupDir || (opts.dbPath
    ? path.join(process.cwd(), '.backups', 'codex-local-features', stamp)
    : path.join(os.homedir(), '.codex', 'backups', `codex-local-features-${stamp}`)));

  // Take a file-level safety snapshot before opening a writable LevelDB (it may compact files on open).
  let rawSnapshot = null;
  if (opts.command !== 'status') {
    try { rawSnapshot = takeRawSnapshot(dbPath, backupRoot); } catch (error) { io.error(`无法创建备份快照：${error.message}`); return 1; }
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
        io.error(`还没有可用的 Statsig 评估缓存。${hint}请先正常启动一次原版 Codex，等界面加载后完全退出，再运行本工具。`);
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
    const currentEvaluation = current?.evaluation || null;
    const managed = new Set();
    if (isZhOverride(currentEvaluation)) managed.add(FEATURES.ZH);
    if (isCuOverride(currentEvaluation)) managed.add(FEATURES.COMPUTER_USE);
    const state = describeState(currentEvaluation);

    if (opts.command === 'status') {
      io.log(JSON.stringify({
        ok: true,
        appCache: dbPath,
        cacheKey: cacheName,
        originalBackup: baselineFromBackup ? 'present' : 'not-created',
        originalState: baselineRaw === null ? 'empty' : 'cached-evaluation',
        locallyManaged: featureLabels(managed),
        effective: state,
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

    const desiredMaterialized = [...desired].every(f => f === FEATURES.ZH
      ? isZhOverride(currentEvaluation) && isZhEffectivelyEnabled(currentEvaluation)
      : isCuOverride(currentEvaluation) && isCuEffectivelyEnabled(currentEvaluation));
    const unchangedCache = desired.size === managed.size && [...desired].every(f => managed.has(f)) && desiredMaterialized;
    const unchangedEnvDesired = desired.has(FEATURES.COMPUTER_USE);
    const envName = CACHE.ENV_NAME;
    const baselineEnv = savedBackup
      ? (savedBackup.env && Object.hasOwn(savedBackup.env, envName) ? savedBackup.env[envName] : null)
      : (opts.manageEnv ? readUserEnv() : null);
    let currentEnv = null;
    if (opts.manageEnv && opts.command !== 'status') currentEnv = readUserEnv();
    // The environment flag is ours to manage only while Computer Use is
    // requested/active, or for an explicit full restore. A Chinese-only
    // operation must not clobber a flag the user changed independently.
    const envRelevant = opts.command === 'restore'
      || opts.features.has(FEATURES.COMPUTER_USE)
      || desired.has(FEATURES.COMPUTER_USE)
      || managed.has(FEATURES.COMPUTER_USE);
    const wantComputerUse = desired.has(FEATURES.COMPUTER_USE);
    const desiredEnv = wantComputerUse ? '1' : baselineEnv;
    const envNeedsChange = opts.manageEnv && envRelevant && desiredEnv !== currentEnv;
    const backupNeedsEnv = opts.manageEnv && desired.has(FEATURES.COMPUTER_USE) && savedBackup && !(savedBackup.env && Object.hasOwn(savedBackup.env, envName));

    if (unchangedCache && !envNeedsChange && !backupNeedsEnv) {
      if (rawSnapshot) fs.rmSync(rawSnapshot.backupDir, { recursive: true, force: true });
      io.log(opts.command === 'restore' ? '已是原始状态，无需修改。' : `已就绪：${featureLabels(desired).join('、') || '（无）'}，无需修改。`);
      return 0;
    }

    const now = Date.now();
    if (desired.size === 0) {
      // Restore the user's original cache byte-for-byte at the JSON-value level.
      mutated = true;
      if (baselineRaw === null) await db.del(evalKey);
      else await db.put(evalKey, encodeLocalStorage(baselineRaw));
      if (baselineMetaRaw === null) await db.del(metaKey);
      else await db.put(metaKey, encodeLocalStorage(baselineMetaRaw));
      if (opts.manageEnv && envRelevant && currentEnv !== baselineEnv) {
        writeUserEnv(envName, baselineEnv);
        mutated = true;
      }
      io.log('已恢复首次修改前的原始缓存，并移除本工具添加的本地增强。');
      io.log(`原始状态：${baselineRaw === null ? '缓存条目不存在（应用默认）' : '保留的原始 Statsig 评估缓存'}`);
      io.log(`生效功能：汉化=${isZhEffectivelyEnabled(baselineEvaluation)}；Computer Use=${isCuEffectivelyEnabled(baselineEvaluation)}`);
      if (rawSnapshot) io.log(`本次修改前的文件级快照：${rawSnapshot.backupDir}`);
      return 0;
    }

    const evaluation = buildEvaluation(baselineEvaluation, desired, now);
    const envelope = baselineEnvelope
      ? { ...baselineEnvelope, data: JSON.stringify(evaluation), receivedAt: now }
      : { source: 'Network', data: JSON.stringify(evaluation), receivedAt: now, stableID: readStableId(entries) };
    mutated = true;
    await db.put(evalKey, encodeLocalStorage(envelope));

    const meta = metaEntry ? decodeLocalStorage(metaEntry[1]) : {};
    meta[cacheName] = now;
    await db.put(metaKey, encodeLocalStorage(meta));

    if (!savedBackup) {
      const backup = {
        cache: baselineRaw,
        meta: baselineMetaRaw,
        savedAt: now,
        ...(opts.manageEnv ? { env: { [envName]: currentEnv } } : {}),
      };
      await db.put(backupKey, encodeLocalStorage(backup));
    } else if (backupNeedsEnv) {
      savedBackup.env = { ...(savedBackup.env || {}), [envName]: baselineEnv };
      await db.put(backupKey, encodeLocalStorage(savedBackup));
    }
    if (opts.manageEnv && envNeedsChange) writeUserEnv(envName, desiredEnv);

    // Re-read from LevelDB and verify the materialized state.
    const verifiedEnvelope = parseEnvelope(await db.get(evalKey));
    const verified = parseEvaluation(verifiedEnvelope);
    for (const f of desired) {
      if (f === FEATURES.ZH && !isZhEffectivelyEnabled(verified)) throw new Error('写入校验失败：汉化语言层未生效');
      if (f === FEATURES.COMPUTER_USE && !isCuEffectivelyEnabled(verified)) throw new Error('写入校验失败：Computer Use 门控未生效');
    }
    for (const f of [FEATURES.ZH, FEATURES.COMPUTER_USE]) {
      if (!desired.has(f) && (f === FEATURES.ZH ? isZhOverride(verified) : isCuOverride(verified))) throw new Error(`写入校验失败：${f} 本地覆盖未清除`);
    }

    io.log(`${opts.command === 'apply' ? '已启用' : '已更新'}：${featureLabels(desired).join('、')}`);
    io.log(`汉化=${isZhEffectivelyEnabled(verified)}；Computer Use=${isCuEffectivelyEnabled(verified)}`);
    if (opts.manageEnv) io.log(`用户环境变量 ${envName}=${desiredEnv ?? '（未设置）'}`);
    io.log(`本次修改前的文件级快照：${rawSnapshot.backupDir}`);
    if (!desired.has(FEATURES.ZH)) io.log('提示：未启用汉化，界面语言将取决于原版设置/原始缓存。');
    io.log('下一步：从原来的开始菜单入口正常打开 Codex；Computer Use 请新建一个会话再测试。');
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
