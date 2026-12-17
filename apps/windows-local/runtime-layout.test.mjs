import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { missingRuntime } from './runtime-layout.mjs';

test('a cached marker cannot hide missing PostgreSQL, Prisma or native Vite files', t => {
  const root = mkdtempSync(join(tmpdir(), 'Kasa Deneme-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.kasa'));
  writeFileSync(join(root, '.kasa/kuruldu'), 'ok');
  const missing = missingRuntime(root);
  assert.ok(missing.includes('.kasa/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe'));
  assert.ok(missing.includes('node_modules/.prisma/client/index.js'));
  const esbuild = 'node_modules/@esbuild/win32-x64/esbuild.exe';
  assert.ok(missing.includes(esbuild));
  for (const path of missing) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), path === esbuild ? '' : 'fixture');
  }
  assert.deepEqual(missingRuntime(root), [esbuild]);
  writeFileSync(join(root, esbuild), 'fixture');
  assert.deepEqual(missingRuntime(root), []);
});
