/**
 * "Bu malzeme nereye gitti?": kasada iki tost, bir simit ve reçetesiz bir çay
 * satılır; paneldeki dağılım penceresi ve indirilen dosyalar aynı miktarı
 * söylemeli. Başka şubenin müdürü ve yalnız sayım yapan kişi görmemeli.
 *
 * Tost 1 ekmek (₺5), Simit 2 ekmek: 4 ekmeğin yarısı birinde, yarısı ötekinde.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, sel, until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());

async function prepare(api, { businessId, branchId }) {
  await api.put('/modules/STOCK', { enabled: true });
  const { items: units } = await api.get('/stock/units');
  const unitId = units.find((u) => u.abbreviation === 'adet').id;
  const category = await api.post('/stock/categories', { businessId, name: 'Hammadde' });
  const bread = await api.post('/stock/products', { businessId, categoryId: category.id, name: 'Ekmek', unitId, type: 'RAW' });
  await api.put('/stock/sale-deduction/settings', { businessId, saleDeduction: true, allowNegative: true, restockReturns: true });
  const { items: warehouses } = await api.get(`/stock/warehouses?businessId=${businessId}`);
  const warehouse = warehouses.find((w) => w.branchId === branchId);
  await api.post('/stock/entries', { warehouseId: warehouse.id, entryDate: today(), lines: [{ productId: bread.id, quantity: 50, unitId, unitPrice: 500 }] });
  const keys = Object.fromEntries((await sql('SELECT name, product_key FROM pos_menu_items WHERE business_id = $1', [businessId])).map((r) => [r.name, r.product_key]));
  for (const [name, quantity] of [['Tost', 1], ['Simit', 2]]) {
    await api.post('/stock/recipes', { businessId, kind: 'MENU', name, productKey: keys[name], lines: [{ productId: bread.id, quantity, unitId }] });
  }
  return { breadId: bread.id };
}

/** Panele giren çalışan; `permissions` verilirse kendine özel rolle. */
async function member(api, fullName, branchId, { roleName, permissions }) {
  const role = permissions
    ? await api.post('/roles', { name: roleName, permissions })
    : (await api.get('/roles')).find((r) => r.name === roleName);
  const email = `e2e-${fullName.split(' ')[0].toLowerCase()}.${Date.now()}@ornek.test`;
  const invite = await api.post('/invitations', { email, roleId: role.id, units: [{ branchId }] });
  await call('POST', '/invitations/accept', { body: { token: invite.token, fullName, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  return email;
}

export default {
  name: 'n',
  title: 'Malzeme hangi üründe kullanıldı: dağılım penceresi ve CSV aynı miktarı verir, Excel iner; yetkisi olmayan görmez',
  timeoutMs: 200_000,
  async run(t) {
    const { owner, staff, terminals: [till] } = await seed();
    const api = ownerApi(owner);
    const { breadId } = await prepare(api, owner);

    const { page: pos } = await t.newDevice('Kasa');
    await pair(pos, till.code);
    await enterPin(pos, staff.lead.name, staff.lead.pin);
    await openTable(pos, 'Masa 1');
    await addItem(pos, 'Tost', 2);
    await addItem(pos, 'Simit', 1);
    await addItem(pos, 'Çay', 1);
    await until(() => noPendingLines(pos), { message: 'kalemler gönderilmedi' });
    await pos.getByRole('button', { name: /^Kredi kartı ile öde/ }).click();
    await visible(sel.paidDialog(pos), 20_000, 'Ödeme alındı');
    await until(async () => (await sql('SELECT quantity::float8 AS q FROM stock_levels WHERE product_id = $1', [breadId]))[0].q === 46, { timeout: 20_000, message: 'satış stoktan düşmedi' });
    t.log('2 tost, 1 simit, 1 çay satıldı: 4 ekmek düştü');

    const panelFor = async (label, email) => {
      const { page } = await t.newDevice(label);
      await page.goto('/giris');
      await page.getByLabel(/E-posta/).fill(email);
      await page.getByLabel(/^Parola/).first().fill(PASSWORD);
      await page.getByRole('button', { name: 'Giriş yap' }).click();
      await page.waitForURL(/\/panel/);
      await page.goto('/panel/stok/tuketim');
      // İlk açılıştaki tur kutusu tablonun sağını örter.
      await page.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 6_000 }).catch(() => {});
      return page;
    };
    const panel = await panelFor('Panel', owner.email);
    await panel.getByRole('tab', { name: 'Reçete, zayi ve sayım' }).click();
    await panel.getByRole('button', { name: 'Reçetelerde kullanım' }).click();
    const dialog = panel.getByRole('dialog');
    const cells = async (name) => (await dialog.getByRole('row').filter({ hasText: name }).getByRole('cell').allInnerTexts()).map((x) => x.trim());
    await visible(dialog.getByRole('cell', { name: 'Simit' }), 10_000, 'dağılım satırı');
    assert.deepEqual(await cells('Tost'), ['Tost', '2', '1', '2 adet', '≈ %50', '₺10,00']);
    assert.deepEqual(await cells('Simit'), ['Simit', '1', '1', '2 adet', '≈ %50', '₺10,00']);
    assert.deepEqual(await cells('Toplam'), ['Toplam', '4 adet', '', '₺20,00']);
    await visible(dialog.getByRole('link', { name: /^Çay · 1/ }), 5_000, 'reçetesiz satılan ürün');
    await dialog.getByRole('button', { name: 'Kapat' }).click();
    t.log('dağılım: Tost 2, Simit 2, toplam 4 ekmek; Çay reçetesiz');

    const download = async (name) => {
      const [file] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name, exact: true }).click()]);
      return readFileSync(await file.path());
    };
    /** CSV'deki ekmek satırı: sütun adı → değer. */
    const bread = async () => {
      const [head, ...rows] = (await download('CSV')).toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.split(';'));
      const row = rows.find((r) => r[1] === 'Ekmek');
      return Object.fromEntries(head.map((name, i) => [name, row[i]]));
    };
    const used = await bread();
    assert.equal(used[today()], '4', 'bugünün sütunu');
    assert.equal(used['Toplam: Satıştan düşen'], '4');
    assert.equal(used['Tüketim maliyeti (TL)'], '20');
    assert.equal((await download('Excel')).subarray(0, 2).toString(), 'PK', 'Excel dosyası');
    await panel.getByRole('combobox', { name: 'Ölçü' }).click();
    await panel.getByRole('option', { name: 'Zayi' }).click();
    const waste = await bread();
    assert.equal(waste[today()], '0', 'zayi sütununa satış yazılmaz');
    assert.equal(waste['Toplam: Zayi'], '0');
    t.log('CSV ve Excel indi; ölçü değişince dosya da değişti');

    // Başka şubenin müdürü bu şubenin satışını, yalnız sayım yapan kişi raporu görmez.
    const other = await api.post('/branches', { businessId: owner.businessId, name: 'İkinci Şube' });
    const neighbour = await panelFor('Komşu', await member(api, 'Nil Komşu', other.id, { roleName: 'Şube Müdürü' }));
    await neighbour.getByRole('tab', { name: 'Reçete, zayi ve sayım' }).click();
    await visible(neighbour.getByText('Bu aralıkta satış düşümü, zayi ya da sayım farkı yok'), 10_000, 'başka şubenin raporu boş');
    assert.equal(await neighbour.getByText('Ekmek', { exact: true }).count(), 0);
    const counter = await panelFor('Sayımcı', await member(api, 'Sait Sayımcı', owner.branchId, {
      roleName: 'Yalnız sayım', permissions: ['BUSINESS_VIEW', 'BRANCH_VIEW', 'STOCK_COUNT'].map((permission) => ({ permission, scope: 'BRANCH' })),
    }));
    await visible(counter.getByText('"Tüketim" sayfasını açamıyorsunuz'), 10_000, 'sayımcıya sayfa kapalı');
    assert.equal(await counter.getByRole('button', { name: 'Reçetelerde kullanım' }).count(), 0);
    t.log('komşu şube müdürü ve sayımcı bu şubenin tüketimini görmüyor');
  },
};
