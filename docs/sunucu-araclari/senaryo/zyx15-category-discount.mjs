/** Kategoriye göre indirim: önizleme sunucunun yazdığı tutarla aynı mı; adisyon, toplu seçim, ek indirim, menüden kalkan ürün. */
import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { addItem, deviceToken, enterPin, goFloor, noPendingLines, openTable, pair, sleep, until } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx15', title: 'Kategoriye göre indirim kasada', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const id = (n) => s.items[n].id ?? s.items[n];
  await sql('UPDATE pos_settings SET settings = settings WHERE business_id=$1', [businessId]).catch(() => {});
  const cat = async (n) => (await sql('SELECT id FROM pos_menu_categories WHERE business_id=$1 AND name=$2', [businessId, n]))[0].id;
  const icecek = await cat('İçecekler'); const sicak = (await api.post('/pos/menu/categories', { businessId, name: 'Sıcak içecekler', parentId: icecek })).id;
  for (const n of ['Çay', 'Kahve']) await api.patch(`/pos/menu/items/${id(n)}`, { menuCategoryId: sicak });
  const ind = (name, value, categoryRates, scope = 'ANY') => api.post('/pos/ops/discounts', { businessId, name, type: 'PERCENT', value, scope, categoryRates });
  await ind('Yalnız içecek', 0, [{ categoryId: icecek, value: 3333 }]);
  await ind('Karışık', 1000, [{ categoryId: icecek, value: 5000 }, { categoryId: sicak, value: 0 }]);
  const inv = await api.post('/invitations', { email: `e2e-8642.${Date.now()}@ornek.test`, roleId: (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü').id, units: [{ branchId }] });
  const m = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${m.membershipId}/pin`, { pin: '8642' });
  const { page: p } = await t.newDevice('Kasa'); p.setDefaultTimeout(12000); await p.goto('/kasa'); await pair(p, s.terminals[0].code).catch(() => {});
  await enterPin(p, 'Mine Müdür', '8642');
  const dlg = () => p.getByRole('dialog').last(); const T = async (l) => (await l.innerText().catch((e) => e.message.slice(0, 80))).replace(/\s+/g, ' ');
  const kapali = () => until(async () => !(await p.getByRole('dialog').count()), { message: 'pencere kapanmadı' });
  const satir = async (id) => JSON.stringify(await sql('SELECT name, total, discount_name, discount_value FROM pos_ticket_lines WHERE ticket_id=$1 ORDER BY created_at', [id])) + ' toplam ' + JSON.stringify((await sql('SELECT total FROM pos_tickets WHERE id=$1', [id]))[0]);
  const son = async () => (await sql('SELECT id FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [branchId]))[0].id;
  const menu = async (ne) => { await kapali(); await until(async () => (await dlg().locator('button', { hasText: ne }).count()) || (await p.keyboard.press('F6'), await sleep(500), false), { message: `${ne} yok` }); await dlg().locator('button', { hasText: ne }).first().click(); await sleep(600); };
  const sec = async (ad) => { const tab = dlg().getByRole('tab', { name: /Tanımlı/ }); if (await tab.count()) await tab.click(); await dlg().getByRole('radio', { name: new RegExp(`^${ad}`) }).click(); await sleep(300); };
  const uygula = async () => { const b = dlg().locator('button', { hasText: /^İndirim uygula/ }); t.log('düğme ' + await T(b) + ' kapalı=' + await b.isDisabled()); if (await b.isDisabled()) return false; await b.dblclick().catch(() => {}); await sleep(1800); if (/Yönetici onayı/.test(await T(dlg()))) t.log('ONAY ' + (await T(dlg())).slice(0, 200)); return true; };
  // 1 bütün adisyon
  await goFloor(p); await openTable(p, 'Masa 1'); for (const u of ['Çay', 'Su', 'Tost']) await addItem(p, u); await until(() => noPendingLines(p), { message: 'gitmedi' }); let a = await son();
  await menu('Adisyon indirimi'); await sec('Yalnız içecek'); t.log('1 ' + (await T(dlg())).slice(0, 700)); await p.screenshot({ path: `${process.env.OUT}-zyx15-adisyon.png` }); await uygula(); t.log('1 sunucu ' + await satir(a));
  t.log('1 ekran ' + (await T(p.locator('body'))).match(/Ara toplam.*?Toplam[^A-Za-z]*/)?.[0]);
  // tekrar: yalnız indirimsiz kalemlere
  await addItem(p, 'Kahve'); await until(() => noPendingLines(p), { message: 'gitmedi' }); await menu('Adisyon indirimi'); await sec('Yalnız içecek'); t.log('2 ' + (await T(dlg())).slice(0, 500)); await uygula(); t.log('2 sunucu ' + await satir(a));
  // toplu seçim: uygun olmayan kalem
  await p.keyboard.press('Escape'); await p.getByRole('button', { name: 'Onayla ve çık' }).click(); await sleep(2500);
  await openTable(p, 'Masa 2'); for (const u of ['Çay', 'Su', 'Tost']) await addItem(p, u); await until(() => noPendingLines(p), { message: 'gitmedi' }); a = await son();
  await menu('Toplu işlem'); for (const c of await dlg().getByRole('checkbox').all()) if (!(await c.isChecked())) await c.click(); t.log('3 ' + (await T(dlg())).slice(0, 400)); await dlg().getByRole('button', { name: 'İndirim uygula', exact: true }).click(); await sleep(500);
  await sec('Karışık'); t.log('3 ' + (await T(dlg())).slice(0, 500)); await uygula(); await sec('Yalnız içecek'); await uygula(); t.log('3 sunucu ' + await satir(a)); await p.keyboard.press('Escape'); await sleep(400); await p.keyboard.press('Escape'); await sleep(400);
  // 4 satıştan kalkan ürün ve gizlenen kategori; kasa yeniden açılınca menüde olmazlar
  const dene = async (ad, once, sonra) => { await once(); await p.reload(); await sleep(3000); await enterPin(p, 'Mine Müdür', '8642').catch(() => {}); if (!(await p.getByText('Masa 2').count())) t.log('masa açık değil');
    await menu('Adisyon indirimi'); await sec('Yalnız içecek'); t.log(`${ad} menüde Tost=${(await T(p.locator('main').first())).includes('Yiyecekler')} ` + (await T(dlg())).slice(0, 420)); await p.screenshot({ path: `${process.env.OUT}-zyx15-${ad}.png` });
    const cihaz = await deviceToken(p); if (ad === 'arsiv') { const k = terminalApi(cihaz, await terminalApi(cihaz).login(m.membershipId, '8642')); const d = (await sql("SELECT id FROM pos_discounts WHERE business_id=$1 AND name='Yalnız içecek'", [businessId]))[0].id; t.sunucu = () => k.cmd(a, { type: 'DISCOUNT', discountId: d }).then(() => 'kabul', (e) => e.message); }
    if (await uygula()) t.log(ad + ' sunucu ' + await satir(a)); else { await p.keyboard.press('Escape'); await sleep(400); t.log(ad + ' sunucuya doğrudan: ' + await t.sunucu?.() + ' ' + await satir(a)); } await sonra(); };
  const tost = `/pos/menu/items/${id('Tost')}`; const kat = `/pos/menu/categories/${sicak}`;
  await dene('arsiv', () => api.patch(tost, { archived: true }), () => api.patch(tost, { archived: false }));
  await sql('UPDATE pos_ticket_lines SET discount_type=NULL, discount_value=0, discount_name=NULL, discount_id=NULL WHERE ticket_id=$1', [a]).catch((e) => t.log(e.message));
  await dene('gizli', () => api.patch(kat, { showOnPos: false }), () => api.patch(kat, { showOnPos: true }));
} };
