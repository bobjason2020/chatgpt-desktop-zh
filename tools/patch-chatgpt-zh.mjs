#!/usr/bin/env node
// Force ChatGPT/Codex Desktop (OpenAI.Codex) to load its bundled Simplified Chinese locale.
// Tested against OpenAI.Codex 26.1212.4238.0 on Windows.
//
// Commands:
//   node patch-chatgpt-zh.mjs verify    <webview.asar> [--exe <ChatGPT.exe>]
//   node patch-chatgpt-zh.mjs apply     <webview.asar> [--exe <ChatGPT.exe>] [--backup-dir <dir>]
//   node patch-chatgpt-zh.mjs sync-exe  <webview.asar> [--exe <ChatGPT.exe>] [--backup-exe <file>]
//   node patch-chatgpt-zh.mjs restore   <webview.asar> [--exe <ChatGPT.exe>] [--backup-dir <dir>]
//
// Background: the webview gates localized messages behind a remote Statsig value
// "enable_i18n" whose local default is false. In the LocaleProvider, `L` is the
// gate. Changing one byte in "let L=t,U=" from t to 1 forces the gate on, without
// changing the bundle length. Electron validates both (a) the ASAR header SHA-256
// embedded in ChatGPT.exe and (b) per-file SHA-256 values stored in that header,
// so both layers of integrity metadata are updated to stay consistent.
//
// Run only against the copied, user-writable app directory. The original MSIX
// installation under WindowsApps should not be modified. Quit ChatGPT before apply.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [command, ...rawArgs] = process.argv.slice(2);
if (!command) {
  console.error('Usage: node patch-chatgpt-zh.mjs <verify|apply|sync-exe|restore> <webview.asar> [options]');
  process.exit(2);
}
const positional = [];
const options = {};
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a.startsWith('--')) {
    const key = a.slice(2);
    if (i + 1 >= rawArgs.length) throw new Error(`Missing value for ${a}`);
    options[key] = rawArgs[++i];
  } else positional.push(a);
}
const archivePath = positional[0];
if (!archivePath) throw new Error('Missing path to webview.asar');
const appDir = path.resolve(path.dirname(archivePath), '..');
const exePath = path.resolve(options.exe || path.join(appDir, 'ChatGPT.exe'));
const backupDir = path.resolve(options['backup-dir'] || path.join(appDir, '..', 'backup'));

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function parseArchive() {
  const buf = fs.readFileSync(archivePath);
  if (buf.length < 16 || buf.readUInt32LE(0) !== 4) throw new Error('Not a standard ASAR archive');
  const headerSize = buf.readUInt32LE(4);
  const jsonSize = buf.readUInt32LE(12);
  const header = JSON.parse(buf.toString('utf8', 16, 16 + jsonSize));
  const dataBase = 8 + headerSize;
  if (jsonSize <= 0 || dataBase > buf.length) throw new Error('Invalid ASAR header');
  return { buf, header, headerSize, jsonSize, dataBase };
}

function headerDigest(buf) {
  const jsonSize = buf.readUInt32LE(12);
  return sha256(buf.subarray(16, 16 + jsonSize));
}

// The list is embedded near the end of the Electron launcher by @electron/asar:
// [{"file":"resources\\app.asar","alg":"SHA256","value":"..."},
//  {"file":"resources\\webview.asar","alg":"SHA256","value":"..."}]
function embeddedDigest(buf) {
  const prefix = Buffer.from('"file":"resources\\\\webview.asar","alg":"SHA256","value":"', 'latin1');
  const at = buf.indexOf(prefix);
  if (at < 0) throw new Error('Could not find the embedded webview.asar digest in ' + exePath);
  if (buf.indexOf(prefix, at + 1) >= 0) throw new Error('Found more than one embedded webview.asar digest in ' + exePath);
  const valueStart = at + prefix.length;
  const value = buf.toString('ascii', valueStart, valueStart + 64);
  if (!/^[0-9a-f]{64}$/.test(value) || buf[valueStart + 64] !== 0x22) throw new Error('Unexpected embedded digest format');
  return { value, valueStart, manifestStart: at };
}

const GATE_UNPATCHED = 'let L=t,U=';
const GATE_PATCHED = 'let L=1,U=';

function findGate(archive) {
  const candidates = [];
  function walk(node, prefix = '') {
    for (const [name, child] of Object.entries(node.files || {})) {
      const full = prefix ? `${prefix}/${name}` : name;
      if (child.files) { walk(child, full); continue; }
      if (child.unpacked || !child.size || !child.integrity) continue;
      const start = archive.dataBase + Number(child.offset);
      const data = archive.buf.subarray(start, start + child.size);
      const text = data.toString('utf8');
      if (!text.includes('enable_i18n')) continue;
      candidates.push({ full, child, start, data, text });
    }
  }
  walk(archive.header);
  const hits = [];
  for (const c of candidates) {
    for (const marker of [GATE_UNPATCHED, GATE_PATCHED]) {
      let at = 0;
      while ((at = c.text.indexOf(marker, at)) >= 0) { hits.push({ c, at, marker }); at++; }
    }
  }
  if (hits.length !== 1) throw new Error(`Expected exactly one LocaleProvider gate, found ${hits.length}`);
  const hit = hits[0];
  const around = hit.c.text.slice(Math.max(0, hit.at - 260), hit.at + 260);
  if (!around.includes('enable_i18n') || !around.includes('locale_source')) throw new Error('Matched code is not the expected LocaleProvider gate; refusing to patch');
  return hit;
}

function verifyEntry(entry, buf, dataBase) {
  const start = dataBase + Number(entry.offset);
  const data = buf.subarray(start, start + entry.size);
  if (!entry.integrity) return { ok: false, reason: 'no integrity metadata' };
  const actual = sha256(data);
  const blocksOk = entry.integrity.blocks.length === Math.ceil(entry.size / entry.integrity.blockSize) &&
    entry.integrity.blocks.every((h, i) => sha256(data.subarray(i * entry.integrity.blockSize, (i + 1) * entry.integrity.blockSize)) === h);
  return { ok: actual === entry.integrity.hash && blocksOk, actual, declared: entry.integrity.hash, blocksOk };
}

function ensureDir(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); }

function verify() {
  const archive = parseArchive();
  const hit = findGate(archive);
  const v = verifyEntry(hit.c.child, archive.buf, archive.dataBase);
  console.log('gate:', hit.marker);
  console.log('entry:', hit.c.full);
  console.log('per-file integrity:', v.ok ? 'OK' : 'FAIL', `declared=${v.declared} actual=${v.actual} blocksOK=${v.blocksOk}`);
  const hd = headerDigest(archive.buf);
  const exeBuf = fs.readFileSync(exePath);
  const emb = embeddedDigest(exeBuf);
  console.log('header SHA-256:', hd);
  console.log('launcher embedded digest:', emb.value, 'offset', emb.valueStart);
  console.log('launcher integrity:', hd === emb.value ? 'OK' : 'MISMATCH');
  console.log('patched gate:', hit.marker === GATE_PATCHED ? 'YES' : 'NO');
  if (!v.ok || hd !== emb.value || hit.marker !== GATE_PATCHED) process.exitCode = 1;
}

function applyAll() {
  const archive = parseArchive();
  const hit = findGate(archive);
  if (hit.marker !== GATE_UNPATCHED) throw new Error('Archive gate is already patched. Use verify, or restore the backup before applying again.');
  if (!verifyEntry(hit.c.child, archive.buf, archive.dataBase).ok) throw new Error('Original ASAR entry integrity is invalid');
  const exeBuf = fs.readFileSync(exePath);
  const emb = embeddedDigest(exeBuf);
  const oldHeaderDigest = headerDigest(archive.buf);
  if (emb.value !== oldHeaderDigest) throw new Error(`Original launcher digest does not match archive header (${emb.value} vs ${oldHeaderDigest}). Use an untouched copy or restore first.`);

  // Verify backups before making any edits.
  const archiveBackup = path.join(backupDir, 'webview.asar.orig');
  const exeBackup = path.join(backupDir, 'ChatGPT.exe.orig');
  ensureDir(archiveBackup); ensureDir(exeBackup);
  if (fs.existsSync(archiveBackup)) {
    if (sha256(fs.readFileSync(archiveBackup)) !== sha256(archive.buf)) throw new Error('Existing archive backup differs: ' + archiveBackup);
  } else fs.copyFileSync(archivePath, archiveBackup);
  if (fs.existsSync(exeBackup)) {
    if (sha256(fs.readFileSync(exeBackup)) !== sha256(exeBuf)) throw new Error('Existing launcher backup differs: ' + exeBackup);
  } else fs.copyFileSync(exePath, exeBackup);
  console.log('Original backups verified:', backupDir);

  // 1) Flip only the t -> 1 byte in the already integrity-checked bundle.
  const abs = hit.c.start + hit.at;
  archive.buf[abs + 6] = '1'.charCodeAt(0);
  if (archive.buf.toString('utf8', abs, abs + GATE_PATCHED.length) !== GATE_PATCHED) throw new Error('Gate write verification failed');

  // 2) Update the affected file's whole-file hash and block hash in the ASAR header.
  const newData = archive.buf.subarray(hit.c.start, hit.c.start + hit.c.child.size);
  const blockIndex = Math.floor(hit.at / hit.c.child.integrity.blockSize);
  const newFileHash = sha256(newData);
  const newBlockHash = sha256(newData.subarray(blockIndex * hit.c.child.integrity.blockSize, (blockIndex + 1) * hit.c.child.integrity.blockSize));
  hit.c.child.integrity.hash = newFileHash;
  hit.c.child.integrity.blocks[blockIndex] = newBlockHash;
  const newHeader = Buffer.from(JSON.stringify(archive.header), 'utf8');
  if (newHeader.length !== archive.jsonSize) throw new Error(`Header length changed (${newHeader.length} vs ${archive.jsonSize})`);
  archive.buf.write(newHeader.toString('utf8'), 16, 'utf8');
  if (!verifyEntry(hit.c.child, archive.buf, archive.dataBase).ok) throw new Error('Integrity verification after patch failed');
  const newHeaderDigest = headerDigest(archive.buf);
  if (newHeaderDigest === oldHeaderDigest) throw new Error('Header digest unexpectedly unchanged');

  // 3) Update the header digest in Electron's embedded ASAR integrity manifest.
  if (exeBuf.toString('ascii', emb.valueStart, emb.valueStart + 64) !== emb.value) throw new Error('Embedded digest offset no longer valid');
  exeBuf.write(newHeaderDigest, emb.valueStart, 64, 'ascii');
  if (embeddedDigest(exeBuf).value !== newHeaderDigest) throw new Error('Launcher manifest write verification failed');

  fs.writeFileSync(archivePath, archive.buf);
  fs.writeFileSync(exePath, exeBuf);
  writeReport(archive, hit, archivePath, exePath, exeBackup, oldHeaderDigest, newHeaderDigest, newFileHash, newBlockHash, blockIndex);
  console.log('Patched archive:', archivePath);
  console.log('Patched launcher:', exePath);
  console.log('Patched gate:', hit.c.full, 'byte', abs + 6, 't -> 1');
  console.log('Old header SHA-256:', oldHeaderDigest);
  console.log('New header SHA-256:', newHeaderDigest);
  console.log('New file SHA-256:', newFileHash);
  console.log('New block', blockIndex, 'SHA-256:', newBlockHash);
}

// Recover a half-applied state (archive patched, launcher manifest not yet updated).
function syncExe() {
  const archive = parseArchive();
  const hit = findGate(archive);
  const newDigest = headerDigest(archive.buf);
  const exeBuf = fs.readFileSync(exePath);
  const emb = embeddedDigest(exeBuf);
  if (emb.value === newDigest) { console.log('Launcher is already in sync.'); return; }
  const backupExe = path.resolve(options['backup-exe'] || path.join(backupDir, 'ChatGPT.exe.orig'));
  ensureDir(backupExe);
  if (fs.existsSync(backupExe)) {
    if (sha256(fs.readFileSync(backupExe)) !== sha256(exeBuf)) throw new Error('Existing launcher backup differs: ' + backupExe);
  } else fs.copyFileSync(exePath, backupExe);
  const oldDigest = emb.value;
  exeBuf.write(newDigest, emb.valueStart, 64, 'ascii');
  if (embeddedDigest(exeBuf).value !== newDigest) throw new Error('Launcher manifest write verification failed');
  fs.writeFileSync(exePath, exeBuf);
  const report = { syncedAt: new Date().toISOString(), archive: archivePath, launcher: exePath, launcherBackup: backupExe, oldHeaderDigest: oldDigest, newHeaderDigest: newDigest, oldManifestOffset: emb.manifestStart, oldDigestOffset: emb.valueStart, gate: hit.marker };
  const reportPath = path.resolve(path.dirname(archivePath), '..', '..', 'chatgpt-zh-patch.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Updated launcher embedded digest:', oldDigest, '->', newDigest);
  console.log('Backup:', backupExe);
}

function writeReport(archive, hit, archivePathArg, exePathArg, exeBackup, oldHeaderDigest, newHeaderDigest, newFileHash, newBlockHash, blockIndex) {
  const report = {
    patchedAt: new Date().toISOString(),
    archive: archivePathArg,
    launcher: exePathArg,
    launcherBackup: exeBackup,
    appVersion: 'OpenAI.Codex 26.1212.4238.0',
    archiveBytes: archive.buf.length,
    entry: hit.c.full,
    gateRelativeOffset: hit.at,
    changedByteInArchive: hit.c.start + hit.at + 6,
    change: 'LocaleProvider gate: let L=t -> let L=1 (forces enable_i18n on)',
    oldHeaderSha256: oldHeaderDigest,
    newHeaderSha256: newHeaderDigest,
    fileSha256: newFileHash,
    blockIndex,
    blockHash: newBlockHash,
  };
  const reportPath = path.resolve(path.dirname(archivePathArg), '..', '..', 'chatgpt-zh-patch.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report:', reportPath);
}

function restore() {
  const archiveBackup = path.join(backupDir, 'webview.asar.orig');
  const exeBackup = path.join(backupDir, 'ChatGPT.exe.orig');
  for (const f of [archiveBackup, exeBackup]) if (!fs.existsSync(f)) throw new Error('Backup not found: ' + f);
  fs.copyFileSync(archiveBackup, archivePath);
  fs.copyFileSync(exeBackup, exePath);
  console.log('Restored archive from', archiveBackup);
  console.log('Restored launcher from', exeBackup);
}

if (command === 'apply') applyAll();
else if (command === 'sync-exe') syncExe();
else if (command === 'restore') restore();
else if (command === 'verify') verify();
else throw new Error('Unknown command: ' + command);
