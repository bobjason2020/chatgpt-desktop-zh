import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

import {
  CACHE, FEATURES, buildEvaluation, isCuEffectivelyEnabled, isCuOverride,
  isZhEffectivelyEnabled, isZhOverride, parseCli,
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
function runCli(command, dir, args = [], entry = cli) {
  const result = spawnSync(process.execPath, [entry, command, '--db', dir, '--no-env', '--backup-dir', path.join(dir, '..', path.basename(dir) + '-snapshot-' + Math.random().toString(36).slice(2, 8)), ...args], { encoding: 'utf8' });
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
});

test('CLI arguments are explicit and reject unknown switches', () => {
  const parsed = parseCli(['apply', '--zh', '--computer-use', '--no-env']);
  assert.equal(parsed.command, 'apply');
  assert.deepEqual([...parsed.features].sort(), [FEATURES.COMPUTER_USE, FEATURES.ZH].sort());
  assert.equal(parsed.manageEnv, false);
  assert.throws(() => parseCli(['apply', '--everything']), /未知参数/);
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
});
