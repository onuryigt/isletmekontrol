/** Görünecek bölüm seçimi kesintide: seçim korunur, sonradan silinen bölüm salonu boş bırakmaz, açılışta da aynı kalır. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { enterPin, goFloor, pair, sleep, TEXT, waitBackOnline, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx5', title: 'Görünecek bölümler kesintide', timeoutMs: 260_000, async run(t) {
  const { owner, staff, terminals: [terminal] } = await seed(); const api = ownerApi(owner); const id = {};
  for (const [ad, on] of [['Bahçe', 'B'], ['Teras', 'T']]) { const a = await api.post('/pos/areas', { branchId: owner.branchId, name: ad }); id[ad] = a.id; await api.put(`/pos/areas/${a.id}/layout`, { layoutVersion: 1, tables: [1, 2].map((n) => ({ name: `${on}${n}`, shape: 'RECT', x: n * 3, y: 0, w: 2, h: 2, rotation: 0, seats: 4 })), fixtures: [] }); }
  const { page: k, context } = await t.newDevice('Kasa'); k.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(k, terminal.code);
  const tid = (await sql("SELECT id FROM pos_terminals WHERE account_id = $1 AND name LIKE 'Kasa A%'", [owner.accountId]))[0].id; const ayar = (s) => api.patch(`/pos/terminals/${tid}`, { settings: s });
  const yaz = async (ad) => { await sleep(1500); t.log(`${ad}: ` + (await k.locator('body').innerText()).replace(/\s+/g, ' ').replace(/^.*?Masalar /, '').slice(0, 170)); };
  const kes = async () => { await context.setOffline(true); await waitConn(k, TEXT.offline, 12000); }; const don = async () => { await context.setOffline(false); await waitBackOnline(k); await sleep(2500); };
  await ayar({ areaIds: [id['Bahçe']] }); await sleep(1500); await enterPin(k, staff.waiter.name, staff.waiter.pin); await goFloor(k); await waitOfflineReady(k, { requireIdb: false }); await yaz('Bahçe, açık'); await kes(); await yaz('Bahçe, kesinti');
  await ayar({ areaIds: [id.Teras] }); await don(); await yaz('Teras yapıldı, bağlantı döndü'); await kes(); await yaz('Teras, kesinti'); await don();
  await sql('UPDATE pos_areas SET archived_at = now() WHERE id = $1', [id.Teras]); await k.reload(); await sleep(2500); await enterPin(k, staff.waiter.name, staff.waiter.pin).catch(() => {}); await goFloor(k).catch(() => {}); await yaz('Teras silindi, açık'); await waitOfflineReady(k, { requireIdb: false }); await kes(); await yaz('Teras silindi, kesinti');
  await don(); await api.put('/pos/settings', { businessId: owner.businessId, settings: { customItems: true } }); await sleep(2500); await yaz('başka ayar değişti, açık'); await kes(); await yaz('başka ayar değişti, kesinti'); await k.reload(); await sleep(3000); await enterPin(k, staff.waiter.name, staff.waiter.pin).catch((e) => t.log(e.message.slice(0, 90))); await goFloor(k).catch(() => {}); await yaz('kesintide yeniden açıldı'); await context.setOffline(false);
} };
