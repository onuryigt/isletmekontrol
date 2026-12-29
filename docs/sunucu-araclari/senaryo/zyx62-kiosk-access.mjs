/** Kiosk erişim görünümü (#578, #580): alçak ekran, büyük yazı, sesli yönlendirme; gerçek sunucuda sipariş, vazgeçme ve sıfırlanma. */
import assert from 'node:assert/strict';
import { ownerApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
const QR = { published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: true, direct: true };
export default { name: 'zyx62', title: 'Kiosk erişim görünümü', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId, businessId } = s.owner; await api.put('/modules/QR', { enabled: true });
  await api.post(`/pos/delivery/${branchId}/menu`, QR); await api.put(`/pos/delivery/${branchId}/kiosk`, { askPlace: true, idleSeconds: 15, ...(process.env.NUMARA ? { callNumber: 'REQUIRED' } : {}) });
  const prof = await api.post('/pos/terminal-profiles', { businessId, name: 'Kiosk', role: 'KIOSK' });
  const OUT = process.env.OUT; const siparis = async () => (await sql('SELECT status, order_type FROM pos_tickets WHERE branch_id=$1 ORDER BY number', [branchId])).map((x) => `${x.status} ${x.order_type}`);
  for (const [ad, en, boy, ses] of [['dikey', 1080, 1920, true], ['yatay', 1366, 768, false], ['kucuk', 768, 1024, true]]) {
    const term = await newTerminal(s.owner, 'Kiosk ' + ad); await api.patch('/pos/terminals/' + term.id, { profileId: prof.id });
    const { page: p, context } = await t.newDevice(ad, { contextOptions: { viewport: { width: en, height: boy } } });
    await p.setViewportSize({ width: en, height: boy });
    await context.addInitScript((v) => { window.__s = []; const list = v ? [{ name: 'TR', lang: 'tr-TR', localService: true }] : [{ name: 'EN', lang: 'en-US', localService: true }, { name: 'Bulut', lang: 'tr-TR', localService: false }];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => list, speak: (u) => window.__s.push(u.text), cancel: () => window.__s.push('-'), addEventListener() {}, removeEventListener() {} } });
      window.SpeechSynthesisUtterance = function (x) { this.text = x; }; }, ses);
    await pair(p, term.code).catch(() => {}); await p.reload(); const B = (n, x = false) => p.getByRole('button', { name: n, exact: x });
    await B('Siparişe başla').waitFor({ timeout: 20000 });
    const olc = async (n) => { const o = await p.evaluate(() => { const v = document.querySelector('.kiosk-viewport'), k = document.querySelector('.kiosk-tools'), r = v.getBoundingClientRect(), q = k.getBoundingClientRect(); const b = document.querySelector('.basket')?.getBoundingClientRect(); return { alan: [r.top, r.bottom].map(Math.round), araclar: [q.top, q.bottom].map(Math.round), pencere: innerHeight, sayfaKayar: document.documentElement.scrollHeight > innerHeight + 1, yatayTasma: Math.max(v.scrollWidth - v.clientWidth, document.documentElement.scrollWidth - innerWidth), tasan: [...v.querySelectorAll('button,h1,h2,h3')].filter((e) => { const z = e.getBoundingClientRect(); return z.width && (z.right > innerWidth + 1 || z.left < -1); }).length, sepet: b && [b.top, b.bottom].map(Math.round), liste: (() => { const l = document.querySelector('.basket .scroll'); return l && [l.clientHeight, l.scrollHeight]; })(), gonder: (() => { const g = [...document.querySelectorAll('.basket .go')].pop()?.getBoundingClientRect(); const bb = document.querySelector('.basket'); return g && [Math.round(g.top), Math.round(g.bottom), bb.scrollHeight - bb.clientHeight, getComputedStyle(bb).overflowY]; })() }; }); t.log(`${ad} ${n}: ${JSON.stringify(o)}`); await p.screenshot({ path: `${OUT}-zyx62-${ad}-${n}.png` }); return o; };
    await olc('acilis'); t.log(`${ad} ses düğmesi: ${await B('Sesli yönlendirme').count()}`); assert.equal(await B('Sesli yönlendirme').count(), ses ? 1 : 0);
    await B('Alçak ekran').click(); await B('Büyük yazı').click(); if (ses) await B('Sesli yönlendirme').click(); await sleep(300); const o1 = await olc('acilis-acik'); assert.equal(o1.yatayTasma <= 0, true);
    await B('Siparişe başla').click(); await sleep(700); await olc('yer');
    await p.getByRole('button', { name: /Burada/ }).first().click(); await sleep(800);
    if (await B('Tüm menü').count()) await B('Tüm menü').first().click(); await sleep(500); await olc('menu');
    await p.getByRole('button', { name: /^Çay · Sepete ekle/ }).click(); await sleep(1200); const o2 = await olc('sepet'); assert.equal(o2.yatayTasma <= 0 && o2.tasan === 0, true);
    await p.getByRole('button', { name: 'Çay artır' }).click(); await sleep(700);
    // Görünümü siparişin ortasında değiştirmek sepeti silmez.
    await B('Büyük yazı').click(); await B('Alçak ekran').click(); await sleep(300); assert.equal(await p.getByRole('heading', { name: /Sepet · 2 ürün/ }).count(), 1); await olc('sepet-normal');
    await B('Alçak ekran').click(); await B('Büyük yazı').click();
    await p.getByRole('button', { name: 'Vazgeç ve başa dön' }).click(); await sleep(700); assert.equal(await B('Büyük yazı').getAttribute('aria-pressed'), 'false'); assert.equal(await B('Alçak ekran').getAttribute('aria-pressed'), 'false');
    if (ses) { assert.equal(await B('Sesli yönlendirme').getAttribute('aria-pressed'), 'false'); t.log(`${ad} okunan: ${JSON.stringify(await p.evaluate(() => window.__s))}`); }
    // Baştan, iki görünüm de açık, gönder düğmesine çift dokunma.
    const once = (await siparis()).length; await B('Alçak ekran').click(); await B('Büyük yazı').click(); if (ses) await B('Sesli yönlendirme').click(); await B('Siparişe başla').click(); await p.getByRole('button', { name: /Burada/ }).first().click(); await sleep(600);
    if (await B('Tüm menü').count()) await B('Tüm menü').first().click(); await p.getByRole('button', { name: /^Çay · Sepete ekle/ }).click(); await sleep(1200);
    await olc('gondermeden'); if (process.env.NUMARA) await p.locator('.basket input').last().fill('12' + en); await p.getByRole('button', { name: 'Siparişi gönder' }).dblclick(); await sleep(2500); await olc('takip'); const son = await siparis(); t.log(`${ad} sipariş: ${JSON.stringify(son)}`); assert.equal(son.length, once + 1);
    if (ses) t.log(`${ad} okunan 2: ${JSON.stringify(await p.evaluate(() => window.__s.slice(-6)))}`);
    if (ad === 'yatay') { const t0 = Date.now(); await B('Siparişe başla').waitFor({ timeout: 40000 }); t.log(`dokunulmayınca başa dönme: ${Math.round((Date.now() - t0) / 1000)} sn; büyük yazı=${await B('Büyük yazı').getAttribute('aria-pressed')}`); assert.equal(await B('Büyük yazı').getAttribute('aria-pressed'), 'false'); }
    else { await p.getByRole('button', { name: /Yeni sipariş/ }).click(); await B('Siparişe başla').waitFor(); assert.equal(await B('Alçak ekran').getAttribute('aria-pressed'), 'false'); }
  }
} };
