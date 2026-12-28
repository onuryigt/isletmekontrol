import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { id: joined.membershipId };
}
export default { name: 'zy2', title: 'Cariye yazılan satış, carinin aldığı ürünler sekmesinde görünür', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner); const biz = owner.businessId; const adim = async (ad, f) => { try { await f(); } catch (e) { t.log('✗ ' + ad + ': ' + e.message.split('\n').slice(0, 3).join(' ').slice(0, 300)); await p.screenshot({ path: `${process.env.OUT}-zy2-hata-${ad}.png` }); await p.keyboard.press('Escape'); } };
  for (const m of ['STOCK', 'AI', 'FINANCE']) await api.put('/modules/' + m, { enabled: true }).catch((e) => t.log(m + ' ' + e.message));
  const unitId = (await api.get('/stock/units')).items.find((u) => u.abbreviation === 'adet').id; const cat = await api.post('/stock/categories', { businessId: biz, name: 'Hammadde' }); const ekmek = await api.post('/stock/products', { businessId: biz, categoryId: cat.id, name: 'Ekmek', unitId, type: 'RAW' });
  const wh = (await api.get(`/stock/warehouses?businessId=${biz}`)).items.find((w) => w.branchId === owner.branchId); const gun = new Date().toISOString().slice(0, 10);
  for (const f of [500, 550]) { await api.post('/stock/entries', { warehouseId: wh.id, entryDate: gun, lines: [{ productId: ekmek.id, quantity: 10, unitId, unitPrice: f }] }); await sleep(300); }
  const tost = s.items.Tost.id ?? s.items.Tost; const key = (await sql('SELECT product_key FROM pos_menu_items WHERE id = $1', [tost]))[0].product_key; await api.post('/stock/recipes', { businessId: biz, kind: 'MENU', name: 'Tost', productKey: key, lines: [{ productId: ekmek.id, quantity: 2, unitId }] });
  const { page: p, context } = await t.newDevice('Panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && r.request().method() !== 'GET') r.text().then((x) => t.log('RET ' + r.status() + ' ' + r.url().slice(-50) + ' ' + x.slice(0, 160))).catch(() => {}); });
  const pic = (n) => p.screenshot({ path: `${process.env.OUT}-zy2-${n}.png` }); const git = async (u) => { await p.goto(u + (u.includes('?') ? '&' : '?') + `isletme=${biz}`); await sleep(2200); await p.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 1000 }).catch(() => {}); };
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/); await sleep(1000);
  await adim('cari', async () => { await api.put('/pos/ops/policy', { businessId: biz, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }); const m = await addManager(api, owner.branchId); const { page: a } = await t.newDevice('A'); await pair(a, terminal.code); const cihaz = await (await import('../lib/pos.mjs')).deviceToken(a); const lead = { api: terminalApi(cihaz, await terminalApi(cihaz).login(m.id, '8642')) }; await lead.api.ensureDrawer(); const yontem = (await api.post('/pos/payment-methods', { businessId: biz, kind: 'ACCOUNT', name: 'Cari' })).id; const hesap = await lead.api.post('/pos/accounts', { name: 'Uncu Ofis' }); const pid = hesap.partyId ?? hesap.id;
    const sef = { api: terminalApi(cihaz, await terminalApi(cihaz).login(s.staff.lead.membershipId ?? s.staff.lead.id, s.staff.lead.pin)) }; const tk = await sef.api.post('/pos/tickets', { clientOpId: crypto.randomUUID() }); const cay = s.items['Çay'].id ?? s.items['Çay']; await sef.api.cmd(tk.ticket.id, { type: 'ADD_ITEM', menuItemId: cay, quantity: 3 }); await sef.api.cmd(tk.ticket.id, { type: 'PAY', paymentMethodId: yontem, amount: 6000, partyId: pid, approval: { membershipId: m.id, pin: '8642' } }); await sleep(1500);
    await git(`/panel/finans/cariler/${pid}?sekme=urunler`); const tab = p.getByRole('tab', { name: /ürün/i }); t.log('cari sekmeleri ' + (await p.getByRole('tab').allInnerTexts()).join('|')); if (await tab.count()) await tab.first().click(); await sleep(1500); await pic('cari'); t.log('cari ' + (await p.locator('main').last().innerText()).replace(/\s+/g, ' ').slice(-400)); });
} };
