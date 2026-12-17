import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, lstatSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

// npm ci can succeed without an optional native package. Vite imports these
// even in preview mode. Check before initdb creates the one-time Firma cluster.
const pg = '.kasa/node_modules/@embedded-postgres/windows-x64/native';
const required = [
  ...['initdb.exe', 'pg_ctl.exe', 'postgres.exe'].map(name => pg + '/bin/' + name),
  pg + '/share/postgres.bki',
  pg + '/share/postgresql.conf.sample',
  'node_modules/pg/lib/index.js',
  'node_modules/prisma/build/index.js',
  'node_modules/@prisma/client/default.js',
  'node_modules/.prisma/client/index.js',
  'node_modules/@esbuild/win32-x64/esbuild.exe',
  'node_modules/@rollup/rollup-win32-x64-msvc/rollup.win32-x64-msvc.node',
  'node_modules/vite/dist/node/index.js',
  'node_modules/@vitejs/plugin-react/dist/index.js',
];

export function missingRuntime(root) {
  return required.filter(path => {
    const file = statSync(resolve(root, path), { throwIfNoEntry: false });
    return !file?.isFile() || !file.size;
  });
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Launch.cs holds the exclusive installation lock for the selected mode.
// Keep partial writes beside the destination so rename never crosses volumes.
export async function ensureEngine(target, expected, download) {
  const prefix = basename(target) + '.part-';
  for (const name of readdirSync(dirname(target))) {
    if (name.startsWith(prefix) && /^[a-f0-9-]{36}$/.test(name.slice(prefix.length)))
      rmSync(resolve(dirname(target), name), { force: true });
  }
  const partial = target + '.part-' + randomUUID();
  const current = lstatSync(target, { throwIfNoEntry: false });
  if (current && !current.isFile()) throw Error('Veritabanı motorunun dosya yolu geçersiz.');
  if (current && current.size <= 40 * 1024 * 1024 && sha256(readFileSync(target)) === expected) return target;

  const bytes = await download();
  if (sha256(bytes) !== expected) throw Error('Veritabanı motoru doğrulanamadı.');
  try {
    writeFileSync(partial, bytes, { flag: 'wx', flush: true });
    if (sha256(readFileSync(partial)) !== expected) throw Error('Veritabanı motoru doğrulanamadı.');
    renameSync(partial, target);
    return target;
  } finally {
    rmSync(partial, { force: true });
  }
}
