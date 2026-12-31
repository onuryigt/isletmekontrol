/** #676: salon doluyken "Masa ver"; masasız kayıt, dolu masa, sonradan verilen masa. EN=390 */
import { sql } from '../lib/db.mjs'; import { ownerApi, terminalApi } from '../lib/http.mjs'; import { deviceToken, pair, sleep } from '../lib/pos.mjs'; import { seed } from '../lib/seed.mjs'; import { randomUUID } from 'node:crypto';
export default { name: 'zyx189', title: 'Sıra: masasız ve dolu masa', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner } = s; const api = ownerApi(owner), B = owner.branchId; await api.put('/modules/RESERVATION', { enabled: true });
  const kok = `/pos/reservations/${B}`, W = `http://127.0.0.1:${process.env.E2E_WEB_PORT}`; const c = await api.get(kok + '/page');
  const pg = await api.put(kok + '/page', { enabled: false, stepMinutes: 30, noticeMinutes: 60, daysAhead: 30, maxParty: 8, durationMinutes: 120, lastMinutes: 60, phone: null, note: null, version: c.version, queue: true }); const token = pg.queueUrl.split('/').pop();
  const gir = async (o) => (await fetch(`${W}/api/public/rezervasyon/sira/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientRequestId: randomUUID(), partySize: 2, name: 'Ece', phone: '05327000909', ...o }) })).json();
  const bul = async (ad) => { const b = await api.get(kok); return [...(b.requests ?? []), ...b.items].find((x) => x.name === ad); };
  const masa = await sql('SELECT id,name FROM pos_tables WHERE branch_id=$1 ORDER BY name', [B]);
  const { page: p } = await t.newDevice('Misafir', { contextOptions: { viewport: { width: 390, height: 844 }, locale: 'tr-TR' } }); let n = 0; p.on('request', (q) => { if (/\/api\/public\/rezervasyon\/istek/.test(q.url())) n++; });
  const oku = async (ad) => t.log(`${ad}: ${(await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(20, 420)} · sorgu ${n}`);
  const r = await gir({}); await p.goto('/rezervasyon/istek/' + encodeURIComponent(r.ref)); await sleep(1500); await oku('sırada');
  let x = await bul('Ece'); await api.post(`${kok}/${x.id}/confirm`, { clientRequestId: randomUUID(), version: x.version }); await sleep(16500); await oku('masasız "Masa ver"'); await p.screenshot({ path: `${process.env.OUT}-zyx189-masasiz.png` });
  n = 0; x = await bul('Ece'); await api.put(`${kok}/${x.id}`, { clientRequestId: randomUUID(), version: x.version, tableIds: [masa[1].id] }); await sleep(33000); await oku('sonra masa verildi, 33 sn bekledi'); await p.reload(); await sleep(1500); await oku('elle yeniledi');
  // Masa başka adisyonla dolu
  const { page: k } = await t.newDevice('Kasa'); await pair(k, s.terminals[0].code).catch(() => {}); const dev = await deviceToken(k); const kasa = terminalApi(dev, await terminalApi(dev).login(s.staff.lead.membershipId, s.staff.lead.pin));
  await kasa.post('/pos/tickets', { clientOpId: randomUUID(), tableId: masa[0].id }); const b = await gir({ name: 'Can', phone: '05327000808' }); const y = await bul('Can'); await api.post(`${kok}/${y.id}/confirm`, { clientRequestId: randomUUID(), version: y.version, tableIds: [masa[0].id] }).catch((e) => t.log('dolu masa ' + e.message.slice(0, 200))); const z = await bul('Can'); t.log('personel listesi tableBusy ' + z.tableBusy);
  await p.goto('/rezervasyon/istek/' + encodeURIComponent(b.ref)); await sleep(1500); await oku('dolu masa verildi');
} };
