import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, scope, webSelection } from './draft.mjs';

const web = 'apps/web/src/pages/pos/TopBar.tsx';
const check = 'apps/web/src/pages/pos/SettingsE15.test.tsx';
const mobile = 'apps/mobile/src/ui/BrandMark.tsx';
const example = 'apps/web/e2e/scenarios/q-opening-presets.mjs';

test('web taslağı değişen testleri seçer', () => {
  assert.deepEqual(plan([['M', web], ['A', check]]), {profile:'web', tests:[check], files:[web,check]});
});

test('tarayıcı senaryosunu yüklemeden sözdizimini sınar', () => {
  assert.deepEqual(plan([['A', example]]), {profile:'syntax', tests:[example]});
});

test('mobil ekran için mobil kontrolleri seçer', () => {
  assert.equal(plan([['M', mobile]]).profile, 'mobile');
});

for (const [name, changes] of Object.entries({
  'boş liste': [],
  'web testi yok': [['M', web]],
  'iki uygulama': [['M', check], ['M', mobile]],
  'iş akışı': [['M', '.github/workflows/ci.yml']],
  'sunucu': [['M', check], ['M', 'apps/api/src/app.ts']],
  'bağımlılık': [['M', check], ['M', 'package-lock.json']],
  'mobil bağımlılık': [['A', mobile], ['M', 'apps/mobile/package-lock.json']],
  'kurulum': [['A', check], ['M', 'deploy/roofpos/deneme/kur.py']],
  'şema': [['M', 'apps/api/prisma/schema.prisma']],
  'fiyat': [['M', check], ['M', 'apps/web/src/lib/posPricing/money.ts']],
  'fiş': [['M', check], ['M', 'apps/web/src/lib/printRender/receipt-render.ts']],
  'ortak iletiler': [['M', check], ['M', 'apps/web/src/i18n/msg.ts']],
  'ortak kasa modeli': [['M', check], ['M', 'apps/web/src/pages/pos/offline/hub/sunucuModeli.ts']],
  'silme veya yeniden adlandırma': [['D', web], ['A', check]],
  'belirsiz yol': [['M', 'apps/web/src/name\n.test.ts']],
  'klasör geçişi': [['M', 'apps/web/src/../x.test.ts']],
  'tarayıcı yardımcısı': [['A', example], ['M', 'apps/web/e2e/lib/setup.mjs']],
  'çok sayıda test': Array.from({ length: 11 }, (_, i) => ['A', 'apps/web/src/' + i + '.test.ts']),
  'büyük paket': Array.from({ length: 61 }, (_, i) => ['A', 'apps/web/src/' + i + '.test.ts']),
})) test(name + ' tam kontrol gerektirir', () => assert.equal(plan(changes).profile, 'full'));

test('yalnız doğrulanmış taslaklar hızlı kontrol alır', t => {
  const dir = mkdtempSync(join(tmpdir(), 'roof-ci-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: 'team/repo', GITHUB_EVENT_PATH: join(dir, 'event.json') };
  const base = { ref: 'test/pos', sha: 'a' };
  const head = { repo: { full_name: 'team/repo' }, sha: 'b' };
  function run(action, patch = {}, name = 'pull_request') {
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({action, pull_request: {draft:true, base, head, ...patch}}));
    return scope({...env, GITHUB_EVENT_NAME:name}, (a, b) => {
      assert.equal(a, 'a');
      assert.equal(b, 'b');
      return [['M', check]];
    }).profile;
  }
  for (const action of ['opened', 'reopened', 'synchronize']) assert.equal(run(action), 'web');
  assert.equal(run('ready_for_review'), 'full');
  assert.equal(run('opened', {draft:false}), 'full');
  assert.equal(run('opened', {head:{...head, repo:{full_name:'fork/repo'}}}), 'full');
  assert.equal(run('synchronize', {base:{...base, ref:'main'}}), 'full');
  assert.equal(run('opened', {}, 'push'), 'full');
  assert.equal(run('opened', {base:null}), 'full');
});

test('sözlük, değişen test ve doğrudan kullanan testler bir kez seçilir', () => {
  const dict = 'src/i18n/i18n.test.ts';
  const current = 'src/pages/pos/SettingsE15.test.tsx';
  const other = 'src/pages/pos/extra.test.tsx';
  const selection = plan([['M',web],['M',check]]);
  const files = ['apps/web/' + other, check, 'apps/web/' + dict, 'apps/web/src/other.test.ts'];
  assert.deepEqual(webSelection(selection, files, () => "import { TopBar } from './TopBar'"), [dict,current,other]);
  assert.deepEqual(webSelection(plan([['M',check]]), [], () => ''), [dict,current]);
});

test('ek ilişkili test sayısı sınırlı, değişen testler korunur', () => {
  const candidates = Array.from({length:20}, (_, i) => 'apps/web/src/pages/' + i + '.test.ts');
  const selected = webSelection(plan([['M',web],['A',check]]), candidates, () => "import('./pos/TopBar.tsx')");
  assert.equal(selected.length, 7);
  assert.ok(selected.includes('src/pages/pos/SettingsE15.test.tsx'));
});
