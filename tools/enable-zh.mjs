#!/usr/bin/env node
// Enable the bundled Simplified Chinese UI in the ORIGINAL Microsoft Store
// ChatGPT/Codex desktop app by writing a minimal Statsig evaluation to its
// own renderer localStorage cache. No installed binary is modified.
//
// Tested with OpenAI.Codex 26.1212.4238.0 x64. Requires Node.js 22+.
//
// Usage:
//   node tools/enable-zh.mjs apply   [--port 9225]
//   node tools/enable-zh.mjs restore [--port 9225]
//
// Before running, start the original app with a temporary DevTools port; see README.

const args = process.argv.slice(2);
const command = args.find(a => !a.startsWith('--')) || 'apply';
let port = '9225';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port') {
    port = args[i + 1];
    if (!/^\d+$/.test(port || '')) throw new Error('--port 需要一个数字端口');
  }
}
if (!['apply', 'restore'].includes(command)) throw new Error('用法: node enable-zh.mjs <apply|restore> [--port 9225]');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const CACHE_LAYER = '72216192';
const CACHE_BACKUP_PREFIX = '__chatgpt_zh_cache_backup__.';
const META_KEY = 'statsig.last_modified_time.evaluations';

class Cdp {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.ws = new WebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('无法连接 DevTools WebSocket'));
    });
    this.ws.onmessage = event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      }
    };
  }
  async send(method, params = {}) {
    await this.opened;
    return await new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const out = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text || '页面脚本执行失败');
    return out.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

async function getJson(url, timeoutMs = 1500) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function waitForPageTarget() {
  const deadline = Date.now() + 90000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const targets = await getJson(`http://127.0.0.1:${port}/json`);
      const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl && t.url?.startsWith('app://-/'));
      if (page) return page;
    } catch (error) { lastError = error; }
    await sleep(600);
  }
  throw new Error(`等待原版 DevTools 页面超时（端口 ${port}）：${lastError?.message || '无 app:// 页面'}`);
}

async function waitForReady(cdp, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let last = {};
  while (Date.now() < deadline) {
    try {
      const raw = await cdp.evaluate(`(() => {
        const S = window.__STATSIG__;
        const values = S && S.instances ? Object.values(S.instances) : [];
        const inst = values.find(i => i && typeof i.getLayer === 'function');
        const base = {
          location: location.href,
          readyState: document.readyState,
          loading: values.map(i => i && i.loadingStatus),
          title: document.title,
          lang: document.documentElement.lang,
          text: document.body ? document.body.innerText.slice(0, 450) : ''
        };
        if (!inst || inst.loadingStatus !== 'Ready') return JSON.stringify({ ...base, ready: false });
        let layer = null;
        try { layer = inst.getLayer('${CACHE_LAYER}'); } catch (e) {}
        const value = layer && layer.__value ? layer.__value : {};
        return JSON.stringify({
          ...base,
          ready: true,
          layerEnabled: value.enable_i18n === true,
          layerSource: value.locale_source || null,
          layerDetails: layer && layer.details ? layer.details.reason : null
        });
      })()`);
      last = JSON.parse(raw);
      if (last.ready && last.text && last.text.length > 100) return last;
    } catch (error) { last = { error: error.message }; }
    await sleep(700);
  }
  throw new Error(`等待 ChatGPT 界面加载超时。最后状态：${JSON.stringify(last).slice(0, 800)}`);
}

function looksChinese(state) {
  const beginning = (state.text || '').slice(0, 600);
  // The in-window menu bar is native (not always part of webview body text), so
  // accept any two well-known Codex sidebar/settings words instead of requiring
  // the File menu label. document.documentElement.lang alone is not enough
  // because the locale provider sets it even when messages fall back to English.
  const words = ['文件', '新聊天', '插件', '项目', '更多', '设置', '常规', '语言'];
  return state.lang?.toLowerCase().startsWith('zh') && words.filter(word => beginning.includes(word)).length >= 2;
}

const applyExpression = `(() => {
  const instances = window.__STATSIG__ && window.__STATSIG__.instances ? Object.values(window.__STATSIG__.instances) : [];
  const inst = instances.find(i => i && typeof i.getLayer === 'function');
  if (!inst) throw new Error('未找到原版 Statsig 客户端');
  const da = inst.dataAdapter;
  if (!da || typeof da._getCacheKey !== 'function') throw new Error('此版本没有预期的 Statsig dataAdapter');
  const user = inst._user || {};
  const stableID = user.customIDs && user.customIDs.stableID;
  if (!stableID) throw new Error('当前用户没有 stableID，无法定位缓存');
  const cacheKey = da._getCacheKey(user);
  const stableKey = Object.keys(localStorage).find(key => {
    if (!key.startsWith('statsig.stable_id.')) return false;
    try { return JSON.parse(localStorage.getItem(key)) === stableID; } catch { return false; }
  });
  if (!stableKey) throw new Error('本地存储中找不到与当前用户匹配的 stableID');
  const metaKey = '${META_KEY}';
  const backupKey = '${CACHE_BACKUP_PREFIX}' + cacheKey;
  const before = localStorage.getItem(cacheKey);
  const parseEvaluation = raw => {
    try { const env = JSON.parse(raw); return JSON.parse(env.data); } catch { return null; }
  };
  const isSynthetic = raw => {
    const ev = raw ? parseEvaluation(raw) : null;
    const layer = ev && ev.layer_configs && ev.layer_configs['${CACHE_LAYER}'];
    return !!(layer && layer.rule_id === 'local-zh' && layer.value && layer.value.enable_i18n === true);
  };
  const existingEvaluation = before ? parseEvaluation(before) : null;
  const already = isSynthetic(before);
  let backup;
  if (localStorage.getItem(backupKey)) {
    backup = 'already-saved';
  } else if (already) {
    backup = 'existing-synthetic-no-original-cache';
  } else {
    localStorage.setItem(backupKey, JSON.stringify({ cache: before, meta: localStorage.getItem(metaKey), savedAt: Date.now() }));
    backup = before === null ? 'saved-empty-original' : 'saved-original-cache';
  }
  const now = Date.now();
  const params = { enable_i18n: true, locale_source: 'IDE' };
  const zhConfig = { name: '${CACHE_LAYER}', rule_id: 'local-zh', value: params, secondary_exposures: [] };
  // Re-applying this tool must not erase other local feature gates (for example
  // the Computer Use gates added by repair-computer-use-cache.mjs). Only merge
  // when the existing cache is this tool's own synthetic cache.
  const previous = already && existingEvaluation ? existingEvaluation : {};
  const evaluation = {
    ...previous,
    has_updates: true,
    time: now,
    feature_gates: previous.feature_gates || {},
    dynamic_configs: { ...(previous.dynamic_configs || {}), '${CACHE_LAYER}': zhConfig },
    layer_configs: { ...(previous.layer_configs || {}), '${CACHE_LAYER}': { ...zhConfig, group: 'local-zh' } },
    param_stores: previous.param_stores || {},
    sdk_flags: previous.sdk_flags || {},
    exposures: previous.exposures || {}
  };
  const envelope = { source: 'Network', data: JSON.stringify(evaluation), receivedAt: now, stableID };
  try { da._writeToCache(cacheKey, envelope); } catch (error) {
    localStorage.setItem(cacheKey, JSON.stringify(envelope));
  }
  const stored = JSON.parse(localStorage.getItem(cacheKey) || 'null');
  if (!stored || stored.stableID !== stableID || stored.data !== envelope.data) throw new Error('缓存写入后校验失败');
  return JSON.stringify({ cacheKey, stableID, backup, already, wrote: !already, evaluationTime: now });
})()`;

const restoreExpression = `(() => {
  const instances = window.__STATSIG__ && window.__STATSIG__.instances ? Object.values(window.__STATSIG__.instances) : [];
  const inst = instances.find(i => i && typeof i.getLayer === 'function');
  if (!inst) throw new Error('未找到原版 Statsig 客户端');
  const da = inst.dataAdapter;
  const user = inst._user || {};
  if (!user.customIDs || !user.customIDs.stableID) throw new Error('当前用户没有 stableID');
  if (!da || typeof da._getCacheKey !== 'function') throw new Error('此版本没有预期的 Statsig dataAdapter');
  const cacheKey = da._getCacheKey(user);
  const backupKey = '${CACHE_BACKUP_PREFIX}' + cacheKey;
  const metaKey = '${META_KEY}';
  const saved = localStorage.getItem(backupKey);
  if (saved) {
    const backup = JSON.parse(saved);
    if (backup.cache === null || backup.cache === undefined) localStorage.removeItem(cacheKey); else localStorage.setItem(cacheKey, backup.cache);
    if (backup.meta === null || backup.meta === undefined) localStorage.removeItem(metaKey); else localStorage.setItem(metaKey, backup.meta);
    localStorage.removeItem(backupKey);
    return JSON.stringify({ cacheKey, restored: 'original-cache', hadOriginalCache: backup.cache != null });
  }
  const raw = localStorage.getItem(cacheKey);
  let ev = null;
  try { ev = raw ? JSON.parse(JSON.parse(raw).data) : null; } catch {}
  const layer = ev && ev.layer_configs && ev.layer_configs['${CACHE_LAYER}'];
  const isSynthetic = !!(layer && layer.rule_id === 'local-zh' && layer.value && layer.value.enable_i18n === true);
  if (!isSynthetic) return JSON.stringify({ cacheKey, restored: 'none', note: '没有找到本工具写入的缓存，未改动任何数据' });
  localStorage.removeItem(cacheKey);
  try {
    const meta = JSON.parse(localStorage.getItem(metaKey) || '{}');
    delete meta[cacheKey];
    if (Object.keys(meta).length) localStorage.setItem(metaKey, JSON.stringify(meta)); else localStorage.removeItem(metaKey);
  } catch { localStorage.removeItem(metaKey); }
  return JSON.stringify({ cacheKey, restored: 'synthetic-entry-removed' });
})()`;

async function main() {
  const page = await waitForPageTarget();
  const cdp = new Cdp(page.webSocketDebuggerUrl);
  try {
    console.log('连接原版 ChatGPT，等待渲染进程就绪…');
    const before = await waitForReady(cdp);
    console.log(`操作前：页面 ${before.location}；界面中文=${looksChinese(before)}；enable_i18n=${before.layerEnabled}；来源=${before.layerDetails}`);
    const raw = await cdp.evaluate(command === 'apply' ? applyExpression : restoreExpression);
    const result = JSON.parse(raw);
    console.log('本地缓存操作：', JSON.stringify(result));
    if (command === 'restore' && result.restored === 'none') {
      console.log(result.note || '没有需要恢复的内容。');
      return;
    }
    console.log('重新加载原版页面以验证缓存生效…');
    await cdp.send('Page.reload', { ignoreCache: false });
  } finally {
    cdp.close();
  }

  // Reconnect while the reloaded page initializes. The app can take tens of seconds
  // on first launch; keep the debugger connection open until the UI is observable.
  let state;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try {
      const pageAgain = await waitForPageTarget();
      const probe = new Cdp(pageAgain.webSocketDebuggerUrl);
      try {
        state = await waitForReady(probe, 8000);
        if (command === 'apply' && looksChinese(state) && state.layerEnabled) break;
        if (command === 'restore') break;
      } finally { probe.close(); }
    } catch {}
    await sleep(1000);
  }
  if (!state) throw new Error('重新加载后等待界面超时，请查看 ChatGPT 窗口或重试。');
  console.log(`加载后：界面中文=${looksChinese(state)}；enable_i18n=${state.layerEnabled}；来源=${state.layerDetails}`);

  if (command === 'apply' && !looksChinese(state)) {
    throw new Error('缓存已写入，但界面尚未显示中文。请确认已先在原版设置中选择“简体中文”，并确认版本匹配。');
  }
  if (command === 'restore' && looksChinese(state)) {
    console.log('提示：缓存已恢复，但界面仍为中文；可能仍有其他配置或原有真实缓存生效。');
  } else if (command === 'restore') {
    console.log('已恢复原始缓存；原版界面也回到了修改前的英文状态。');
  } else {
    console.log('成功：原版界面已显示中文，而且启动时没有注入脚本。');
  }

  console.log('现在请从菜单彻底退出原版 ChatGPT，再从日常入口重新打开；重新打开时无需调试端口。');
}

main().catch(error => {
  console.error('失败：' + (error.stack || error.message || error));
  process.exitCode = 1;
});
