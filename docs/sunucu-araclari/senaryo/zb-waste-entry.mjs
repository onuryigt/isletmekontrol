/**
 * Adisyon açmadan zayi, gerçek sunucuyla: tartılan ürün ve set menü zayi
 * yazılır, müdür PIN'iyle onaylanır, kaydın yanıtı kaybolur, aynı işlemle
 * sonuç alınır. Stok bir kez düşer; gün sonu, kasa ve satış raporu zayiden etkilenmez.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sel, sleep, until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());

/** Tost reçetesi 2 ekmek, kilogramlı peynirin reçetesi kilo başına 1 birim; set menünün içinde tost var. */
async function prepare(api, { businessId, branchId }, items) {
  await api.put('/modules/STOCK', { enabled: true });
  const unitId = (await api.get('/stock/units')).items.find((u) => u.abbreviation === 'adet').id;
  const category = await api.post('/stock/categories', { businessId, name: 'Hammadde' });
  const product = (name) => api.post('/stock/products', { businessId, categoryId: category.id, name, unitId, type: 'RAW' });
  const [bread, cheese] = [await product('Ekmek'), await product('Kalıp peynir')];
  await api.put('/stock/sale-deduction/settings', { businessId, saleDeduction: true, allowNegative: true, restockReturns: true });
  const warehouse = (await api.get(`/stock/warehouses?businessId=${businessId}`)).items.find((w) => w.branchId === branchId);
  await api.post('/stock/entries', { warehouseId: warehouse.id, entryDate: today(), lines: [bread, cheese].map((p) => ({ productId: p.id, quantity: 50, unitId, unitPrice: 500 })) });
  const toast = items.Tost.id ?? items.Tost;
  const weighed = await api.post('/pos/menu/items', { businessId, name: 'Kaşar', price: 40_000, taxRateBp: 1000, saleUnit: 'KG' });
  const set = await api.post('/pos/menu/items', { businessId, name: 'Tost menü', price: 12_000, taxRateBp: 1000, kind: 'SET' });
  const slot = await api.post('/pos/set-slots', { businessId, name: 'Ana', minSelect: 1, maxSelect: 1, items: [{ menuItemId: toast }] });
  await api.put(`/pos/menu/items/${set.id}/set-slots`, { slots: [{ slotId: slot.id }] });
  const keys = Object.fromEntries((await sql('SELECT id, product_key FROM pos_menu_items WHERE business_id = $1', [businessId])).map((r) => [r.id, r.product_key]));
  await api.post('/stock/recipes', { businessId, kind: 'MENU', name: 'Tost', productKey: keys[toast], lines: [{ productId: bread.id, quantity: 2, unitId }] });
  await api.post('/stock/recipes', { businessId, kind: 'MENU', name: 'Kaşar', productKey: keys[weighed.id], lines: [{ productId: cheese.id, quantity: 1, unitId }] });
}

/** Kasiyerin yetmediği işi onaylayan şube müdürü. */
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { name: 'Mine Müdür', pin: '8642' };
}

export default {
  name: 'zb',
  title: 'Adisyonsuz zayi: tartılan ürün ve set, kayıp yanıt, tek stok düşümü; gün sonu etkilenmez',
  timeoutMs: 180_000,
  async run(t) {
    const { owner, staff, terminals: [terminal], items } = await seed();
    const api = ownerApi(owner);
    await prepare(api, owner, items);
    const manager = await addManager(api, owner.branchId);
    const moves = async () => (await sql(
      `SELECT p.name, m.type, m.quantity::float AS n FROM stock_movements m JOIN stock_products p ON p.id = m.product_id
        WHERE p.account_id = $1 AND m.type <> 'PURCHASE' ORDER BY p.name, m.created_at`, [owner.accountId])).map((r) => `${r.name} ${r.type} ${r.n}`);

    const { page } = await t.newDevice('Kasa');
    await pair(page, terminal.code);
    await enterPin(page, staff.lead.name, staff.lead.pin);
    const dialog = page.getByRole('dialog').last();
    const menu = async (name) => {
      await page.getByRole('button', { name: 'Diğer işlemler' }).click();
      await page.getByRole('menuitem', { name }).click();
    };
    await menu('Kasa ve vardiya');
    await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500');
    await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(page.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000);
    await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();

    await menu('Zayi kaydı');
    const waste = page.getByRole('dialog', { name: 'Zayi kaydı' });
    const add = async (name) => {
      await waste.getByRole('textbox', { name: 'Ürün ara' }).first().fill(name);
      await waste.getByRole('button', { name, exact: true }).click();
      await visible(dialog.getByText(name).first());
    };
    await add('Kaşar');
    await dialog.getByRole('textbox', { name: 'Miktar (kg)' }).first().fill('0,350');
    await dialog.getByRole('button', { name: /[Ee]kle/ }).last().click();
    await add('Tost menü');
    await dialog.getByRole('button', { name: /Tost/ }).first().click().catch(() => {});
    await dialog.getByRole('button', { name: /[Ee]kle/ }).last().click();
    await visible(waste.getByRole('button', { name: 'Sebep seç (2)' }));
    let lost = false;
    let sent = 0;
    await page.route('**/pos/waste', async (route) => {
      sent += 1;
      const answer = await route.fetch();
      // Yalnız kaydedilen işlemin yanıtı bir kez kaybolur; onay isteği geçer.
      if (lost || !answer.ok()) return route.fulfill({ response: answer });
      lost = true;
      return route.abort();
    });
    await waste.getByRole('button', { name: 'Sebep seç (2)' }).click();
    await dialog.getByRole('radio').first().click();
    await dialog.getByRole('button', { name: 'Zayi kaydet' }).click();
    await visible(page.getByRole('dialog', { name: 'Yönetici onayı' }).getByText(manager.name), 10_000, 'müdür onayı istenir');
    await page.keyboard.type(manager.pin, { delay: 40 });
    await page.getByRole('button', { name: 'Onayla', exact: true }).click();
    const ask = waste.getByRole('button', { name: 'Zayi kaydını sorgula' });
    const again = waste.getByRole('button', { name: /^(Sonucu kontrol et|Aynı zayiyi yeniden gönder)$/ });
    await visible(again, 10_000, 'sonuç belirsiz uyarısı');
    if (await ask.count()) {
      // Sorgu yalnız okur: yazma isteği ve stok hareketi eklemez.
      const [before, stock] = [sent, await moves()];
      await ask.dblclick();
      await sleep(2000);
      assert.equal(sent, before, 'sorgu yazma isteği göndermez');
      assert.deepEqual(await moves(), stock, 'sorgu stok hareketi eklemez');
      t.log(`sorgudan sonra: ${(await waste.innerText()).replace(/\s+/g, ' ').slice(0, 260)}`);
    }
    if (await again.count()) await again.dblclick();
    await visible(waste.getByText(/Zayi kaydedildi/));
    assert.deepEqual(await moves(), ['Ekmek WASTE -2', 'Kalıp peynir WASTE -0.35'], 'stok bir kez düşer');
    t.log('tartılan ürün ve set menü zayi: stok bir kez düştü');
    await waste.getByRole('button', { name: 'Kapat' }).click();

    await goQuickSale(page);
    await addItem(page, 'Su');
    await until(() => noPendingLines(page), { message: 'kalem gönderilmedi' });
    await sel.payCash(page).click();
    await sel.cashDialog(page).getByRole('button', { name: /^Ödemeyi al/ }).click();
    await visible(sel.paidDialog(page), 20_000, 'Ödeme alındı');
    await sel.paidDialog(page).getByRole('button', { name: /^Yeni satış/ }).click();
    await sel.paidDialog(page).waitFor({ state: 'hidden' });

    await menu('Gün sonu ve raporlar');
    await dialog.getByRole('tab', { name: 'Gün sonu' }).click();
    for (const [note, count] of [['₺200,00', 2], ['₺100,00', 1], ['₺10,00', 1]]) await dialog.getByLabel(`${note} × adet`).fill(String(count));
    await dialog.getByLabel('Kasada bırakılan (₺)').fill('500');
    await dialog.getByRole('button', { name: 'Sayımı kaydet ve Z al' }).click();
    await page.getByRole('button', { name: 'Günü kapat' }).click();
    await visible(page.getByText('Toplam fark ₺0,00'), 20_000, 'kapanış özeti');
    const closes = await sql('SELECT total, receipt_count, cash_total FROM pos_day_closes WHERE branch_id = $1', [owner.branchId]);
    assert.deepEqual(closes, [{ total: 1000, receipt_count: 1, cash_total: 1000 }], 'zayi ciroya ve fişe girmez');
    const { net, receipts } = (await api.get(`/sales/summary?from=${today()}&to=${today()}&branchId=${owner.branchId}`)).totals;
    assert.deepEqual({ net, receipts }, { net: 1000, receipts: 1 });
    t.log('gün kapandı: ciro ₺10, tek fiş, fark ₺0');
  },
};
