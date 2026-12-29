/** Kasada nakit birikti uyarısı: nakit ödemede çıkar, satışı durdurmaz, tutar göstermez, para çıkınca kalkar, kesintide ve kasiyer değişince. */
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addItem, deviceToken, enterPin, goQuickSale, lockScreen, noPendingLines, pair, sel, sleep, until, visible, waitBackOnline, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyw7', title: 'Nakit birikti uyarısı', timeoutMs: 260_000, async run(t) {
  const s = await seed(); const { owner, staff } = s; const api = ownerApi(owner); const O = process.env.OUT;
  await api.put('/pos-admin/cash-limits', { businessId: owner.businessId, tillLimit: 15000 });
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  let durum = 0; p.on('request', (r) => { if (r.url().includes('/drawers/status')) durum++; });
  await pair(p, s.terminals[0].code); const dev = await deviceToken(p);
  await enterPin(p, staff.lead.name, staff.lead.pin);
  const kasa = async () => { await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await p.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1200); return p.getByRole('dialog').last(); };
  const uyari = async () => (await p.getByText(/Kasada nakit birikti/).allInnerTexts()).join(' | ') || 'yok';
  const kapat = async () => { await p.getByRole('dialog').last().getByRole('button', { name: /^(Kapat|Geri)$/ }).first().click().catch(() => p.keyboard.press('Escape')); await sleep(1500); };
  let d = await kasa(); await d.getByRole('textbox', { name: /Açılış tutarı/ }).fill('100'); await d.getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); t.log('açılış 100, sınır 150 · pencerede ' + await uyari()); await kapat();
  const sat = async (ad, kesik) => { await goQuickSale(p).catch(() => {}); await addItem(p, ad); if (!kesik) await until(() => noPendingLines(p), { message: 'gönderilmedi' }); await sleep(500); t.log(`  ${ad} eklendi, uyarı: ${await uyari()} · nakit düğmesi ${await sel.payCash(p).isEnabled()}`); await sel.payCash(p).click(); await visible(sel.cashDialog(p), 6000, 'nakit'); await sel.tenderButtons(p).first().click(); await sleep(300); const c = p.locator('button[aria-keyshortcuts="Enter"]'); if (await c.count()) await c.last().click().catch(() => {}); await sleep(2500); await p.screenshot({ path: `${O}-zyw7-${ad}-${durum}.png` }); const y = p.getByRole('button', { name: /Yeni satış/ }); if (await y.count()) await y.last().click().catch(() => {}); await sleep(800); };
  await sat('Çay'); t.log(`100+20: ${await uyari()} · durum isteği ${durum}`);
  await sat('Tost'); await goQuickSale(p).catch(() => {}); await sleep(800); t.log(`+90=210: ${await uyari()} · durum isteği ${durum}`); await p.screenshot({ path: `${O}-zyw7-uyari.png` });
  await sat('Su'); t.log('uyarı varken satış: ' + JSON.stringify(await sql("SELECT status, count(*)::int n FROM pos_tickets WHERE branch_id=$1 GROUP BY 1", [owner.branchId])));
  await lockScreen(p); await sleep(500); await enterPin(p, staff.waiter.name, staff.waiter.pin); await sleep(1500); await goQuickSale(p).catch(() => {}); await sleep(800); t.log('garson girince: ' + await uyari());
  await waitOfflineReady(p, { requireIdb: false }); await context.setOffline(true); await sleep(5000); t.log('kesintide: ' + await uyari()); await context.setOffline(false); await waitBackOnline(p).catch(() => {}); await waitQueueDrained(p).catch(() => {}); await sleep(2500); t.log('bağlantı gelince: ' + await uyari());
  await lockScreen(p); await sleep(500); await enterPin(p, staff.lead.name, staff.lead.pin); await sleep(1500); d = await kasa(); t.log('kasa penceresinde: ' + await uyari() + ' · düğmeler ' + (await d.getByRole('button').allInnerTexts()).filter(Boolean).join(',').slice(0, 300)); await p.screenshot({ path: `${O}-zyw7-pencere.png` });
  await d.getByRole('button', { name: /^(Para çıkışı|Kasa çıkışı|Çıkış|Bankaya)/ }).first().click(); await d.getByRole('textbox', { name: /^Tutar/ }).fill('150'); await d.getByRole('textbox', { name: 'Neden' }).fill('Bankaya').catch(() => {}); await d.getByRole('button', { name: /^Kaydet$/ }).click(); await sleep(2000); t.log('150 çıkınca pencerede: ' + await uyari());
  await kapat(); await goQuickSale(p).catch(() => {}); await sleep(1000); t.log('satış ekranında: ' + await uyari() + ' · hareketler ' + JSON.stringify(await sql('SELECT kind, amount FROM pos_cash_movements WHERE branch_id=$1', [owner.branchId])));
} };
