import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

import {
  BROWSER, CACHE, FEATURES, REASONING, buildEvaluation, isBrowserUsePatched, isCuEffectivelyEnabled,
  isCuOverride, isZhEffectivelyEnabled, isZhOverride, parseCli, parseReasoningEffortsConfig,
  parseRemoteConnectionsConfig, parseTomlStringArray, patchBrowserUseService,
  setReasoningEffortsConfig, setRemoteConnectionsConfig, unpatchBrowserUseService,
} from '../tools/codex-local-features.mjs';

const require = createRequire(import.meta.url);
const levelCandidates = [
  path.resolve(fileURLToPath(new URL('../node_modules/classic-level', import.meta.url))),
  path.join(os.homedir(), '.codex', 'marketplaces', 'openai-bundled', 'plugins', 'browser', 'node_modules', 'classic-level'),
];
const levelPath = levelCandidates.find(p => fs.existsSync(path.join(p, 'index.js')));
if (!levelPath) throw new Error('测试需要 classic-level：请在仓库根目录运行 npm install');
const { ClassicLevel } = require(levelPath);
const cli = fileURLToPath(new URL('../tools/codex-local-features.mjs', import.meta.url));
const wrapper = fileURLToPath(new URL('../tools/repair-computer-use-cache.mjs', import.meta.url));

const PREFIX = Buffer.from('_app://-\u0000\u0001', 'latin1');
const key = suffix => Buffer.concat([PREFIX, Buffer.from(suffix, 'latin1')]);
const encode = value => Buffer.concat([Buffer.from([1]), Buffer.from(JSON.stringify(value), 'utf8')]);
const decode = buffer => JSON.parse(buffer.subarray(1).toString('utf8'));
const evalName = 'statsig.cached.evaluations.7654321';
const evalKey = key(evalName);
const backupKey = key(CACHE.BACKUP_PREFIX + evalName);
const metaKey = key(CACHE.META_NAME);

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-local-features-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function writeDb(dir, entries) {
  const db = new ClassicLevel(dir, { keyEncoding: 'buffer', valueEncoding: 'buffer' });
  await db.open();
  for (const [k, v] of entries) await db.put(k, v);
  await db.close();
}
async function readDb(dir) {
  const db = new ClassicLevel(dir, { keyEncoding: 'buffer', valueEncoding: 'buffer' });
  await db.open();
  const result = new Map();
  for await (const [k, v] of db.iterator()) result.set(k.toString('latin1'), Buffer.from(v));
  await db.close();
  return result;
}
function configFileFor(dir) {
  return path.join(path.dirname(dir), path.basename(dir) + '-config.toml');
}
function browserFileFor(dir) {
  return path.join(path.dirname(dir), path.basename(dir) + '-browser-service.mjs');
}
function writeConfig(dir, text) {
  const file = configFileFor(dir);
  fs.writeFileSync(file, text, 'utf8');
  return file;
}
function fakeBrowserServiceSource() {
  return `// fake cached browser-service for tests\nconst before = 1;\n${BROWSER.ORIGINAL}\nconst after = 2;\n`;
}
function writeBrowserService(dir, source = fakeBrowserServiceSource()) {
  const file = browserFileFor(dir);
  fs.writeFileSync(file, source, 'utf8');
  return file;
}
function runCli(command, dir, args = [], entry = cli) {
  const browserArgs = args.includes('--browser-service') ? [] : ['--browser-service', browserFileFor(dir)];
  const result = spawnSync(process.execPath, [entry, command, '--db', dir, '--config', configFileFor(dir), '--no-env', '--backup-dir', path.join(dir, '..', path.basename(dir) + '-snapshot-' + Math.random().toString(36).slice(2, 8)), ...browserArgs, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
function assertOk(result) {
  assert.equal(result.status, 0, `CLI failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
}
async function evaluationOf(dir) {
  const values = await readDb(dir);
  return JSON.parse(decode(values.get(evalKey.toString('latin1'))).data);
}

test('pure state builder keeps original data and applies overrides independently', () => {
  const original = {
    has_updates: true, time: 1,
    feature_gates: { existing: { name: 'existing', value: true, rule_id: 'server' } },
    dynamic_configs: { existing: { name: 'existing', rule_id: 'server', value: { keep: 1 } } },
    layer_configs: { existing: { name: 'existing', rule_id: 'server', value: { keep: 1 } } },
  };
  const zh = buildEvaluation(original, new Set([FEATURES.ZH]), 10);
  assert.equal(isZhEffectivelyEnabled(zh), true);
  assert.equal(isZhOverride(zh), true);
  assert.equal(isCuEffectivelyEnabled(zh), false);
  assert.equal(isCuOverride(zh), false);
  assert.deepEqual(zh.feature_gates.existing, original.feature_gates.existing);
  assert.deepEqual(zh.dynamic_configs.existing, original.dynamic_configs.existing);
  assert.deepEqual(zh.layer_configs.existing, original.layer_configs.existing);

  const cu = buildEvaluation(original, new Set([FEATURES.COMPUTER_USE]), 11);
  assert.equal(isZhEffectivelyEnabled(cu), false);
  assert.equal(isCuEffectivelyEnabled(cu), true);
  assert.equal(isCuOverride(cu), true);
  assert.equal(cu.layer_configs[CACHE.I18N_LAYER], undefined);
  assert.equal(cu.feature_gates.existing.value, true);

  const both = buildEvaluation(original, new Set([FEATURES.ZH, FEATURES.COMPUTER_USE]), 12);
  assert.equal(isZhEffectivelyEnabled(both), true);
  assert.equal(isCuEffectivelyEnabled(both), true);
  assert.equal(original.layer_configs[CACHE.I18N_LAYER], undefined, 'must not mutate original');

  // remote-connections lives in config.toml, never in the Statsig evaluation.
  const rcOnly = buildEvaluation(original, new Set([FEATURES.REMOTE_CONNECTIONS]), 13);
  assert.equal(isZhEffectivelyEnabled(rcOnly), false);
  assert.equal(isCuEffectivelyEnabled(rcOnly), false);
  assert.deepEqual(rcOnly.feature_gates, original.feature_gates);
  assert.deepEqual(rcOnly.dynamic_configs, original.dynamic_configs);
  assert.deepEqual(rcOnly.layer_configs, original.layer_configs);
});

test('CLI arguments are explicit and reject unknown switches', () => {
  const parsed = parseCli(['apply', '--zh', '--computer-use', '--browser-use', '--reasoning-efforts', '--remote-connections', '--no-env', '--config', 'custom.toml', '--browser-service', 'browser-service.mjs']);
  assert.equal(parsed.command, 'apply');
  assert.deepEqual([...parsed.features].sort(), [FEATURES.COMPUTER_USE, FEATURES.BROWSER_USE, FEATURES.REASONING_EFFORTS, FEATURES.REMOTE_CONNECTIONS, FEATURES.ZH].sort());
  assert.equal(parsed.manageEnv, false);
  assert.equal(parsed.configPath, 'custom.toml');
  assert.equal(parsed.browserServicePath, 'browser-service.mjs');
  assert.deepEqual([...parseCli(['apply', '--browser']).features], [FEATURES.BROWSER_USE], '--browser is a compatibility alias');
  assert.deepEqual([...parseCli(['apply', '--reasoning']).features], [FEATURES.REASONING_EFFORTS], '--reasoning is a compatibility alias');
  assert.throws(() => parseCli(['apply', '--everything']), /未知参数/);
});

test('desktop reasoning-effort editor only touches its own keys', () => {
  const empty = parseReasoningEffortsConfig('');
  assert.equal(empty.enabledReasoningEfforts.exists, false);
  assert.equal(empty.enabledReasoningEfforts.value, null);
  assert.equal(empty.showUltraInModelPickerSlider.exists, false);
  assert.equal(empty.showUltraInModelPickerSlider.value, null);
  assert.deepEqual([...REASONING.ENABLED_EFFORTS], ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.equal(REASONING.SHOW_ULTRA, true);

  const target = { enabledReasoningEfforts: [...REASONING.ENABLED_EFFORTS], showUltraInModelPickerSlider: true };
  const base = 'model = "x"\n\n[desktop]\nlocaleOverride = "zh-CN"\nappearanceTheme = "dark"\n\n[features]\nremote_connections = true\n';
  const added = setReasoningEffortsConfig(base, target);
  assert.equal(
    added,
    'model = "x"\n\n[desktop]\nlocaleOverride = "zh-CN"\nappearanceTheme = "dark"\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\nshow-ultra-in-model-picker-slider = true\n\n[features]\nremote_connections = true\n',
  );
  const parsed = parseReasoningEffortsConfig(added);
  assert.deepEqual(parsed.enabledReasoningEfforts.value, ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.equal(parsed.enabledReasoningEfforts.kind, 'desktop-table');
  assert.equal(parsed.showUltraInModelPickerSlider.value, true);
  assert.equal(parseReasoningEffortsConfig(base).enabledReasoningEfforts.exists, false);
  assert.equal(setReasoningEffortsConfig(added, target), added, 'setting the same parsed values is byte-for-byte idempotent');
  assert.equal(setReasoningEffortsConfig(added, { enabledReasoningEfforts: null, showUltraInModelPickerSlider: null }), base, 'deleting both keys restores the original text');

  const custom = '[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high"] # my levels\nshow-ultra-in-model-picker-slider = false # keep me\nlocaleOverride = "zh-CN"\n';
  const updated = setReasoningEffortsConfig(custom, target);
  assert.equal(updated, '[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"] # my levels\nshow-ultra-in-model-picker-slider = true # keep me\nlocaleOverride = "zh-CN"\n');
  assert.equal(setReasoningEffortsConfig(updated, { enabledReasoningEfforts: ['low', 'medium', 'high'], showUltraInModelPickerSlider: false }), custom);

  const crlf = 'desktop.enabled-reasoning-efforts = [\'low\', \'medium\']\r\ndesktop.show-ultra-in-model-picker-slider = false\r\n[other]\r\na = 1\r\n';
  assert.deepEqual(parseReasoningEffortsConfig(crlf).enabledReasoningEfforts.value, ['low', 'medium']);
  assert.equal(parseReasoningEffortsConfig(crlf).enabledReasoningEfforts.kind, 'dotted-root');
  const crlfUpdated = setReasoningEffortsConfig(crlf, target);
  assert.equal(crlfUpdated, 'desktop.enabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\r\ndesktop.show-ultra-in-model-picker-slider = true\r\n[other]\r\na = 1\r\n');

  const multiline = '[desktop]\nenabled-reasoning-efforts = [\n  "low",\n  "medium", # inline\n]\nshow-ultra-in-model-picker-slider = false\n';
  assert.deepEqual(parseReasoningEffortsConfig(multiline).enabledReasoningEfforts.value, ['low', 'medium']);
  assert.equal(setReasoningEffortsConfig(multiline, { enabledReasoningEfforts: ['low', 'max'] }), '[desktop]\nenabled-reasoning-efforts = ["low", "max"]\nshow-ultra-in-model-picker-slider = false\n');

  const noDesktop = 'model = "x"\n';
  const withDesktop = setReasoningEffortsConfig(noDesktop, target);
  assert.equal(withDesktop, 'model = "x"\n\n[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\nshow-ultra-in-model-picker-slider = true\n');
  assert.equal(setReasoningEffortsConfig(withDesktop, { enabledReasoningEfforts: null, showUltraInModelPickerSlider: null }, { removeEmptyDesktopTable: true }), noDesktop);

  assert.throws(() => parseReasoningEffortsConfig('[desktop]\nenabled-reasoning-efforts = "low"\n'), /不是字符串数组/);
  assert.throws(() => parseReasoningEffortsConfig('[desktop]\nenabled-reasoning-efforts = [1, 2]\n'), /只能包含字符串/);
  assert.throws(() => parseReasoningEffortsConfig('[desktop]\nshow-ultra-in-model-picker-slider = "yes"\n'), /布尔/);
  assert.throws(() => parseReasoningEffortsConfig('[desktop]\nshow-ultra-in-model-picker-slider = true\nshow-ultra-in-model-picker-slider = false\n'), /出现多次/);
  assert.throws(() => parseReasoningEffortsConfig('[desktop]\na = 1\n[desktop]\nb = 2\n'), /重复/);
  assert.throws(() => setReasoningEffortsConfig('desktop = { localeOverride = "zh-CN" }\n', target), /内联表/);
  assert.throws(() => setReasoningEffortsConfig('', { enabledReasoningEfforts: ['low', 'turbo'] }), /无效的思考强度列表/);
  assert.deepEqual(parseTomlStringArray('["low", \'max\',]'), ['low', 'max']);
});

test('browser-service patch is pure, idempotent and reversible', () => {
  const original = fakeBrowserServiceSource();
  const patched = patchBrowserUseService(original);
  assert.equal(patched.changed, true);
  assert.equal(isBrowserUsePatched(original), false);
  assert.equal(isBrowserUsePatched(patched.source), true);
  assert.equal(patched.source.includes(BROWSER.MARKER), true);
  assert.equal(patchBrowserUseService(patched.source).changed, false, 'patching twice is a no-op');
  assert.equal(patchBrowserUseService(patched.source).source, patched.source);
  assert.equal(unpatchBrowserUseService(patched.source).changed, true);
  assert.equal(unpatchBrowserUseService(patched.source).source, original, 'unpatch restores the exact original bytes');
  assert.equal(unpatchBrowserUseService(original).changed, false, 'unpatching an original file is a no-op');
  assert.throws(() => patchBrowserUseService('const x = 1;\n'), /预期补丁位置/);
  assert.throws(() => patchBrowserUseService(`${BROWSER.MARKER} without our exact patch`), /未知来源/);
  assert.throws(() => unpatchBrowserUseService(`${BROWSER.MARKER} without our exact patch`), /不是本工具写入/);
});

test('remote_connections config editor only touches its own boolean', () => {
  assert.equal(setRemoteConnectionsConfig('', true), '[features]\nremote_connections = true\n');

  const base = 'model = "x"\n\n[features]\ncomputer_use = true\n\n[other]\nremote_connections = false # unrelated\n';
  const added = setRemoteConnectionsConfig(base, true);
  assert.equal(added, 'model = "x"\n\n[features]\ncomputer_use = true\nremote_connections = true\n\n[other]\nremote_connections = false # unrelated\n');
  assert.deepEqual(parseRemoteConnectionsConfig(added), { exists: true, value: true, kind: 'features-table', hasInlineFeatures: false });
  assert.equal(setRemoteConnectionsConfig(added, true), added, 'setting true twice is a no-op');
  assert.equal(setRemoteConnectionsConfig(added, null), base, 'deleting the added key restores original text');

  const withFalse = '[features]\nremote_connections = false # keep me\n';
  assert.equal(setRemoteConnectionsConfig(withFalse, true), '[features]\nremote_connections = true # keep me\n');
  assert.equal(parseRemoteConnectionsConfig(withFalse).value, false);
  assert.equal(parseRemoteConnectionsConfig('[other]\nremote_connections = false\n').exists, false, 'keys in other tables are ignored');

  const crlf = 'model = "x"\r\n[features]\r\ncomputer_use = true\r\n';
  const crlfAdded = setRemoteConnectionsConfig(crlf, true);
  assert.equal(crlfAdded, 'model = "x"\r\n[features]\r\ncomputer_use = true\r\nremote_connections = true\r\n');
  assert.equal(parseRemoteConnectionsConfig(crlfAdded).value, true);
  assert.equal(setRemoteConnectionsConfig(crlfAdded, null), crlf);

  const dotted = 'features.remote_connections = false # c\n[other]\na = 1\n';
  assert.equal(parseRemoteConnectionsConfig(dotted).value, false);
  assert.equal(setRemoteConnectionsConfig(dotted, true), 'features.remote_connections = true # c\n[other]\na = 1\n');

  assert.throws(() => setRemoteConnectionsConfig('features = { computer_use = true }\n', true), /内联表/);
  assert.throws(() => parseRemoteConnectionsConfig('[features]\nremote_connections = "yes"\n'), /布尔/);
  assert.throws(() => parseRemoteConnectionsConfig('[features]\nremote_connections = true\nremote_connections = false\n'), /出现多次/);
});

test('official baseline: both enhancements are independently reversible and restore is exact', async t => {
  const dir = path.join(tempDir(t), 'leveldb');
  const originalEvaluation = {
    has_updates: true, time: 111,
    feature_gates: { 'server-gate': { name: 'server-gate', value: true, rule_id: 'server-rule' } },
    dynamic_configs: { 'server-config': { name: 'server-config', rule_id: 'server-rule', value: { keep: 'yes' } } },
    layer_configs: { 'server-layer': { name: 'server-layer', rule_id: 'server-rule', group: 'g', value: { keep: 42 } } },
    param_stores: {}, sdk_flags: {}, exposures: {},
  };
  const originalEnvelope = { source: 'Network', data: JSON.stringify(originalEvaluation), receivedAt: 111, stableID: 'stable-test' };
  const originalMeta = { [evalName]: 111, 'statsig.cached.evaluations.other': 99 };
  await writeDb(dir, [
    [key('statsig.stable_id.1'), encode('stable-test')],
    [evalKey, encode(originalEnvelope)],
    [metaKey, encode(originalMeta)],
  ]);

  let status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.originalBackup, 'not-created');
  assert.deepEqual(status.locallyManaged, []);
  assert.equal(status.effective.zh.enabled, false);
  assert.equal(status.effective.computerUse.enabled, false);

  assertOk(runCli('apply', dir, ['--zh']));
  let values = await readDb(dir);
  let envelope = decode(values.get(evalKey.toString('latin1')));
  let ev = JSON.parse(envelope.data);
  assert.equal(isZhEffectivelyEnabled(ev), true);
  assert.equal(isCuEffectivelyEnabled(ev), false);
  assert.deepEqual(ev.feature_gates['server-gate'], originalEvaluation.feature_gates['server-gate']);
  assert.deepEqual(ev.dynamic_configs['server-config'], originalEvaluation.dynamic_configs['server-config']);
  assert.deepEqual(ev.layer_configs['server-layer'], originalEvaluation.layer_configs['server-layer']);
  const backup = decode(values.get(backupKey.toString('latin1')));
  assert.equal(backup.cache, JSON.stringify(originalEnvelope));
  assert.equal(backup.meta, JSON.stringify(originalMeta));

  assertOk(runCli('apply', dir, ['--computer-use']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), true);
  assert.equal(isCuEffectivelyEnabled(ev), true);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['汉化', 'Computer Use']);
  const beforeRepeat = (await readDb(dir)).get(evalKey.toString('latin1'));
  assert.match(runCli('apply', dir, ['--zh', '--computer-use']).stdout, /无需修改/);
  assert.ok(beforeRepeat.equals((await readDb(dir)).get(evalKey.toString('latin1'))), 'repeat apply must be byte-for-byte idempotent');

  assertOk(runCli('remove', dir, ['--computer-use']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), true);
  assert.equal(isCuEffectivelyEnabled(ev), false);
  assert.equal(isCuOverride(ev), false);
  assert.equal(ev.feature_gates['server-gate'].value, true, 'baseline gate preserved');

  assertOk(runCli('apply', dir, ['--computer-use']));
  assertOk(runCli('remove', dir, ['--zh']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), false);
  assert.equal(isCuEffectivelyEnabled(ev), true);
  assert.equal(ev.layer_configs['server-layer'].value.keep, 42);

  assert.match(runCli('restore', dir).stdout, /已恢复首次修改前/);
  values = await readDb(dir);
  assert.equal(decode(values.get(evalKey.toString('latin1'))).data, originalEnvelope.data);
  assert.deepEqual(decode(values.get(metaKey.toString('latin1'))), originalMeta);
  assert.equal(values.has(backupKey.toString('latin1')), true, 'internal baseline is kept to allow re-enabling');
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, []);
  assert.equal(status.effective.zh.enabled, false);
  assert.equal(status.effective.computerUse.enabled, false);
  assert.match(runCli('restore', dir).stdout, /无需修改/);

  // Re-enabling Computer Use from the restored official baseline must not reintroduce i18n.
  assertOk(runCli('apply', dir, ['--computer-use']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), false);
  assert.equal(isCuEffectivelyEnabled(ev), true);
});

test('legacy offline Chinese cache can add/remove Computer Use, including a Computer-Use-only profile', async t => {
  const dir = path.join(tempDir(t), 'leveldb');
  const legacy = {
    has_updates: true, time: 222, feature_gates: {},
    dynamic_configs: { [CACHE.I18N_LAYER]: { name: CACHE.I18N_LAYER, rule_id: 'local-zh', value: { enable_i18n: true, locale_source: 'IDE' }, secondary_exposures: [] } },
    layer_configs: { [CACHE.I18N_LAYER]: { name: CACHE.I18N_LAYER, rule_id: 'local-zh', group: 'local-zh', value: { enable_i18n: true, locale_source: 'IDE' }, secondary_exposures: [] } },
    param_stores: {}, sdk_flags: {}, exposures: {},
  };
  const legacyEnvelope = { source: 'Network', data: JSON.stringify(legacy), receivedAt: 222, stableID: 'stable-test' };
  await writeDb(dir, [
    [key('statsig.stable_id.1'), encode('stable-test')],
    [evalKey, encode(legacyEnvelope)],
    [metaKey, encode({ [evalName]: 222 })],
    [backupKey, encode({ cache: null, meta: null, savedAt: 200 })],
  ]);
  assert.match(runCli('apply', dir, ['--zh']).stdout, /无需修改/);

  // Backward-compatible alias enables Computer Use without disabling Chinese.
  assertOk(runCli('--computer-use', dir, [], wrapper));
  let ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), true);
  assert.equal(isCuEffectivelyEnabled(ev), true);

  assertOk(runCli('remove', dir, ['--computer-use']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), true);
  assert.equal(isCuOverride(ev), false);
  assert.deepEqual(Object.keys(ev.feature_gates), []);
  assert.deepEqual(Object.keys(ev.dynamic_configs), [CACHE.I18N_LAYER]);

  assertOk(runCli('apply', dir, ['--computer-use']));
  assertOk(runCli('remove', dir, ['--zh']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), false);
  assert.equal(isCuEffectivelyEnabled(ev), true);
  assert.equal(ev.layer_configs[CACHE.I18N_LAYER], undefined);
  assert.equal(ev.dynamic_configs[CACHE.I18N_LAYER], undefined);

  assertOk(runCli('restore', dir));
  let values = await readDb(dir);
  assert.equal(values.has(evalKey.toString('latin1')), false, 'original profile had no evaluation entry');
  assert.equal(values.has(metaKey.toString('latin1')), false, 'original profile had no timestamp metadata');
  assert.equal(values.has(backupKey.toString('latin1')), true);
  let status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.cacheKey, evalName);
  assert.deepEqual(status.locallyManaged, []);
  assert.equal(status.effective.zh.enabled, false);
  assert.equal(status.effective.computerUse.enabled, false);

  // With the remembered baseline, a Computer-Use-only install works even though the original cache was empty.
  assertOk(runCli('apply', dir, ['--computer-use']));
  ev = await evaluationOf(dir);
  assert.equal(isZhEffectivelyEnabled(ev), false);
  assert.equal(isCuEffectivelyEnabled(ev), true);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['Computer Use']);
  assert.equal(status.effective.zh.enabled, false);

  assertOk(runCli('restore', dir));
  values = await readDb(dir);
  assert.equal(values.has(evalKey.toString('latin1')), false);
  assert.match(runCli('remove', dir, ['--zh']).stdout, /无需修改/);
  assert.equal(fs.existsSync(configFileFor(dir)), false, 'zh/computer-use commands must never create or edit config.toml');
});

async function writeMinimalDb(dir) {
  const originalEvaluation = {
    has_updates: true, time: 333,
    feature_gates: { 'server-gate': { name: 'server-gate', value: true, rule_id: 'server-rule' } },
    dynamic_configs: {}, layer_configs: {}, param_stores: {}, sdk_flags: {}, exposures: {},
  };
  const originalEnvelope = { source: 'Network', data: JSON.stringify(originalEvaluation), receivedAt: 333, stableID: 'stable-test' };
  const originalMeta = { [evalName]: 333 };
  await writeDb(dir, [
    [key('statsig.stable_id.1'), encode('stable-test')],
    [evalKey, encode(originalEnvelope)],
    [metaKey, encode(originalMeta)],
  ]);
  return { originalEnvelope, originalMeta, originalEvaluation };
}

test('remote-connections is opt-in, edits only config.toml and restores its original value', async t => {
  const dir = path.join(tempDir(t), 'leveldb');
  const originalConfig = 'model = "test"\n\n[features]\ncomputer_use = true\n\n[desktop]\nlocaleOverride = "zh-CN"\n';
  const configPath = writeConfig(dir, originalConfig);
  const { originalEvaluation, originalMeta } = await writeMinimalDb(dir);

  let status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.remoteConnections.enabled, false);
  assert.equal(status.effective.remoteConnections.source, 'none');
  assert.equal(status.codexConfig.path, configPath);
  assert.deepEqual(status.codexConfig.remoteConnections, { present: false, value: null });

  // Other features never touch config.toml, and remote-connections stays optional.
  assertOk(runCli('apply', dir, ['--zh']));
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.remoteConnections.enabled, false);
  assert.deepEqual(status.locallyManaged, ['汉化']);

  // Enabling remote connections only changes config.toml, not the Statsig cache.
  const beforeEval = (await readDb(dir)).get(evalKey.toString('latin1'));
  const out = runCli('apply', dir, ['--remote-connections']);
  assertOk(out);
  assert.match(out.stdout, /已启用：汉化、SSH 远程连接/);
  assert.ok(beforeEval.equals((await readDb(dir)).get(evalKey.toString('latin1'))), 'config-only apply must not rewrite Statsig cache');
  const cfg = fs.readFileSync(configPath, 'utf8');
  assert.equal(cfg, 'model = "test"\n\n[features]\ncomputer_use = true\nremote_connections = true\n\n[desktop]\nlocaleOverride = "zh-CN"\n');
  const snapshotDir = out.stdout.match(/文件级快照：(.+)/)[1].trim();
  assert.equal(fs.readFileSync(path.join(snapshotDir, 'config.toml'), 'utf8'), originalConfig, 'snapshot includes config.toml');

  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['汉化', 'SSH 远程连接']);
  assert.equal(status.effective.remoteConnections.enabled, true);
  assert.equal(status.effective.remoteConnections.source, 'local-override');
  assert.equal(status.effective.zh.enabled, true);

  // Repeating the same apply is byte-for-byte idempotent for both stores.
  assert.match(runCli('apply', dir, ['--zh', '--remote-connections']).stdout, /无需修改/);
  assert.equal(fs.readFileSync(configPath, 'utf8'), cfg);
  assert.ok(beforeEval.equals((await readDb(dir)).get(evalKey.toString('latin1'))));

  // Removing zh keeps remote connections; removing remote connections restores the original file.
  assertOk(runCli('remove', dir, ['--zh']));
  assert.equal(parseRemoteConnectionsConfig(fs.readFileSync(configPath, 'utf8')).value, true);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['SSH 远程连接']);
  assert.equal(status.effective.zh.enabled, false);

  assertOk(runCli('remove', dir, ['--remote-connections']));
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.remoteConnections.enabled, false);
  assert.deepEqual(status.locallyManaged, []);
  assert.match(runCli('remove', dir, ['--remote-connections']).stdout, /无需修改/);

  // Full restore returns both the Statsig cache and config.toml to the baseline.
  assertOk(runCli('apply', dir, ['--zh', '--remote-connections']));
  assert.match(runCli('restore', dir).stdout, /已恢复首次修改前/);
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
  const values = await readDb(dir);
  const restoredEnvelope = decode(values.get(evalKey.toString('latin1')));
  assert.deepEqual(JSON.parse(restoredEnvelope.data), originalEvaluation);
  assert.deepEqual(decode(values.get(metaKey.toString('latin1'))), originalMeta);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, []);
  assert.equal(status.effective.remoteConnections.enabled, false);

  // A remote-connections-only session is also fully reversible.
  assertOk(runCli('apply', dir, ['--remote-connections']));
  assert.equal(parseRemoteConnectionsConfig(fs.readFileSync(configPath, 'utf8')).value, true);
  assert.match(runCli('restore', dir).stdout, /已恢复首次修改前/);
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
});

test('remote_connections respects a pre-existing original value', async t => {
  // Original true: apply is a no-op, remove/restore must not disable the user's own setting.
  const dirTrue = path.join(tempDir(t), 'leveldb');
  const configTrue = '[features]\nremote_connections = true\ncomputer_use = true\n';
  const pathTrue = writeConfig(dirTrue, configTrue);
  await writeMinimalDb(dirTrue);
  let status = JSON.parse(runCli('status', dirTrue).stdout);
  assert.equal(status.effective.remoteConnections.enabled, true);
  assert.equal(status.effective.remoteConnections.source, 'config');
  assert.deepEqual(status.locallyManaged, []);
  assert.match(runCli('apply', dirTrue, ['--remote-connections']).stdout, /已就绪：SSH 远程连接，无需修改/);
  assert.equal(fs.readFileSync(pathTrue, 'utf8'), configTrue);
  status = JSON.parse(runCli('status', dirTrue).stdout);
  assert.equal(status.effective.remoteConnections.source, 'config');
  assert.deepEqual(status.locallyManaged, []);
  assertOk(runCli('remove', dirTrue, ['--remote-connections']));
  assert.equal(fs.readFileSync(pathTrue, 'utf8'), configTrue);
  assertOk(runCli('restore', dirTrue));
  assert.equal(fs.readFileSync(pathTrue, 'utf8'), configTrue);

  // Original explicit false: apply sets true, remove/restore puts false back and preserves the comment.
  const dirFalse = path.join(tempDir(t), 'leveldb');
  const configFalse = '[features]\nremote_connections = false # user set\ncomputer_use = true\n';
  const pathFalse = writeConfig(dirFalse, configFalse);
  await writeMinimalDb(dirFalse);
  status = JSON.parse(runCli('status', dirFalse).stdout);
  assert.equal(status.effective.remoteConnections.enabled, false);
  assert.deepEqual(status.locallyManaged, []);
  assertOk(runCli('apply', dirFalse, ['--remote-connections']));
  assert.equal(fs.readFileSync(pathFalse, 'utf8'), '[features]\nremote_connections = true # user set\ncomputer_use = true\n');
  status = JSON.parse(runCli('status', dirFalse).stdout);
  assert.equal(status.effective.remoteConnections.enabled, true);
  assert.equal(status.effective.remoteConnections.source, 'local-override');
  assert.deepEqual(status.locallyManaged, ['SSH 远程连接']);
  assertOk(runCli('remove', dirFalse, ['--remote-connections']));
  assert.equal(fs.readFileSync(pathFalse, 'utf8'), configFalse);
  assertOk(runCli('restore', dirFalse));
  assert.equal(fs.readFileSync(pathFalse, 'utf8'), configFalse);
});

test('browser-use is opt-in, patches only the cached browser-service and reverses cleanly', async t => {
  const dir = path.join(tempDir(t), 'leveldb');
  const configPath = writeConfig(dir, 'model = "test"\n');
  const { originalEvaluation } = await writeMinimalDb(dir);
  const originalService = fakeBrowserServiceSource();
  const browserPath = writeBrowserService(dir, originalService);
  const evalBefore = (await readDb(dir)).get(evalKey.toString('latin1'));

  let status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.browserUse.enabled, false);
  assert.equal(status.effective.browserUse.source, 'none');
  assert.equal(status.browserService.path, browserPath);
  assert.equal(status.browserService.exists, true);
  assert.equal(status.browserService.patched, false);
  assert.deepEqual(status.locallyManaged, []);

  // Applying Browser Use only touches browser-service.mjs; cache and config stay byte-for-byte unchanged.
  const out = runCli('apply', dir, ['--browser-use']);
  assertOk(out);
  assert.match(out.stdout, /已启用：Edge 浏览器接管/);
  assert.equal(fs.readFileSync(browserPath, 'utf8'), patchBrowserUseService(originalService).source);
  assert.equal(fs.readFileSync(configPath, 'utf8'), 'model = "test"\n');
  assert.ok(evalBefore.equals((await readDb(dir)).get(evalKey.toString('latin1'))), 'browser-use only must not rewrite Statsig cache');
  const snapshotDir = out.stdout.match(/文件级快照：(.+)/)[1].trim();
  assert.equal(fs.readFileSync(path.join(snapshotDir, 'browser-service.mjs'), 'utf8'), originalService, 'snapshot includes original browser-service.mjs');

  status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.browserUse.enabled, true);
  assert.equal(status.effective.browserUse.source, 'local-override');
  assert.equal(status.browserService.patched, true);
  assert.deepEqual(status.locallyManaged, ['Edge 浏览器接管']);

  // Repeating the same apply is byte-for-byte idempotent and creates no new edits.
  const patchedBeforeRepeat = fs.readFileSync(browserPath, 'utf8');
  assert.match(runCli('apply', dir, ['--browser-use']).stdout, /无需修改/);
  assert.equal(fs.readFileSync(browserPath, 'utf8'), patchedBeforeRepeat);

  // Combine with zh, then remove only browser-use: zh remains and browser-service is restored exactly.
  assertOk(runCli('apply', dir, ['--zh', '--browser-use']));
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['汉化', 'Edge 浏览器接管']);
  assert.equal(isZhEffectivelyEnabled(await evaluationOf(dir)), true);
  assertOk(runCli('remove', dir, ['--browser-use']));
  assert.equal(fs.readFileSync(browserPath, 'utf8'), originalService);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['汉化']);
  assert.equal(status.effective.browserUse.enabled, false);
  assert.equal(isZhEffectivelyEnabled(await evaluationOf(dir)), true);

  // Full restore returns the Browser plugin cache, Statsig cache and config to their original state.
  assertOk(runCli('apply', dir, ['--browser-use']));
  assert.equal(isBrowserUsePatched(fs.readFileSync(browserPath, 'utf8')), true);
  assert.match(runCli('restore', dir).stdout, /已恢复首次修改前/);
  assert.equal(fs.readFileSync(browserPath, 'utf8'), originalService);
  assert.equal(fs.readFileSync(configPath, 'utf8'), 'model = "test"\n');
  assert.deepEqual(await evaluationOf(dir), originalEvaluation);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.browserUse.enabled, false);
  assert.deepEqual(status.locallyManaged, []);
  assert.match(runCli('restore', dir).stdout, /无需修改/);
});

test('browser-use fails cleanly when the Browser plugin cache is missing or unsupported', async t => {
  const dir = path.join(tempDir(t), 'leveldb');
  await writeMinimalDb(dir);

  // No browser-service.mjs was created in this temp directory.
  let result = runCli('apply', dir, ['--browser-use']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /找不到或无法读取 Browser 插件缓存/);
  assert.equal(fs.existsSync(configFileFor(dir)), false, 'failed browser-use apply must not create config.toml');

  // An unrecognized browser-service.mjs layout fails without modifying any file or creating a backup.
  const unsupported = '// different minified layout from a future Browser plugin\nconst nothing = true;\n';
  const browserPath = writeBrowserService(dir, unsupported);
  result = runCli('apply', dir, ['--browser-use']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Browser 插件版本可能已变化/);
  assert.equal(fs.readFileSync(browserPath, 'utf8'), unsupported);
  const snapshotDirs = fs.readdirSync(path.dirname(dir)).filter(name => name.startsWith(path.basename(dir) + '-snapshot-'));
  assert.equal(snapshotDirs.length, 0, 'failed patch must clean up the empty safety snapshot');
});

test('reasoning-efforts is opt-in, edits only [desktop] config keys and restores its original values', async t => {
  const dir = path.join(tempDir(t), 'leveldb');
  const originalConfig = 'model = "test"\n\n[desktop]\nlocaleOverride = "zh-CN"\nappearanceTheme = "dark"\n';
  const configPath = writeConfig(dir, originalConfig);
  const { originalEvaluation } = await writeMinimalDb(dir);
  const evalBefore = (await readDb(dir)).get(evalKey.toString('latin1'));

  let status = JSON.parse(runCli('status', dir).stdout);
  assert.equal(status.effective.reasoningEfforts.enabled, false);
  assert.equal(status.effective.reasoningEfforts.source, 'none');
  assert.deepEqual(status.codexConfig.reasoningEfforts, {
    enabledReasoningEfforts: { present: false, value: null },
    showUltraInModelPickerSlider: { present: false, value: null },
  });
  assert.deepEqual(status.locallyManaged, []);

  // Other features never touch [desktop].
  assertOk(runCli('apply', dir, ['--zh']));
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
  assert.equal(parseReasoningEffortsConfig(fs.readFileSync(configPath, 'utf8')).enabledReasoningEfforts.exists, false);
  assert.ok(!evalBefore.equals((await readDb(dir)).get(evalKey.toString('latin1'))), '--zh must have materialized its Statsig override');
  const evalBeforeRe = (await readDb(dir)).get(evalKey.toString('latin1'));

  const out = runCli('apply', dir, ['--reasoning-efforts']);
  assertOk(out);
  assert.match(out.stdout, /已启用：汉化、思考强度选项/);
  const expected = 'model = "test"\n\n[desktop]\nlocaleOverride = "zh-CN"\nappearanceTheme = "dark"\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\nshow-ultra-in-model-picker-slider = true\n';
  assert.equal(fs.readFileSync(configPath, 'utf8'), expected);
  assert.ok(evalBeforeRe.equals((await readDb(dir)).get(evalKey.toString('latin1'))), 'reasoning-efforts only must not rewrite Statsig cache');
  const snapshotDir = out.stdout.match(/文件级快照：(.+)/)[1].trim();
  assert.equal(fs.readFileSync(path.join(snapshotDir, 'config.toml'), 'utf8'), originalConfig, 'snapshot includes original config.toml');

  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['汉化', '思考强度选项']);
  assert.equal(status.effective.zh.enabled, true);
  assert.equal(status.effective.reasoningEfforts.enabled, true);
  assert.equal(status.effective.reasoningEfforts.source, 'local-override');
  assert.deepEqual(status.effective.reasoningEfforts.enabledReasoningEfforts.value, ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.equal(status.effective.reasoningEfforts.showUltraInModelPickerSlider.value, true);

  // Repeat is byte-for-byte idempotent.
  assert.match(runCli('apply', dir, ['--zh', '--reasoning-efforts']).stdout, /无需修改/);
  assert.equal(fs.readFileSync(configPath, 'utf8'), expected);

  // Removing only reasoning-efforts restores config.toml and keeps zh.
  assertOk(runCli('remove', dir, ['--reasoning-efforts']));
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, ['汉化']);
  assert.equal(status.effective.reasoningEfforts.enabled, false);
  assert.equal(status.effective.zh.enabled, true);
  assert.match(runCli('remove', dir, ['--reasoning-efforts']).stdout, /无需修改/);

  // Full restore returns both stores.
  assertOk(runCli('apply', dir, ['--zh', '--reasoning-efforts']));
  assert.match(runCli('restore', dir).stdout, /已恢复首次修改前/);
  assert.equal(fs.readFileSync(configPath, 'utf8'), originalConfig);
  assert.deepEqual(await evaluationOf(dir), originalEvaluation);
  status = JSON.parse(runCli('status', dir).stdout);
  assert.deepEqual(status.locallyManaged, []);
  assert.equal(status.effective.reasoningEfforts.enabled, false);
  assert.equal(status.effective.reasoningEfforts.source, 'none');
});

test('reasoning-efforts respects pre-existing values, fixes partial configs and cleans up a created table', async t => {
  // Original already target: apply is a no-op, remove/restore leave it alone.
  const dirTarget = path.join(tempDir(t), 'leveldb');
  const targetConfig = '[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\nshow-ultra-in-model-picker-slider = true\nlocaleOverride = "zh-CN"\n';
  const targetPath = writeConfig(dirTarget, targetConfig);
  await writeMinimalDb(dirTarget);
  let status = JSON.parse(runCli('status', dirTarget).stdout);
  assert.equal(status.effective.reasoningEfforts.enabled, true);
  assert.equal(status.effective.reasoningEfforts.source, 'config');
  assert.deepEqual(status.locallyManaged, []);
  assert.match(runCli('apply', dirTarget, ['--reasoning-efforts']).stdout, /已就绪：思考强度选项，无需修改/);
  assert.equal(fs.readFileSync(targetPath, 'utf8'), targetConfig);
  assertOk(runCli('remove', dirTarget, ['--reasoning-efforts']));
  assertOk(runCli('restore', dirTarget));
  assert.equal(fs.readFileSync(targetPath, 'utf8'), targetConfig);

  // Original custom list / explicit false: apply updates and preserves inline comments; remove restores exact original.
  const dirCustom = path.join(tempDir(t), 'leveldb');
  const customConfig = '[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high"] # tuner\nshow-ultra-in-model-picker-slider = false # user set\nlocaleOverride = "zh-CN"\n';
  const customPath = writeConfig(dirCustom, customConfig);
  await writeMinimalDb(dirCustom);
  status = JSON.parse(runCli('status', dirCustom).stdout);
  assert.equal(status.effective.reasoningEfforts.enabled, false);
  assert.equal(status.effective.reasoningEfforts.source, 'none');
  assertOk(runCli('apply', dirCustom, ['--reasoning-efforts']));
  assert.equal(fs.readFileSync(customPath, 'utf8'), '[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"] # tuner\nshow-ultra-in-model-picker-slider = true # user set\nlocaleOverride = "zh-CN"\n');
  status = JSON.parse(runCli('status', dirCustom).stdout);
  assert.equal(status.effective.reasoningEfforts.source, 'local-override');
  assert.deepEqual(status.locallyManaged, ['思考强度选项']);
  assertOk(runCli('remove', dirCustom, ['--reasoning-efforts']));
  assert.equal(fs.readFileSync(customPath, 'utf8'), customConfig);
  status = JSON.parse(runCli('status', dirCustom).stdout);
  assert.deepEqual(status.locallyManaged, []);
  assert.equal(status.effective.reasoningEfforts.enabled, false);

  // Original only partially matching: only the differing key is recorded/managed.
  const dirPartial = path.join(tempDir(t), 'leveldb');
  const partialConfig = '[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\nlocaleOverride = "zh-CN"\n';
  const partialPath = writeConfig(dirPartial, partialConfig);
  await writeMinimalDb(dirPartial);
  assertOk(runCli('apply', dirPartial, ['--reasoning-efforts']));
  assert.equal(parseReasoningEffortsConfig(fs.readFileSync(partialPath, 'utf8')).showUltraInModelPickerSlider.value, true);
  assertOk(runCli('remove', dirPartial, ['--reasoning-efforts']));
  assert.equal(fs.readFileSync(partialPath, 'utf8'), partialConfig);

  // No [desktop] table at all: apply creates it; remove deletes the added keys and the created table.
  const dirFresh = path.join(tempDir(t), 'leveldb');
  const freshConfig = 'model = "test"\n';
  const freshPath = writeConfig(dirFresh, freshConfig);
  await writeMinimalDb(dirFresh);
  assertOk(runCli('apply', dirFresh, ['--reasoning-efforts']));
  assert.equal(fs.readFileSync(freshPath, 'utf8'), 'model = "test"\n\n[desktop]\nenabled-reasoning-efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]\nshow-ultra-in-model-picker-slider = true\n');
  assertOk(runCli('remove', dirFresh, ['--reasoning-efforts']));
  assert.equal(fs.readFileSync(freshPath, 'utf8'), freshConfig);
});
