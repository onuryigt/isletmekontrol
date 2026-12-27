// PR birleşim kopyasındaki gerçek farkı kullan. Belirsiz seçim tam koşuya döner.
import { execFileSync, spawnSync } from 'node:child_process';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();

export function changes(env, read = git) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request' || !/^refs\/pull\/\d+\/merge$/.test(env.GITHUB_REF) ||
      ['365', '393'].includes(env.GITHUB_REF.split('/')[2])) return null;
  const { BASE_SHA, HEAD_SHA } = env;
  if (![BASE_SHA, HEAD_SHA].every(s => /^[0-9a-f]{40}$/.test(s))) return null;
  if (read('show', '-s', '--format=%P', 'HEAD') !== BASE_SHA + ' ' + HEAD_SHA) return null;
  const diff = read('diff', '--name-status', '--no-renames', '-z', BASE_SHA, 'HEAD', '--');
  const parts = diff.split('\0');
  if (parts.pop() !== '' || !parts.length || parts.length % 2) return null;
  const files = [];
  for (let i = 0; i < parts.length; i += 2) {
    const file = parts[i + 1];
    // Ortak bileşen, izin, oturum, yardımcılar, taşınan veya silinen dosya dahil değil.
    if (!['A', 'M'].includes(parts[i]) ||
        !/^apps\/web\/src\/pages\/[\w/.-]+\.tsx?$/.test(file) ||
        /(?:access|auth|permission|session|role|testkit|fixture|helper|mock|common|shared|context|guard|provider|stub|\.d\.ts$)/i.test(file)) return null;
    files.push(file.slice('apps/web/'.length));
  }
  return files;
}

const mandatory = /(?:\/pos\/|\/finance\/|\/loyalty\/|billing|sales|payment|receipt|checkout|refund|cash|print|fiscal|drawer|discount|kasa|odeme|iade|tahsil|fatura|yazici|fi[sş])/i;
const anchors = [
  'src/pages/pos/payment/TwoTillReloadGaps.test.tsx',
  'src/pages/pos/payment/RefundDialog.test.tsx',
  'src/pages/pos/offline/localPrint.test.ts',
  'src/pages/pos/PosD1a.test.tsx',
];

export function select(all, related) {
  if (!related.length || !anchors.every(file => all.includes(file))) return null;
  const selected = new Set(related);
  return all.filter(file => mandatory.test(file) || selected.has(file)).sort();
}

export async function discover(files, shard) {
  const { createVitest, BaseSequencer } = await import('vitest/node');
  const ctx = await createVitest('test', { root, shard, watch: false, related: files.map(file => resolve(root, file)) });
  const names = specs => specs.map(spec => relative(root, spec.moduleId));
  try {
    // Önce normal tam koşunun sınırlarını belirle. Bir makine tam teste
    // dönerse diğer parçaların dosyaları kaymaz, hiçbir test arada kalmaz.
    const specs = await ctx.globTestSpecifications();
    const all = names(specs);
    const part = names(await new BaseSequencer(ctx).shard(specs));
    const related = names(await ctx.getRelevantTestSpecifications());
    const selected = select(all, related);
    console.log('Ekran test dosyaları', { toplam: all.length, ilgili: related.length, seçilen: selected?.length ?? all.length });
    if (!selected) return null;
    const include = new Set(selected);
    const tests = part.filter(file => include.has(file));
    return tests.length ? tests : null;
  } finally {
    await ctx.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const shard = process.argv[2];
  if (!/^[1-6]\/6$/.test(shard)) throw new Error('Geçersiz test parçası');
  let files;
  try {
    const changed = changes(process.env);
    if (changed) files = await discover(changed, shard);
  } catch (error) {
    console.warn('Test seçimi yapılamadı', error.message);
  }
  if (!files) console.log('Tüm ekran testleri çalışacak.');
  const result = spawnSync('npm', ['test', '--', ...(files ?? ['--shard=' + shard])], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
