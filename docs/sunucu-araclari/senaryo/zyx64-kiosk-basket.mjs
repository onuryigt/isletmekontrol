/** Kiosk, kısa görünüm: alttaki ürün eklenince sepetin değiştiği görünür, "Sepeti gör" sepete götürür, gönderilebilir. */
import assert from 'node:assert/strict';
import { ownerApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
const QR = { published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: true, direct: true };
export default { name: 'zyx64', title: 'Kiosk sepet geri bildirimi', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId, businessId } = s.owner; await api.put('/modules/QR', { enabled: true });
  await api.post(`/pos/delivery/${branchId}/menu`, QR); await api.put(`/pos/delivery/${branchId}/kiosk`, { askPlace: true, idleSeconds: 120, callNumber: 'REQUIRED' });
  const prof = await api.post('/pos/terminal-profiles', { businessId, name: 'Kiosk', role: 'KIOSK' });
  let no = 6;
  for (const [ad, w, h, ac] of [['yatay', 1366, 768, true], ['kucuk', 768, 1024, true], ['dikey', 1080, 1920, true], ['kapali', 1366, 768, false]]) {
    const term = await newTerminal(s.owner, 'K ' + ad); await api.patch('/pos/terminals/' + term.id, { profileId: prof.id });
    const { page: p } = await t.newDevice(ad, { contextOptions: { viewport: { width: w, height: h } } }); await p.setViewportSize({ width: w, height: h });
    await pair(p, term.code).catch(() => {}); await p.reload(); const B = (n) => p.getByRole('button', { name: n, exact: false });
    await B('Siparişe başla').waitFor({ timeout: 20000 }); if (ac) { await B('Alçak ekran').click(); await B('Büyük yazı').click(); }
    await B('Siparişe başla').click(); await B(/Burada/).first().click(); await sleep(700); if (await B('Tüm menü').count()) await B('Tüm menü').first().click(); await sleep(400);
    const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyx64-${ad}-${n}.png` });
    const bar = () => p.evaluate(() => { const b = document.querySelector('.kiosk-basket-link'), v = document.querySelector('.kiosk-viewport').getBoundingClientRect(); if (!b) return null; const r = b.getBoundingClientRect(); const e = r.height > 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { y: [r.top, r.bottom].map(Math.round), alan: [v.top, v.bottom].map(Math.round), metin: b.textContent, ustte: !!(e && e.closest && e.closest('.kiosk-basket-link')) }; });
    const ekle = B(/ · Sepete ekle/); const n = await ekle.count(); await ekle.nth(n - 1).scrollIntoViewIfNeeded(); await ekle.nth(n - 1).click(); await sleep(80); t.log(`${ad} hemen: ${JSON.stringify(await bar())}`); await sleep(1300); t.log(`${ad} sonra: ${JSON.stringify(await bar())}`); await foto('eklendi');
    const last = await ekle.nth(n - 1).evaluate((e) => { const r = e.getBoundingClientRect(); const b = document.querySelector('.kiosk-basket-link')?.getBoundingClientRect(); return { dugme: [r.top, r.bottom].map(Math.round), ortulu: !!b?.height && r.bottom > b.top && r.top < b.bottom }; }); t.log(`${ad} son ürün düğmesi: ${JSON.stringify(last)}`);
    const v = p.locator('.kiosk-basket-link'); if (await v.isVisible()) { await v.click(); await sleep(500); t.log(`${ad} sepette: ${JSON.stringify(await p.evaluate(() => ({ baslik: Math.round(document.querySelector('.basket h2').getBoundingClientRect().top), odak: document.activeElement.textContent.slice(0, 30), gonder: [...document.querySelectorAll('.basket .go')].map((x) => { const r = x.getBoundingClientRect(); return [x.textContent, Math.round(r.top), Math.round(r.bottom)]; }), bar: Math.round(document.querySelector('.kiosk-basket-link').getBoundingClientRect().top) })))}`); await foto('sepette'); }
    await p.locator('.basket').getByRole('button', { name: / artır/ }).click(); await sleep(900); t.log(`${ad} adet: ${JSON.stringify((await bar())?.metin)}`);
    const g = p.locator('.basket input').last(); await g.click(); await g.fill(String(++no)); await sleep(200); await foto('numara'); await B('Siparişi gönder').click(); await sleep(2500); await foto('takip');
    t.log(`${ad} takipte bar: ${await v.count()}`);
  }
  const r = await sql('SELECT status, total FROM pos_tickets WHERE branch_id=$1', [branchId]); t.log(JSON.stringify(r)); assert.equal(r.length, 4);
} };
