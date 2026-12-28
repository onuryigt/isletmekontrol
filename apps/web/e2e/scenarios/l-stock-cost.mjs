/**
 * Malın kapıdan girişinden sayıma: panelde stok girişi ve reçete → kasada kart
 * satışı ve kısmi iade → panelde kalan miktar, maliyet ve tüketim → sayım ve
 * stok eşitleme. Miktarlar ve tutarlar her adımda tutmalı.
 *
 * Tost = 1 ekmek (₺5) + 50 g kaşar (₺400/kg) = ₺25 maliyet, satış ₺90 (KDV %10).
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, noPendingLines, openTable, pair, sel, until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

const MANAGER = { name: 'Mine Müdür', pin: '8642' };

/** Stok kartları, satıştan düşüm ayarı ve iade yetkisi olan şube müdürü. */
async function prepare(api, { businessId, branchId }) {
  await api.put('/modules/STOCK', { enabled: true });
  const { items: units } = await api.get('/stock/units');
  const category = await api.post('/stock/categories', { businessId, name: 'Hammadde' });
  for (const [name, unit] of [['Tost ekmeği', 'adet'], ['Kaşar', 'kg']]) {
    await api.post('/stock/products', { businessId, categoryId: category.id, name, unitId: units.find((u) => u.abbreviation === unit).id, type: 'RAW' });
  }
  await api.put('/stock/sale-deduction/settings', { businessId, saleDeduction: true, allowNegative: true, restockReturns: true });
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName: MANAGER.name, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: MANAGER.pin });
}

export default {
  name: 'l',
  title: 'Stok girişi → reçete → satış ve iade → kalan miktar, maliyet, tüketim → sayım: hepsi birbirini tutar',
  timeoutMs: 200_000,
  async run(t) {
    const { owner, terminals: [till] } = await seed();
    await prepare(ownerApi(owner), owner);
    const stock = async () => Object.fromEntries((await sql(
      `SELECT p.name, l.quantity::float8 AS q FROM stock_levels l JOIN stock_products p ON p.id = l.product_id WHERE p.business_id = $1`, [owner.businessId])).map((r) => [r.name, r.q]));
    const expectStock = (want, message) => until(async () => {
      const have = await stock();
      return Object.entries(want).every(([name, q]) => Math.abs(have[name] - q) < 1e-6);
    }, { timeout: 20_000, message });

    const { page: panel } = await t.newDevice('Panel');
    const dialog = panel.getByRole('dialog').last();
    const pick = async (label, name) => {
      await dialog.getByRole('combobox', { name: label }).fill(name);
      await panel.getByRole('option', { name: new RegExp(name) }).click();
    };
    const row = (name) => panel.getByRole('row').filter({ hasText: name });
    const shows = async (path, name, texts) => {
      await panel.goto(path);
      for (const text of texts) await visible(row(name).getByText(text, { exact: true }).first(), 15_000, `${path} ${name}: ${text}`);
    };

    await panel.goto('/giris');
    await panel.getByLabel(/E-posta/).fill(owner.email);
    await panel.getByLabel(/^Parola/).first().fill(PASSWORD);
    await panel.getByRole('button', { name: 'Giriş yap' }).click();
    await panel.waitForURL(/\/panel/);

    await panel.goto('/panel/stok/giris');
    await panel.getByRole('button', { name: 'Stok girişi yap' }).first().click();
    for (const [n, name, quantity, price] of [[1, 'Tost ekmeği', '50', '5'], [2, 'Kaşar', '2', '400']]) {
      if (n > 1) await dialog.getByRole('button', { name: 'Satır ekle' }).click();
      await pick(`${n}. ürün`, name);
      await dialog.getByLabel(`${n}. satır miktar`).fill(quantity);
      await dialog.getByLabel(`${n}. satır birim fiyat`).fill(price);
    }
    await visible(dialog.getByText('₺1.050,00'), 5_000, 'giriş toplamı');
    await dialog.getByRole('button', { name: 'Girişi kaydet' }).click();
    await expectStock({ 'Tost ekmeği': 50, Kaşar: 2 }, 'giriş stoğa yazılmadı');
    t.log('stok girişi: 50 ekmek, 2 kg kaşar, ₺1.050');

    await panel.goto('/panel/stok/receteler');
    await panel.getByRole('button', { name: 'Reçete ekle' }).first().click();
    await dialog.getByLabel(/^Ürün adı/).fill('Tost');
    await pick('Ana malzemeler: 1. malzeme', 'Tost ekmeği');
    await dialog.getByLabel('Ana malzemeler: 1. satır miktar').fill('1');
    await dialog.getByRole('button', { name: 'Malzeme ekle' }).click();
    await pick('Ana malzemeler: 2. malzeme', 'Kaşar');
    await dialog.getByLabel('Ana malzemeler: 2. satır miktar').fill('0,05');
    await visible(dialog.getByText('₺25,00'), 10_000, 'deneme maliyeti');
    await dialog.getByRole('button', { name: 'Reçeteyi kaydet' }).click();
    await visible(row('Tost').getByText('Reçeteli'), 10_000);
    t.log('reçete maliyeti ₺25');

    const { page: pos } = await t.newDevice('Kasa');
    await pair(pos, till.code);
    await enterPin(pos, MANAGER.name, MANAGER.pin);
    await openTable(pos, 'Masa 1');
    await addItem(pos, 'Tost', 3);
    await until(() => noPendingLines(pos), { message: 'kalemler gönderilmedi' });
    await pos.getByRole('button', { name: /^Kredi kartı ile öde/ }).click();
    await visible(sel.paidDialog(pos), 20_000, 'Ödeme alındı');
    await expectStock({ 'Tost ekmeği': 47, Kaşar: 1.85 }, 'satış stoktan düşmedi');
    await sel.paidDialog(pos).getByRole('button', { name: /^Yeni satış/ }).click();
    t.log('3 tost satıldı: 47 ekmek, 1,85 kg kaşar');

    await sel.quickSale(pos).click();
    await pos.getByRole('button', { name: 'Son satışlar' }).click();
    await pos.getByRole('button', { name: 'Adisyon #1 iade' }).click();
    const refund = pos.getByRole('dialog').last();
    await refund.getByRole('button', { name: 'Kalem seç' }).click();
    // Tutar sunucudan geç gelir: sebep düğmesi o sırada yer değiştirmez, seçim kaybolmaz.
    const preview = '**/refund-preview';
    const full = pos.viewportSize();
    for (const width of [390, 1024]) {
      await pos.setViewportSize({ width, height: 844 });
      const minus = refund.getByRole('button', { name: 'Tost iade adedi azalt' });
      if (await minus.isEnabled()) await minus.click();
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await pos.route(preview, async (route) => { await held; await route.continue(); });
      await refund.getByRole('button', { name: 'Tost iade adedi artır' }).click();
      const reason = refund.getByText('Hatalı tahsilat');
      await reason.scrollIntoViewIfNeeded();
      const before = await reason.boundingBox();
      release();
      await visible(refund.getByText('İade dağılımı'), 10_000);
      const after = await reason.boundingBox();
      assert.ok(Math.abs(after.y - before.y) < 1, `${width} px: sebep düğmesi ${Math.round(after.y - before.y)} px kaydı`);
      await pos.unroute(preview);
    }
    await pos.setViewportSize(full);
    assert.ok(await refund.getByLabel('Ürünleri stoğa geri al').isChecked(), 'stoğa geri alma seçili gelir');
    await refund.getByText('Hatalı tahsilat').click();
    await refund.getByRole('button', { name: /^İade et · ₺90,00/ }).click();
    await visible(pos.getByText('Adisyon #1: iade alındı (₺90,00).'), 20_000);
    await expectStock({ 'Tost ekmeği': 48, Kaşar: 1.9 }, 'iade stoğa dönmedi');
    t.log('1 tost iade: 48 ekmek, 1,9 kg kaşar');

    await shows('/panel/stok/durum', 'Tost ekmeği', ['48 adet', '₺240,00']);
    await shows('/panel/stok/durum', 'Kaşar', ['1,9 kg', '₺760,00']);
    // 90 / 1,10 = 81,82; 81,82 − 25 = 56,82
    await shows('/panel/stok/maliyet', 'Tost', ['₺25,00', '₺90,00', '₺56,82']);
    await shows('/panel/stok/tuketim', 'Tost ekmeği', ['₺10,00', '₺250,00']);
    await shows('/panel/stok/tuketim', 'Kaşar', ['₺40,00', '₺800,00']);
    t.log('panelde stok değeri ₺1.000, satılan 2 tostun malzemesi ₺50');

    // Sayımda bir ekmek eksik çıkar
    await panel.goto('/panel/stok/sayim');
    await panel.getByRole('button', { name: 'Sayım başlat' }).first().click();
    await dialog.getByRole('button', { name: 'Sayımı başlat' }).click();
    for (const [label, quantity, n] of [['Kaşar: sayılan miktar (kg)', '1,9', 1], ['Tost ekmeği: sayılan miktar (adet)', '47', 2]]) {
      await panel.getByLabel(label).fill(quantity);
      await panel.getByLabel(label).press('Enter');
      await visible(panel.getByText(`${n} / 2`), 10_000, `${n}. sayım kaydı`);
      await until(() => panel.getByLabel(label).isEnabled(), { message: 'sayım kutusu açılmadı' });
    }
    await panel.getByRole('button', { name: 'Onaya gönder' }).click();
    await dialog.getByRole('button', { name: 'Onaya gönder' }).click();
    await visible(row('Tost ekmeği').getByText('-1 adet'), 10_000, 'eksik ekmek');
    assert.equal((await stock())['Tost ekmeği'], 48, 'onaydan önce stok değişmez');
    await panel.getByRole('button', { name: 'Stokları eşitle' }).click();
    await dialog.getByRole('button', { name: 'Stokları eşitle' }).click();
    await expectStock({ 'Tost ekmeği': 47, Kaşar: 1.9 }, 'sayım stoğu eşitlemedi');
    t.log('sayım: 1 ekmek eksik, stok 47 ekmeğe eşitlendi');
  },
};
