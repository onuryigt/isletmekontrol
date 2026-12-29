/** Kiosk ve QR menü: dolu sepette Almanca ve Arapçaya geçiş, arama, adet düğmeleri, sonraki misafirde dilin Türkçeye dönmesi (#594). */
import { ownerApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
const QR = { published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: true, direct: true };
export default { name: 'zyx79', title: 'Misafir menüsü dilleri', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId, businessId } = s.owner; await api.put('/modules/QR', { enabled: true });
  for (const [ad, n] of [['Çay', { de: 'Tee', ar: 'شاي' }], ['Tost', { de: 'Toast', ar: 'توست' }]]) await api.patch(`/pos/menu/items/${s.items[ad].id ?? s.items[ad]}`, { nameI18n: n }).catch((e) => t.log('ad ' + e.message.slice(0, 200)));
  await api.post('/pos/menu/publish', { businessId }).catch((e) => t.log('yayın ' + e.message.slice(0, 120)));
  await api.post(`/pos/delivery/${branchId}/menu`, QR); await api.put(`/pos/delivery/${branchId}/kiosk`, { askPlace: true, idleSeconds: 300, callNumber: 'REQUIRED' });
  const prof = await api.post('/pos/terminal-profiles', { businessId, name: 'Kiosk', role: 'KIOSK' });
  for (const [cihaz, w, h] of [['yatay', 1366, 768], ['dikey', 1080, 1920]]) {
    const term = await newTerminal(s.owner, 'K ' + cihaz); await api.patch('/pos/terminals/' + term.id, { profileId: prof.id });
    const { page: p } = await t.newDevice(cihaz, { contextOptions: { viewport: { width: w, height: h } } }); p.setDefaultTimeout(8000); await p.setViewportSize({ width: w, height: h }); await pair(p, term.code).catch(() => {}); await p.reload();
    const B = (n) => p.getByRole('button', { name: n, exact: false }); const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyx79-${cihaz}-${n}.png` });
    await B('Siparişe başla').waitFor({ timeout: 25000 }); await B('Siparişe başla').click(); await B(/Burada yiyeceğim/).click(); await sleep(600); if (await B(/Bütün menü/).count()) await B(/Bütün menü/).first().click(); await sleep(400); await B(/Çay · Sepete ekle/).first().click(); await B(/Kahve · Sepete ekle/).first().click(); await sleep(1300);
    const dil = p.locator('main select').first(); t.log(cihaz + ' diller ' + JSON.stringify(await dil.locator('option').allInnerTexts()));
    for (const l of ['de', 'ar']) { await dil.selectOption(l); await sleep(1200); await foto(l);
      t.log(`${cihaz} ${l}: ` + JSON.stringify(await p.evaluate(() => { const m = document.querySelector('main'); const tr = /[çğışÇĞİŞ]|\b(ürün|adet|Sepet|Servis|numaras|Menü|Not)\b/; const out = []; const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const x = w.currentNode.textContent.trim(); if (x && tr.test(x) && !w.currentNode.parentElement.closest('option,script,style')) out.push(x.slice(0, 50)); } const et = [...m.querySelectorAll('[aria-label],[placeholder]')].map((e) => (e.getAttribute('aria-label') ?? '') + '|' + (e.getAttribute('placeholder') ?? '')).filter((x) => tr.test(x)); return { lang: m.lang, dir: m.dir, tasma: m.scrollWidth - m.clientWidth, kalan: [...new Set(out)], etiket: [...new Set(et)] }; })));
      const ara = p.locator('main input[type=search]'); await ara.fill(l === 'de' ? 'Tee' : 'شاي'); await sleep(500); t.log(`${cihaz} ${l} arama ${await p.locator('main article').count()} sonuç ` + (await p.locator('main article').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 90)); await ara.fill(''); await sleep(300);
      const art = p.locator('.basket').getByRole('button', { name: l === 'de' ? /mehr/ : /زيادة/ }).first(); await art.click(); await sleep(1300); t.log(`${cihaz} ${l} sepet ` + (await p.locator('.basket').innerText()).replace(/\s+/g, ' ').slice(0, 330)); }
    const g = p.locator('.basket input').last(); await g.scrollIntoViewIfNeeded(); await g.fill(cihaz === 'yatay' ? '21' : '22'); await sleep(300); await foto('ar-sepet'); await p.locator('.basket .go').click(); await sleep(2500); await foto('takip'); t.log(cihaz + ' takip: ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 220));
    const y = B(/Yeni sipariş|New order|طلب جديد/); if (await y.count()) await y.first().click(); await sleep(1500); if (await B(/Siparişe başla/).count()) await B(/Siparişe başla/).click(); await sleep(600); t.log(cihaz + ' sonraki misafir: ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 170));
  }
  t.log(JSON.stringify(await sql('SELECT l.name, l.quantity, k.total FROM pos_ticket_lines l JOIN pos_tickets k ON k.id=l.ticket_id WHERE k.branch_id=$1', [branchId])));
} };
