/** Panelden veresiye tahsilatı ve şube fiyat tablosunda bölüm fiyatı (#608). */
import { randomUUID } from 'node:crypto';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx93', title: 'Tam tahsilattan sonra uyarı', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; const Q = `isletme=${businessId}&sube=${branchId}`; const id = (n) => s.items[n].id ?? s.items[n];
  await api.put('/modules/FINANCE', { enabled: true }); await api.put('/pos/ops/policy', { businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
  const m = await addMudur(api, branchId); const { page: a } = await t.newDevice('Kasa'); await pair(a, s.terminals[0].code).catch(() => {}); const dev = await deviceToken(a); const k = terminalApi(dev, await terminalApi(dev).login(m, '8642')); await k.ensureDrawer();
  const m2 = await addMudur(api, branchId, 'Okan Müdür', '7531'); const cari = (await api.post('/pos/payment-methods', { businessId, kind: 'ACCOUNT', name: 'Cari' })).id ?? (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='ACCOUNT'", [businessId]))[0].id;
  const acc = await api.post('/finance/parties', { businessId, name: 'Komşu Ofis', isCustomer: true, isSupplier: false }); const pid = acc.id ?? acc.party?.id; await api.patch(`/finance/parties/${pid}`, { posAccount: true }).catch((e) => t.log('açma ' + e.message.slice(0, 260)));
  const borc = async (n) => { const tk = (await k.post('/pos/tickets', { clientOpId: randomUUID() })).ticket.id; await k.cmd(tk, { type: 'ADD_ITEM', menuItemId: id('Çay'), quantity: n }); await k.cmd(tk, { type: 'PAY', paymentMethodId: cari, amount: n * 2000, partyId: pid, approval: { membershipId: m2, pin: '7531' } }); };
  await borc(5); await borc(10);
  if (process.env.YALNIZ !== 'matris') {}
  const { page: p, context } = await t.newDevice('panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(12000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', async (r) => { if (r.status() >= 400 && /\/api\//.test(r.url())) t.log(r.status() + ' ' + r.url().split('/api')[1].slice(0, 80) + ' ' + (await r.text().catch(() => '')).slice(0, 200)); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500); await p.keyboard.press('Escape');
  const git = async (y) => { await p.goto(y); await sleep(2800); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); }; const met = async (n = 900) => (await p.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(-n); const kac = async () => JSON.stringify(await sql("SELECT kind, amount FROM pos_account_entries WHERE party_id=$1 ORDER BY created_at", [pid]).catch((e) => e.message));
  await git(`/panel/finans/cariler/${pid}?${Q}&sekme=tahsilat`); t.log('sekme ' + await met(900)); await p.screenshot({ path: `${O}-zyx93-tahsilat.png`, fullPage: true });
  const kutu = () => p.getByRole('checkbox', { name: /^#\d+ seç/ }); const oku = async (ad) => t.log(ad + ' | ' + (await p.getByRole('alert').allInnerTexts()).join(' | ').slice(0, 300) + ' | tutar=' + await p.getByRole('textbox', { name: /^Tutar/ }).inputValue().catch(() => 'yok'));
  await kutu().last().click(); await sleep(400); await oku('seçildi');
  // Kendi tahsilatı: yanıttan önce liste yenilenmiş gibi geç yanıt
  if (process.env.GEC) await context.route(/\/collect$/, async (r) => { const y = await r.fetch(); await sleep(2500); await r.fulfill({ response: y }); });
  await p.getByRole('button', { name: 'Tahsil et' }).dblclick(); for (const ms of [300, 500, 800, 1500, 2500]) { await sleep(ms); await oku('tahsil+' + ms); }
  // Başka yerden kapanınca
  await kutu().last().click(); await sleep(300); const tek = await api.get(`/pos-admin/branches/${branchId}/accounts/${pid}/open-tickets`); const x = tek.items[0];
  await api.post(`/pos-admin/branches/${branchId}/accounts/${pid}/collect`, { clientRequestId: randomUUID(), sessionId: tek.sessionId, amount: x.due, tickets: [{ id: x.id, amount: x.due }], method: tek.methods[0].key }).catch((e) => t.log('dış tahsilat ' + e.message.slice(0, 200)));
  await p.getByRole('button', { name: 'Tahsil et' }).click().catch(() => {}); await sleep(2500); await oku('dışarıdan kapandı'); t.log('kayıt ' + JSON.stringify(await sql('SELECT kind, amount FROM pos_account_entries WHERE party_id=$1 ORDER BY created_at', [pid]))); await p.screenshot({ path: `${O}-zyx93.png`, fullPage: true });
} };
