import assert from 'node:assert/strict';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, lockScreen, openTable, pair, sleep, TEXT, visible, waitBackOnline, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zy', title: 'Terminalin açılış bölümü: panelden seçim, siparişten dönüş, yeniden giriş, kesinti, kaldırılan bölüm', timeoutMs: 280_000, async run(t) {
  const { owner, staff, terminals: [terminal] } = await seed(); const api = ownerApi(owner);
  for (const [ad, on] of [['Bahçe', 'B'], ['Teras', 'T']]) { const a = await api.post('/pos/areas', { branchId: owner.branchId, name: ad }); await api.put(`/pos/areas/${a.id}/layout`, { layoutVersion: 1, tables: [1, 2].map((n) => ({ name: `${on}${n}`, shape: 'RECT', x: n * 3, y: 0, w: 2, h: 2, rotation: 0, seats: 4 })), fixtures: [] }); }
  const alan = Object.fromEntries((await sql('SELECT id, name FROM pos_areas WHERE account_id = $1', [owner.accountId])).map((x) => [x.name, x.id]));
  const { page: p } = await t.newDevice('Panel'); const { page: k, context } = await t.newDevice('Kasa'); for (const x of [p, k]) x.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const shot = (x, n) => x.screenshot({ path: `${process.env.OUT}-zy-${n}.png` });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1000);
  await p.goto(`/panel/satis-ekrani/terminaller?isletme=${owner.businessId}&sube=${owner.branchId}`); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 4000 }).catch(() => {});
  const ayar = async (ad, n) => { await p.getByRole('button', { name: /bu terminale özel ayarlar/ }).first().click(); const d = p.getByRole('dialog'); await visible(d, 8000); await sleep(1500); const s = d.getByRole('combobox', { name: /Açılış bölümü/ }); await s.scrollIntoViewIfNeeded(); await shot(p, n); await s.click(); t.log('seçenekler ' + (await p.getByRole('option').allInnerTexts()).join(' | ')); await p.getByRole('option', { name: ad }).click(); await d.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500); };
  await pair(k, terminal.code); await ayar('Teras', 'panel'); t.log('kayıt ' + JSON.stringify(await sql('SELECT settings FROM pos_terminals WHERE account_id = $1', [owner.accountId])));
  const salon = async () => { await sleep(900); return (await k.locator('button[aria-label]').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')))).filter((x) => /^(Masa \d|B\d|T\d)/.test(x)).map((x) => x.split(',')[0]).slice(0, 2).join('+'); };
  const sekme = (ad) => k.getByRole('button', { name: new RegExp('^' + ad) }).or(k.getByRole('tab', { name: new RegExp('^' + ad) })).first();
  const gir = async (kim) => { await enterPin(k, kim.name, kim.pin); await goFloor(k); };
  await gir(staff.waiter); await shot(k, 'kasa'); t.log('giriş ' + await salon()); await sekme('Bahçe').click(); t.log('Bahçe seçildi ' + await salon()); await sleep(1000); t.log('yenilemeden sonra ' + await salon());
  await openTable(k, 'B1'); await addItem(k, 'Çay'); await sleep(800); await k.getByRole('button', { name: 'Masalar', exact: true }).first().click(); await k.getByRole('button', { name: 'Onayla ve çık' }).click({ timeout: 5000 }).catch(() => {}); await goFloor(k); t.log('siparişten dönüş ' + await salon());
  await k.getByText('Benim masalarım').first().click(); t.log('benim masalarım ' + await salon()); await k.getByText('Bahçe · B1').first().click(); await sleep(800); await k.getByRole('button', { name: 'Masalar', exact: true }).first().click(); await goFloor(k); t.log('benim masalarımdan sipariş, dönüş ' + await salon());
  await sekme('Bahçe').click(); await lockScreen(k); await gir(staff.lead); t.log('başka kişi ' + await salon()); await lockScreen(k); await gir(staff.waiter); t.log('aynı garson yeniden ' + await salon());
  await waitOfflineReady(k, { requireIdb: false }); await sekme('Bahçe').click(); await context.setOffline(true); await waitConn(k, TEXT.offline, 8000); t.log('kesintide ' + await salon()); await openTable(k, 'B2'); await sleep(500); await goFloor(k).catch(() => {}); t.log('kesintide masadan dönüş ' + await salon()); await context.setOffline(false); await waitBackOnline(k);
  await api.patch(`/pos/terminals/${(await sql("SELECT id FROM pos_terminals WHERE account_id = $1 AND name LIKE 'Kasa A%'", [owner.accountId]))[0].id}`, { settings: { startAreaId: alan.Teras, areaIds: [alan.Salon ?? Object.values(alan)[0], alan['Bahçe']] } }); await lockScreen(k); await gir(staff.waiter); t.log('Teras gizlenince ' + await salon()); 
  await p.reload(); await sleep(2500); await ayar('Bahçe', 'gizli'); await lockScreen(k); await gir(staff.waiter); t.log('Bahçe seçilince ' + await salon()); t.log('kayıt ' + JSON.stringify(await sql('SELECT settings FROM pos_terminals WHERE account_id = $1', [owner.accountId])));
} };
