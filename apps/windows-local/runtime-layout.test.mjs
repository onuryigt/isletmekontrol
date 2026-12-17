import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ensureEngine, missingRuntime } from './runtime-layout.mjs';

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

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'Kasa Motor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'schema-engine.exe');
  const bytes = Buffer.from('motor 1.0');
  const expected = createHash('sha256').update(bytes).digest('hex');
  return { target, bytes, expected };
}

test('replaces a truncated engine, clears interrupted staging and restarts offline', async t => {
  const { target, bytes, expected } = fixture(t);
  writeFileSync(target, 'mot');
  writeFileSync(target + '.part-bbbb0000-0000-0000-0000-000000000000', 'moto');
  assert.equal(await ensureEngine(target, expected, async () => bytes), target);
  assert.deepEqual(readFileSync(target), bytes);
  assert.deepEqual(readdirSync(dirname(target)), ['schema-engine.exe']);
  assert.equal(await ensureEngine(target, expected, () => assert.fail('unexpected download')), target);
});

test('never publishes invalid bytes and retries after download failure', async t => {
  const { target, bytes, expected } = fixture(t);
  await assert.rejects(ensureEngine(target, expected, async () => Buffer.from('wrong')), /doğrulanamadı/);
  assert.equal(existsSync(target), false);
  writeFileSync(target, 'mot');
  await assert.rejects(ensureEngine(target, expected, async () => { throw Error('offline'); }), /offline/);
  await assert.rejects(ensureEngine(target, expected, async () => Buffer.from('wrong')), /doğrulanamadı/);
  assert.equal(readFileSync(target, 'utf8'), 'mot');
  assert.deepEqual(readdirSync(dirname(target)), ['schema-engine.exe']);
  await ensureEngine(target, expected, async () => bytes);
  assert.deepEqual(readFileSync(target), bytes);
});

test('cleans up staged bytes when publication fails', async t => {
  const { target, bytes, expected } = fixture(t);
  await assert.rejects(ensureEngine(target, expected, async () => {
    mkdirSync(target);
    return bytes;
  }), { code: /^(EISDIR|EPERM|EACCES|ENOTDIR)$/ });
  assert.deepEqual(readdirSync(dirname(target)), ['schema-engine.exe']);
  assert.deepEqual(readdirSync(target), []);
});
