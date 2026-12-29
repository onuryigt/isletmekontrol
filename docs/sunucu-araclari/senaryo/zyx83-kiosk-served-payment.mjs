/** Kiosk: teslimden sonra kasada ödenen tutar yeniden istenmez, iade görünür, 20 saniyede sıfırlanınca sorgu durur (#600). */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
const QR = { published: true, orders: true, calls: true, gps: false, showRequestPrice: true, validateProductRequest: false, start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: [], kiosk: true, direct: true };
export default { name: 'zyx83', title: 'Kioskta teslimden sonra ödeme ve iade', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId, businessId } = s.owner; const uye = await addMudur(api, branchId); await api.put('/modules/QR', { enabled: true });
  await api.post(`/pos/delivery/${branchId}/menu`, QR); await api.put(`/pos/delivery/${branchId}/kiosk`, { askPlace: false, idleSeconds: 300, callNumber: 'OFF' });
  const prof = await api.post('/pos/terminal-profiles', { businessId, name: 'Kiosk', role: 'KIOSK' }); const term = await newTerminal(s.owner, 'K'); await api.patch('/pos/terminals/' + term.id, { profileId: prof.id });
  const { page: b } = await t.newDevice('Kasa'); await pair(b, s.terminals[0].code).catch(() => {}); const bd = await deviceToken(b); const k = terminalApi(bd, await terminalApi(bd).login(uye, '8642')); await k.ensureDrawer(); const nakit = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods.find((m) => m.kind === 'CASH');
  const { page: p, context } = await t.newDevice('K', { contextOptions: { viewport: { width: 1080, height: 1920 } } }); p.setDefaultTimeout(9000); await p.setViewportSize({ width: 1080, height: 1920 }); await pair(p, term.code).catch(() => {});
  let ek = null; await context.route(/kiosk\/order(\?|$)/, async (r) => { const x = await r.fetch(); const j = await x.json(); await r.fulfill({ response: x, json: ek ? { ...j, loyalty: ek } : j }); });
  let od, durum, say = 0; p.on('request', (r) => { if (/kiosk\/track/.test(r.url())) say++; }); await context.route(/kiosk\/track(\?|$)/, async (r) => { if (od === 'KES') return r.abort(); const x = await r.fetch(); const j = await x.json(); await r.fulfill({ response: x, json: { ...j, ...(durum ? { status: durum } : {}), ...(od === undefined ? {} : { payment: od }) } }); });
  await p.reload(); const B = (n) => p.getByRole('button', { name: n, exact: false }); const yaz = async (n) => t.log(n + ': ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').replace('Alçak ekran Büyük yazı ', '').slice(0, 260) + ' | düğme ' + await B('Yeni sipariş').count());
  const sip = async (l) => { ek = l; await B('Siparişe başla').waitFor({ timeout: 25000 }); await B('Siparişe başla').click(); await sleep(600); if (await B(/Bütün menü/).count()) await B(/Bütün menü/).first().click(); await B(/Çay · Sepete ekle/).first().click(); await sleep(1400); await B('Siparişi gönder').click(); await sleep(2200); return (await sql('SELECT id, version, total FROM pos_tickets WHERE branch_id=$1 ORDER BY created_at DESC LIMIT 1', [branchId]))[0]; };
  const bitir = async () => { await B('Yeni sipariş').click(); await sleep(1200); };
  await sip({ amount: 500, remaining: 1500, paid: false }); durum = 'SERVED'; od = { amount: 500, points: 5, remaining: 1500, paid: false, refunded: 0 }; await sleep(2600); await yaz('teslim, borç var');
  od = { amount: 500, points: 5, remaining: 0, paid: true, refunded: 0 }; await sleep(4500); await yaz('teslimden sonra ödendi');
  od = { amount: 500, points: 5, remaining: 0, paid: true, refunded: 1500 }; await sleep(4500); await yaz('iade edildi');
  await B('Siparişe başla').waitFor({ timeout: 20000 }); const x = say; await sleep(9000); t.log('başa döndükten sonra yeni sorgu ' + (say - x)); await yaz('başta');
} };
