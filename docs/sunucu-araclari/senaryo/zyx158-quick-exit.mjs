/** #655: ödenmemiş hızlı satıştan çıkarken soru; en sık akış (ürün eklendi, gönderilmedi) dahil. */
import { sleep, pair, enterPin, goQuickSale, addItem, sel } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
export default { name: 'zyx158', title: 'Ödenmemiş hızlı satıştan çıkış', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const EN = +(process.env.EN ?? 1366);
  await api.put('/pos/settings', { businessId: s.owner.businessId, settings: { askGuestCount: false, askQuickExit: true } });
  if (process.env.MUDUR) await addMudur(api, s.owner.branchId);
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: EN, height: EN < 500 ? 844 : 768 } } }); p.setDefaultTimeout(6000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(p, s.terminals[0].code).catch(() => {}); await enterPin(p, ...(process.env.MUDUR ? ['Mine Müdür', '8642'] : ['Selin Sorumlu', '9753'])); await sleep(2500);
  const pencere = async () => (await p.getByRole('dialog').allInnerTexts()).join(' // ').replace(/\s+/g, ' ').slice(0, 260) || 'yok';
  const cik = async () => { await p.getByRole('button', { name: /^Masalar/ }).first().click(); await sleep(900); };
  const durum = async (ad) => t.log(ad + ': ' + JSON.stringify(await sql(`select number n,status s,total t,paid_total p from pos_tickets where account_id='${s.owner.accountId}' order by number`)));
  const yeni = async () => { await goQuickSale(p).catch((e) => t.log('hızlı satış ' + e.message.slice(0, 80))); await sleep(700); };
  const adim = async (ad, f) => { try { await f(); } catch (e) { t.log(ad + ' HATA ' + e.message.split('\n')[0]); await p.screenshot({ path: `${process.env.OUT}-zyx158-hata.png` }); await p.keyboard.press('Escape'); } };
  await adim('gönderilmemiş', async () => { await yeni(); await addItem(p, 'Tost'); await sleep(700); await cik(); t.log('1 gönderilmemiş, çıkış: ' + await pencere()); await p.getByRole('button', { name: 'Onayla ve çık' }).click(); await sleep(1800); t.log('1 onayla ve çık sonrası pencere: ' + await pencere() + ' · satışta mı: ' + await p.getByLabel('Toplam', { exact: true }).count()); await durum('1'); });
  await adim('gönderilmiş', async () => { await yeni(); await addItem(p, 'Kahve'); await sleep(700); await p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1500); t.log('2 gönderince satışta mı: ' + await p.getByLabel('Toplam', { exact: true }).count() + ' ' + await pencere());
    if (!(await p.getByLabel('Toplam', { exact: true }).count())) { await p.getByRole('button', { name: /Bekleyenler/ }).first().click(); await sleep(800); await p.getByRole('button', { name: /devam et/ }).last().click(); await sleep(1500); }
    await cik(); t.log('2 çıkış: ' + await pencere()); await p.screenshot({ path: `${process.env.OUT}-zyx158-1.png` });
    await p.getByRole('button', { name: 'Adisyonu iptal et' }).dblclick(); await sleep(900); t.log('2 iptal penceresi: ' + await pencere()); await p.screenshot({ path: `${process.env.OUT}-zyx158-2.png` });
    const r = p.getByRole('dialog').getByRole('radio'); if (await r.count()) await r.first().click(); await sleep(300);
    const b = p.getByRole('dialog').getByRole('button', { name: /iptal et/i }).last(); t.log('2 onay düğmesi: ' + await b.innerText()); await b.click(); await sleep(2500);
    t.log('2 iptal sonrası: ' + await pencere() + ' · satışta mı: ' + await p.getByLabel('Toplam', { exact: true }).count()); await p.screenshot({ path: `${process.env.OUT}-zyx158-3.png` }); await durum('2'); });
  await adim('açık bırak çift', async () => { await p.keyboard.press('Escape'); if (!(await p.getByLabel('Toplam', { exact: true }).count())) await yeni(); await addItem(p, 'Tost'); await sleep(700); await p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1500);
    if (!(await p.getByLabel('Toplam', { exact: true }).count())) { await p.getByRole('button', { name: /Bekleyenler/ }).first().click(); await sleep(800); await p.getByRole('button', { name: /devam et/ }).last().click(); await sleep(1500); }
    await cik(); t.log('3 çıkış: ' + await pencere()); await p.getByRole('button', { name: 'Açık bırak' }).dblclick(); await sleep(1500); t.log('3 sonra: ' + await pencere() + ' · satışta mı: ' + await p.getByLabel('Toplam', { exact: true }).count() + ' ' + p.url()); await p.screenshot({ path: `${process.env.OUT}-zyx158-4.png` }); await durum('3'); });
} };
