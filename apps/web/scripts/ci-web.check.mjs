import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changes, select } from './ci-web.mjs';

const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/400/merge', BASE_SHA: 'a'.repeat(40), HEAD_SHA: 'b'.repeat(40) };
const file = 'src/pages/pos/TopBar.tsx';
const diff = (data, parents = env.BASE_SHA + ' ' + env.HEAD_SHA) => command => command === 'show' ? parents : data;
const one = 'M\0apps/web/' + file + '\0';

test('yalnız doğrulanmış birleşim kopyasındaki ekleme ve değişiklikler seçilir', () => {
  assert.deepEqual(changes(env, diff(one + 'A\0apps/web/src/pages/pos/TopBar.test.tsx\0')), [file, 'src/pages/pos/TopBar.test.tsx']);
  assert.equal(changes(env, diff(one, env.BASE_SHA)), null);
  assert.equal(changes({ ...env, BASE_SHA: '' }, diff(one)), null);
});
test('yayın, eski düzen ve birleşim dışındaki sürümler tam koşar', () => {
  for (const ref of ['refs/heads/main', 'refs/heads/test/pos', 'refs/pull/365/merge', 'refs/pull/393/merge', 'refs/pull/400/head']) {
    assert.equal(changes({ ...env, GITHUB_REF: ref }, diff(one)), null);
  }
  assert.equal(changes({ ...env, GITHUB_EVENT_NAME: 'push' }, diff(one)), null);
});
test('ortak alan, silme, boş veya bozuk fark ile seçim yapılmaz', () => {
  for (const path of ['package-lock.json','apps/api/prisma/schema.prisma','apps/web/src/test/setup.ts',
    'apps/web/src/pages/pos/offlineTestKit.tsx','apps/web/src/pages/panel/access.ts','apps/web/src/lib/pos.ts',
    '.github/workflows/ci.yml','apps/web/src/pages/pos/common.ts','apps/web/src/pages/pos/strange\nname.ts']) {
    assert.equal(changes(env, diff(one + 'M\0' + path + '\0')), null);
  }
  for (const invalid of ['', 'M\0', one.slice(0,-1), 'D' + one.slice(1)]) assert.equal(changes(env, diff(invalid)), null);
});
test('ilişkisiz kasa, para ve fiş testleri korunur, eksik liste tam koşuya döner', () => {
  const fixed = ['src/pages/pos/payment/TwoTillReloadGaps.test.tsx','src/pages/pos/payment/RefundDialog.test.tsx',
    'src/pages/pos/offline/localPrint.test.ts','src/pages/pos/PosD1a.test.tsx','src/pages/panel/finance/ledger.test.tsx',
    'src/pages/panel/receipts.test.tsx','public-rc6/checkout.test.ts'];
  const related = ['src/pages/panel/stock/stock.test.tsx'];
  const all = [...fixed, ...related, 'src/pages/unrelated.test.ts'];
  assert.deepEqual(select(all, related), [...fixed, ...related].sort());
  assert.equal(select(all, []), null);
  assert.equal(select(all.slice(1), related), null);
});
