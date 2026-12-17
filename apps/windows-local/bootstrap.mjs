import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { missingRuntime } from './runtime-layout.mjs';
import { gunzipSync } from 'node:zlib';

const mode = process.argv[2];
if (process.platform !== 'win32' || process.arch !== 'x64' || !['Firma','Kasa'].includes(mode) ||
    !process.env.LOCALAPPDATA || !process.cwd().toLowerCase().startsWith(resolve(process.env.LOCALAPPDATA, 'IKDeneme').toLowerCase() + '\\'))
  throw Error('Kasa.exe veya Firma.exe ile başlatın.');

const pg = '@embedded-postgres/windows-x64';
const version = '16.16.0-beta.19';
const origin = 'https://binaries.prisma.sh/all_commits/c2990dca591cba766e3b7ef5d9e8a84796e47ab7/windows/';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function engine(name, expected) {
  const target = resolve('.kasa', name);
  if (!existsSync(target)) {
    const res = await fetch(origin + name + '.gz', { signal: AbortSignal.timeout(120000), redirect:'error' });
    if (res.status !== 200) throw Error('Veritabanı motoru indirilemedi.');
    const bytes = gunzipSync(new Uint8Array(await res.arrayBuffer()), { maxOutputLength: 40 * 1024 * 1024 });
    if (hash(bytes) !== expected) throw Error('Veritabanı motoru doğrulanamadı.');
    writeFileSync(target, bytes, { flag: 'wx' });
  }
  if (hash(readFileSync(target)) !== expected) throw Error('Veritabanı motoru doğrulanamadı.');
  return target;
}
const run = (args, cwd) => execFileSync(process.execPath, args, { cwd, stdio:'inherit' });
function install(cwd) {
  run([resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), 'ci', '--ignore-scripts', '--no-bin-links',
    '--include=dev', '--include=optional', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/'], cwd);
}
mkdirSync('.kasa',{ recursive:true });
process.env.PRISMA_SCHEMA_ENGINE_BINARY = await engine('schema-engine.exe','f2b48e3ce8de8712c9dce6c71f952bec383fa472830b91bca8e64b4b51bf0dd7');
process.env.PRISMA_QUERY_ENGINE_LIBRARY = await engine('query_engine.dll.node','263946105f428384d2318dc3241b85b1c3dd98fbb1bfac62d3e81f513ab35897');
if (!existsSync('.kasa/kuruldu') || missingRuntime(process.cwd()).length) {
  console.log('Doğrulanmış paketler ve yerel veritabanı hazırlanıyor. İlk açılış birkaç dakika sürebilir.');
  const dependencies = { [pg]:version };
  const spec = { name:'windows-local-practice', version:'1.0.0', private:true, dependencies };
  const binary = {
    version, resolved:'https://registry.npmjs.org/@embedded-postgres/windows-x64/-/windows-x64-' + version + '.tgz',
    integrity:'sha512-gZaGX69jDQLBTVfw0NjgmsJvMVSkdaS24z/jXRgfpQX4oiQ2KGIGsxEpAleCGGYC7ZxWEZcAo7yGHhE0IXGQhg==',
    cpu:['x64'],os:['win32'],
  };
  writeFileSync('.kasa/package.json', JSON.stringify(spec));
  writeFileSync('.kasa/package-lock.json', JSON.stringify({lockfileVersion:3, packages:{'':spec, ['node_modules/' + pg]:binary}}));
  install(resolve('.kasa'));
  install(process.cwd());
  run([resolve('node_modules/prisma/build/index.js'), 'generate'], resolve('apps/api'));
  const missing = missingRuntime(process.cwd());
  if (missing.length) throw Error('Yerel kurulum eksik. Kurulum penceresini yeniden açın. Eksik dosya: ' + missing[0]);
  writeFileSync('.kasa/kuruldu', 'ok');
}
Object.assign(process.env, { POS_DEMO:'local', POS_MAC_DEMO:'1', NODE_ENV:'development' });
process.argv = [process.execPath, resolve('scripts/pos-mac.mjs'), ...(mode === 'Firma' ? ['--firma'] : [])];
await import('../../scripts/pos-mac.mjs');
