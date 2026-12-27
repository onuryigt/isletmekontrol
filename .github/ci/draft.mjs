import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Fiyat hesabı, fiş çizimi ve iletileri API ile birebir kalmalı.
// Kopyaları eşitleyen komutlar apps/web/scripts/sync-*.mjs altında.
const shared = [
  'apps/web/src/lib/posPricing/',
  'apps/web/src/lib/printRender/',
  'apps/web/src/i18n/msg.ts',
  'apps/web/src/api/',
  'apps/web/src/pages/pos/offline/hub/',
  'apps/web/src/pages/pos/kesintiTutari.test.ts',
];

export function plan(changes) {
  const full = { profile: 'full', tests: [] };
  // Büyük değişiklikte tek çalıştırıcıya çok sayıda test yükleme.
  if (!changes.length || changes.length > 60) return full;
  if (!changes.every(([action, path]) => ['A', 'M'].includes(action) &&
    /^[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..'))) return full;
  const files = changes.map(([, path]) => path);
  if (files.every(path => /^apps\/web\/e2e\/scenarios\/[\w-]+\.mjs$/.test(path))) {
    return { profile: 'syntax', tests: files };
  }
  if (files.every(path => /^apps\/mobile\/(src|__tests__)\/.+\.tsx?$/.test(path))) {
    return { profile: 'mobile', tests: [] };
  }
  if (!files.every(path => /^apps\/web\/src\/.+\.(tsx?|css)$/.test(path))) return full;
  if (files.some(path => shared.some(prefix => path.startsWith(prefix)))) return full;
  const tests = files.filter(path => /\.test\.tsx?$/.test(path));
  return tests.length && tests.length <= 10 ? { profile: 'web', tests, files } : full;
}

function readDiff(base, head) {
  // GitHub'ın geçici birleşimi ile hedefi karşılaştır. Son commit tek başına yeterli değil.
  // Eski yolun da görünmesi için ad değişimi silme ve ekleme olarak alınır.
  const git = (...args) => execFileSync('git', args, {encoding:'utf8', maxBuffer: 1048576});
  if (git('rev-list', '--parents', '-1', 'HEAD').trim().split(' ').slice(1).join(' ') !== base + ' ' + head)
    return [];
  const tokens = git('diff', '--name-status', '--no-renames', '-z', 'HEAD^1', 'HEAD', '--').split('\0');
  if (tokens.pop() !== '' || tokens.length % 2) return [];
  const changes = [];
  for (let i = 0; i < tokens.length; i += 2) changes.push([tokens[i], tokens[i+1]]);
  return changes;
}

// Sadece depo içindeki test/pos taslakları. Hazır PR ve push her zaman tam denetim alır.
export function scope(env, readChanges = readDiff) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return plan([]);
  try {
    const { action, pull_request: pr } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (!['opened', 'synchronize', 'reopened'].includes(action) ||
        pr?.draft !== true || pr?.base?.ref !== 'test/pos' ||
        !env.GITHUB_REPOSITORY || pr?.head?.repo?.full_name !== env.GITHUB_REPOSITORY ||
        !pr?.base?.sha || !pr?.head?.sha) return plan([]);
    return plan(readChanges(pr.base.sha, pr.head.sha));
  } catch {
    console.warn('Dosya listesi doğrulanamadı. Tüm denetimler çalışacak.');
    return plan([]);
  }
}

const dictionary = 'src/i18n/i18n.test.ts';

// Tüm uygulama grafiğini taramak yüzlerce dolaylı test seçebiliyor.
// Taslakta doğrudan içe aktaran en fazla beş ek test, hazır PR'da tam CI.
export function webSelection({files, tests}, candidates, read) {
  const web = file => relative('apps/web', file);
  const selected = new Set([dictionary, ...tests.map(web)]);
  const sources = new Set(files.filter(file => !tests.includes(file))
    .map(file => resolve(file).replace(/\.tsx?$/, '')));
  if (!sources.size) return [...selected];
  const limit = selected.size + 5;
  for (const file of candidates) {
    if (!/^apps\/web\/src\/[\w./-]+\.test\.tsx?$/.test(file) || selected.has(web(file))) continue;
    const refs = read(file).matchAll(/['"](\.{1,2}\/[\w./-]+)['"]/g);
    for (const [, spec] of refs) {
      const target = resolve(dirname(file), spec).replace(/\.([jt]sx?)$/, '');
      if (!sources.has(target) && !sources.has(target + '/index')) continue;
      selected.add(web(file));
      break;
    }
    if (selected.size === limit) break;
  }
  return [...selected];
}

export function webTests(selection) {
  const candidates = execFileSync('git', ['ls-files', '-z', '--', 'apps/web/src'], {encoding:'utf8'}).split('\0');
  return webSelection(selection, candidates, file => readFileSync(file, 'utf8'));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const selection = scope(process.env);
  let { profile, tests } = selection;
  if (profile === 'web') {
    try {
      tests = webTests(selection);
    } catch {
      console.warn('İlişkili test listesi okunamadı, tam denetim seçildi.');
      profile = 'full';
      tests = [];
    }
  }
  if (profile === 'full') {
    execFileSync('node', ['apps/web/scripts/sync-pricing.mjs', '--check'], { stdio: 'inherit' });
  }
  console.log('CI:', profile, ...tests);
  if (profile === 'syntax') {
    for (const name of tests) execFileSync('node', ['--check', name], { stdio: 'inherit' });
  }
  if (profile === 'web') {
    execFileSync('npm', ['ci', '--workspace', 'apps/web', '--no-audit', '--no-fund'], { stdio: 'inherit' });
    execFileSync('timeout', ['--kill-after=10s', '240s', 'npm', 'test', '-w', 'apps/web', '--', ...tests], { stdio: 'inherit' });
    execFileSync('npm', ['run', 'typecheck', '-w', 'apps/web'], { stdio: 'inherit' });
  }
  appendFileSync(process.env.GITHUB_OUTPUT, 'profile=' + profile + '\n');
  const info = profile === 'full'
    ? 'Tam denetim'
    : 'Taslak ön kontrolü (' + profile + '). Birleştirmeden önce incelemeye açıp tam CI sonucunu doğrulayın.';
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, info + '\n');
}
