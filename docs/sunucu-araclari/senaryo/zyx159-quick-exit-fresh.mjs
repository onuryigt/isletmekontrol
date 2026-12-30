/** #655: ödenmemiş hızlı satıştan çıkarken soru; en sık akış (ürün eklendi, gönderilmedi) dahil. */
import { sleep, pair, enterPin, goQuickSale, addItem, sel } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
export default { name: 'zyx159', title: 'Ödenmemiş hızlı satıştan çıkış', timeoutMs: 280_000, async run(t) {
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
  const acik = async () => !!(await p.getByLabel('Toplam', { exact: true }).count());
  const onayla = async () => { await p.getByRole('button', { name: 'Onayla ve çık' }).click(); await sleep(1800); };
  await adim('taze', async () => {
    await yeni(); await addItem(p, 'Tost'); await sleep(700); await cik(); t.log('T1 ' + await pencere()); await onayla(); t.log('T1 onayla sonrası: ' + await pencere()); await p.screenshot({ path: `${process.env.OUT}-zyx158-t1.png` });
    await p.getByRole('button', { name: 'Vazgeç' }).click(); await sleep(1200); t.log('T1 vazgeç: satışta ' + await acik());
    await addItem(p, 'Çay'); await sleep(1500); t.log('T1 çay eklendi, toplam ' + await p.getByLabel('Toplam', { exact: true }).innerText() + ' ' + await pencere()); await durum('T1');
    await cik(); await onayla(); t.log('T2 ' + await pencere()); { const b = p.getByRole('button', { name: 'Açık bırak' }); t.log('düğme ' + JSON.stringify(await b.boundingBox())); await (process.env.TEK ? b.click() : b.dblclick()); } await sleep(1500); await p.screenshot({ path: `${process.env.OUT}-zyx159-t2.png` }); t.log('masalar ' + JSON.stringify(await sql(`select t.number n, t.table_id is not null masa from pos_tickets t where account_id='${s.owner.accountId}' order by number`))); t.log('T2 açık bırak çift: satışta ' + await acik() + ' ' + await pencere()); await durum('T2'); });
  await adim('taze iptal', async () => { await yeni(); if (await acik()) t.log('T3 hızlı satış açık adisyonla geldi: ' + await p.getByLabel('Toplam', { exact: true }).innerText());
    await addItem(p, 'Kahve'); await sleep(700); await cik(); await onayla(); t.log('T3 ' + await pencere());
    if (await p.getByRole('button', { name: 'Adisyonu iptal et' }).count()) { await p.getByRole('button', { name: 'Adisyonu iptal et' }).click(); await sleep(1200); t.log('T3 iptal penceresi: ' + await pencere());
      const r = p.getByRole('dialog').getByRole('radio'); if (await r.count()) await r.first().click(); await p.getByRole('dialog').getByRole('button', { name: /iptal et/i }).last().click(); await sleep(2500); t.log('T3 iptal sonrası: ' + await pencere() + ' uyarı: ' + (await p.getByRole('alert').allInnerTexts()).join(' / ')); await durum('T3'); } });
  await adim('kısmi', async () => { await p.keyboard.press('Escape'); await yeni(); await addItem(p, 'Tost'); await sleep(700); await p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1500);
    await p.getByRole('button', { name: 'Vazgeç' }).click({ timeout: 800 }).catch(() => {}); await p.getByRole('button', { name: /^(Ödeme al|Ödeme ekranı)/ }).last().click(); await sleep(1000); t.log('K ödeme: ' + await pencere()); await p.screenshot({ path: `${process.env.OUT}-zyx158-k.png` }); await p.keyboard.press('Escape'); });
} };
