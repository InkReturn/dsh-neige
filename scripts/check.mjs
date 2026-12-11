/**
 * 语法检查脚本：逐个对 Host、Client 源码与构建产物执行 node --check。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'index.js',
  'client.js',
  'scripts/build-client.mjs',
  'scripts/check.mjs',
  'src/contract.js',
  'src/ledger.js',
  'src/reducer.js',
  'src/cleanup.js',
  'src/context.js',
  'src/secretary.js',
  'src/notifier.js',
  'src/workers.js',
  'src/tools.js',
  'src/api.js',
  'src/client/styles.js',
  'src/client/api.js',
  'src/client/components.js',
  'src/client/pixel-layout.js',
  'src/client/pixel-renderer.js',
  'src/client/pixel-world.js',
  'src/client/views.js',
  'src/client/entry.js',
  'test/ledger.test.js',
  'test/runtime.test.js',
  'test/pixel-layout.test.js',
  'test/client-store.test.js',
  'test/sse-stream.test.js',
];

let checked = 0;
for (const rel of FILES) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    throw new Error(`Missing required file: ${rel}`);
  }
  execFileSync(process.execPath, ['--check', abs], { stdio: 'inherit' });
  checked += 1;
}
console.log(`Syntax check passed (${checked} files).`);
