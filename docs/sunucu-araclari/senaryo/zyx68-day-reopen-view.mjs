/** Yeniden açılan iş günü (#584): iki kasa, iki kapanış; panel ve kasa hareketleri. */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx68', title: 'Yeniden açılan gün', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const uye = await addMudur(api, branchId); const O = process.env.OUT;
  await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Paket kasası' }); const { tills } = await api.get(`/pos-admin/drawers/${branchId}/tills`); const ana = tills.find((x) => x.main), pk = tills.find((x) => !x.main);
  const pt = await newTerminal(s.owner, 'Paket'); await api.patch(`/pos/terminals/${pt.id}`, { drawerId: pk.id });
  const cihaz = async (ad, kod) => { const { page } = await t.newDevice(ad); await pair(page, kod).catch(() => {}); return { page, d: await deviceToken(page) }; }; const A = await cihaz('A', s.terminals[0].code), B = await cihaz('B', pt.code);
  const giris = async (x) => terminalApi(x.d, await terminalApi(x.d).login(uye, '8642'));
  const tur = async (n, para) => { let ka = await giris(A), kb = await giris(B); await ka.post(`/pos/drawers/${ana.id}/open`, { opening: 10000 }); await kb.post(`/pos/drawers/${pk.id}/open`, { opening: 0 });
    const son = async (k, id, cash, endDay) => { const g = await k.get('/pos/day-end?drawerId=' + id); return k.post(`/pos/drawers/${id}/close`, { sessionId: g.session.id, cash, banks: [], mobile: 0, carryOver: 0, endDay, reason: 'Deneme' }).then((r) => `tamam ${r.closed ?? ''}`, (e) => e.message.slice(0, 220)); };
    t.log(`${n} paket: ` + await son(kb, pk.id, 0, false)); t.log(`${n} ana: ` + await son(ka, ana.id, para, true)); };
  await tur(1, 10000); let k = await giris(A); let g = await k.get('/pos/day-end'); t.log('kapalı ' + JSON.stringify({ closed: g.closed, can: g.canReopenDay, day: g.day, part: g.part, dayReopen: g.dayReopen }));
  t.log('aç ' + JSON.stringify(await k.post('/pos/day-end/reopen', { reason: 'Geç gelen <b>masa</b>\nikinci satır' }))); await tur(2, 10000); k = await giris(A);
  t.log('aç2 ' + JSON.stringify(await k.post('/pos/day-end/reopen', { reason: 'Uzun neden '.repeat(26).trim() })));
  const kayit = await sql('SELECT part, closed_at, reopened_at, reopened_by FROM pos_drawer_days WHERE branch_id=$1 ORDER BY part', [branchId]); t.log(JSON.stringify(kayit));
  const { page: p } = await t.newDevice('panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  await p.goto(`${process.env.YOL || '/panel/satis-ekrani/kasa'}?isletme=${businessId}&sube=${branchId}`); await sleep(3500); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {});
  const kart = p.getByRole('region', { name: /^İş günü/ }); t.log('kart sayısı ' + await kart.count()); if (await kart.count()) { await kart.first().scrollIntoViewIfNeeded(); t.log('kart: ' + (await kart.first().innerText()).replace(/\s+/g, ' ')); await p.screenshot({ path: `${O}-zyx68-panel.png` }); await p.setViewportSize({ width: 390, height: 844 }); await sleep(800); await kart.first().scrollIntoViewIfNeeded(); t.log('telefonda taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await p.screenshot({ path: `${O}-zyx68-telefon.png` }); }
  const q = A.page; await enterPin(q, 'Mine Müdür', '8642'); await q.getByRole('button', { name: 'Diğer işlemler' }).click(); await q.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1500); const D = q.getByRole('dialog').last(); await D.getByRole('tab', { name: 'Hareketler' }).click(); await sleep(1200); t.log('hareketler: ' + (await D.innerText()).replace(/\s+/g, ' ').slice(-700)); t.log('ham kod ' + /DAY_REOPEN/.test(await D.innerText()));
} };
