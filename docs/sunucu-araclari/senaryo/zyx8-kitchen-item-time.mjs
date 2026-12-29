/** Mutfakta ürün başına süre: 1 dk ve 30 dk hedefli iki ürün, geç eklenen kalem. */
import { randomUUID } from 'node:crypto';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, pair, sleep, visible } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx8', title: 'Mutfakta ürün başına süre', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals: [till] } = s; const api = ownerApi(owner); const { businessId, branchId } = owner; const id = (n) => s.items[n].id ?? s.items[n];
  const st = await api.post('/pos/stations', { businessId, name: 'Mutfak' }); await api.post('/pos/printers', { branchId, name: 'Mutfak ekranı', kind: 'KDS', connection: 'NONE', stationId: st.id });
  const pr = await api.post('/pos/terminal-profiles', { businessId, name: 'Mutfak', role: 'KDS' }); const kt = await newTerminal(owner, 'Mutfak'); await api.patch(`/pos/terminals/${kt.id}`, { profileId: pr.id });
  await sql('UPDATE pos_menu_items SET prep_minutes = CASE WHEN id = $1 THEN 1 ELSE 30 END WHERE id IN ($1, $2)', [id('Tost'), id('Kahve')]);
  const { page: q } = await t.newDevice('Kasa'); await pair(q, till.code).catch(() => {}); const d = await deviceToken(q); const k = terminalApi(d, await terminalApi(d).login(staff.lead.membershipId, staff.lead.pin));
  const { page: m } = await t.newDevice('Mutfak'); await pair(m, kt.code).catch(() => {}); await m.getByText('Mutfak ekranını aç').click(); await sleep(1500);
  const a = await k.post('/pos/tickets', { clientOpId: randomUUID() }); const tid = a.ticket.id; const ekle = async (...ad) => { for (const n of ad) await k.cmd(tid, { type: 'ADD_ITEM', menuItemId: id(n), quantity: 1 }); await k.cmd(tid, { type: 'SEND' }).catch((e) => t.log('gönder ' + e.message.slice(0, 200))); };
  await ekle('Tost', 'Kahve'); await visible(m.getByText('1 × Kahve'), 15_000); const bak = async (n) => { t.log(n + ': ' + (await m.locator('body').innerText()).replace(/\s+/g, ' ').slice(330, 760)); await m.screenshot({ path: `${process.env.OUT}-zyx8-${n}.png` }); };
  await bak('taze'); await sleep(66_000); await ekle('Su'); await sleep(6000); await bak('dakika');
} };
