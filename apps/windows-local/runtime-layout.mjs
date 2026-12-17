import { statSync } from 'node:fs';
import { resolve } from 'node:path';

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
