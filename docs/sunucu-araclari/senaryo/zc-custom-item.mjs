import assert from 'node:assert/strict';
import { sql, payments, ticketFull } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sel, sleep, TEXT, until, visible, waitBackOnline, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default {
  name: 'zc', title: 'Menü dışı ürün: satış, kayıp yanıt, kesinti, kapatılan ayar, rapor', timeoutMs: 280_000,
  async run(t) {
    const shot = (n) => page.screenshot({ path: `${process.env.OUT}-zc-${n}.png` });
    const { owner, staff, terminals: [terminal], items } = await seed(); const api = ownerApi(owner);
    await api.put('/modules/STOCK', { enabled: true });
    const { page, context } = await t.newDevice('Kasa');
    const dialog = page.getByRole('dialog').last();
    const menu = async (name) => { await page.getByRole('button', { name: 'Diğer işlemler' }).click(); await page.getByRole('menuitem', { name }).click(); };
    await pair(page, terminal.code); await enterPin(page, staff.lead.name, staff.lead.pin);
    await menu('Kasa ve vardiya'); await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500'); await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(page.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000); await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
    await goQuickSale(page);
    await page.getByRole('button', { name: 'Diğer işlemler' }).click(); await sleep(500);
    assert.equal(await page.getByRole('menuitem', { name: 'Menü dışı ürün' }).count(), 0, 'kapalıyken görünmez'); await page.keyboard.press('Escape');
    await api.put('/pos/settings', { businessId: owner.businessId, settings: { customItems: true } });
    await page.reload(); await enterPin(page, staff.lead.name, staff.lead.pin).catch(() => {}); await goQuickSale(page);
    const add = async (name, price, vat, qty, note) => {
      await menu('Menü dışı ürün'); const d = page.getByRole('dialog', { name: 'Menü dışı ürün' });
      await d.getByRole('textbox', { name: 'Ürün adı' }).first().fill(name); await d.getByRole('textbox', { name: 'KDV dahil fiyat' }).first().fill(price);
      if (qty) await d.getByRole('textbox', { name: 'Adet' }).first().fill(String(qty));
      assert.equal(await d.getByRole('button', { name: /^Ekle/ }).isDisabled(), true, 'KDV seçilmeden eklenmez');
      await d.getByRole('button', { name: vat, exact: true }).click(); if (note) await d.getByRole('textbox', { name: 'Not' }).first().fill(note);
      await sleep(200); await shot('form'); await d.getByRole('button', { name: /^Ekle/ }).click();
      await until(async () => !(await d.count()), { message: 'pencere kapanmadı' });
    };
    const rows = () => sql(`SELECT l.name, l.product_key AS k, l.category_name AS c, l.unit_price AS u, l.quantity::float AS q, l.total, l.tax_rate_bp AS vat, l.note, l.removed_at IS NOT NULL AS gone FROM pos_ticket_lines l JOIN pos_tickets p ON p.id = l.ticket_id WHERE p.account_id = $1 ORDER BY p.number, l.sort_order, l.created_at`, [owner.accountId]);
    const dump = async (n) => t.log(`${n} ${JSON.stringify((await rows()).map((r) => [r.name, r.u, r.q, r.total, r.vat, r.note, r.k, r.gone]))}`);
    await add('Doğum günü pastası', '110,01', '%10', 2, 'Mumlu'); await add('Doğum günü pastası', '110,01', '%10', 2, 'Mumlu');
    await until(() => noPendingLines(page), { message: 'gitmedi' }); await dump('iki aynı'); await sleep(400); await shot('adisyon');
    let lost = 0; const hit = async (route) => { const b = route.request().postDataJSON(); if (b?.customItem && !lost) { lost++; await route.fetch(); return route.abort(); } return route.continue(); };
    await page.route('**/commands', hit); await add('Kayıp', '5', '%20'); await sleep(6000); await page.unroute('**/commands', hit); await waitQueueDrained(page, 40_000).catch((e) => t.log('kuyruk ' + e.message)); await dump('kayıp yanıt ' + lost);
    // Ret: gerçek sunucu tanımadığı oranı reddeder; pencere ve yazılanlar kalır, düzeltilince tek satır olur.
    let spoiled = false; const spoil = async (route) => { const b = route.request().postDataJSON(); if (!b?.customItem || spoiled) return route.continue(); spoiled = true; return route.continue({ postData: JSON.stringify({ ...b, customItem: { ...b.customItem, taxRateBp: 1300 } }) }); };
    await page.route('**/commands', spoil); await menu('Menü dışı ürün'); const d = page.getByRole('dialog', { name: 'Menü dışı ürün' });
    await d.getByRole('textbox', { name: 'Ürün adı' }).first().fill('Düzeltilen'); await d.getByRole('textbox', { name: 'KDV dahil fiyat' }).first().fill('7,50'); await d.getByRole('textbox', { name: 'Not' }).first().fill('Not kalır');
    await d.getByRole('button', { name: '%1', exact: true }).click(); await d.getByRole('button', { name: /^Ekle/ }).click();
    await visible(d.getByRole('alert'), 10_000, 'ret pencerede görünmedi'); t.log('ret: ' + await d.getByRole('alert').innerText()); await shot('ret');
    assert.equal(await d.getByRole('textbox', { name: 'Ürün adı' }).first().inputValue(), 'Düzeltilen'); assert.equal(await d.getByRole('textbox', { name: 'KDV dahil fiyat' }).first().inputValue(), '7,50'); assert.equal(await d.getByRole('textbox', { name: 'Not' }).first().inputValue(), 'Not kalır');
    await d.getByRole('button', { name: '%20', exact: true }).click(); await d.getByRole('button', { name: /^Ekle/ }).click(); await until(async () => !(await d.count()), { message: 'düzeltince kapanmadı' });
    await page.unroute('**/commands', spoil); await until(() => noPendingLines(page)); await dump('ret sonrası'); assert.equal((await rows()).filter((r) => r.name === 'Düzeltilen' && !r.gone).length, 1);
    await waitConn(page, TEXT.online, 40_000); await waitOfflineReady(page, { requireIdb: false });
    await context.setOffline(true); await waitConn(page, TEXT.offline, 8000);
    await add('Kesinti ürünü', '33,33', '%0', 3); await addItem(page, 'Çay'); await sleep(500); await shot('kesinti');
    // Ayar kesinti sürerken kapatılır.
    await sleep(1500); await api.put('/pos/settings', { businessId: owner.businessId, settings: { customItems: false } });
    await visible(sel.payCash(page), 5000); await sel.payCash(page).click(); await visible(sel.cashDialog(page), 5000); await shot('nakit');
    const tenders = sel.tenderButtons(page); await until(async () => (await tenders.count()) > 0); await tenders.last().click(); await sel.payQueued(page).click();
    const paid = sel.paidDialog(page); await visible(paid, 10_000); await paid.getByRole('button', { name: TEXT.newSale }).click();
    await context.setOffline(false); await waitBackOnline(page); await waitQueueDrained(page, 40_000); await dump('bağlanınca');
    const [T] = await sql('SELECT id FROM pos_tickets WHERE account_id = $1', [owner.accountId]); const full = await until(async () => { const r = await ticketFull(T.id); return r?.status === 'PAID' ? r : null; }, { timeoutMs: 20_000, message: 'PAID olmadı' });
    t.log(`toplam ${full.total} kdv ${full.taxTotal} ödeme ${JSON.stringify((await payments(T.id)).map((p) => [p.kind, p.amount, p.offline]))}`);
    t.log('stok ' + JSON.stringify(await sql(`SELECT m.type FROM stock_movements m JOIN stock_products p ON p.id = m.product_id WHERE p.account_id = $1`, [owner.accountId])));
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
    const r = await api.get(`/sales-reports/sell-counts?businessId=${owner.businessId}&from=${day}&to=${day}`); t.log('rapor ' + JSON.stringify(r.rows.map((x) => [x.label, x.category, x.quantity, x.revenue, x.rates, x.tax])));
    t.log('kesinti alarmı: ' + (await page.getByRole('alert').allInnerTexts()).join(' | ')); void items;
  },
};
