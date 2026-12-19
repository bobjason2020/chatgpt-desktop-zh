#!/usr/bin/env node
// Backward-compatible entry point. The unified manager supports optional
// Chinese UI and Computer Use independently; this alias keeps older commands
// working by enabling Computer Use without turning off an existing Chinese layer.
import { run } from './codex-local-features.mjs';

const args = process.argv.slice(2);
const code = await run(args.includes('--help') || args.includes('-h') ? ['--help'] : ['apply', '--computer-use', ...args]);
process.exitCode = code;
