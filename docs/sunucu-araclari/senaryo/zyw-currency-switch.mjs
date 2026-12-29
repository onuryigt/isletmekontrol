/** Açık hesap ve açık kasa varken işletmenin para birimi değişirse: satış, kasa ve onay yazıları hangi birimde kalıyor? */
import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyw', title: 'Açık hesap varken para birimi değişimi', timeoutMs: 280_000, async run(t) {
  const { owner, items, terminals: [terminal] } = await seed(); const api = ownerApi(owner); const biz = owner.businessId; const J = (x) => JSON.stringify(x);
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const katil = async (ad, pin) => { const inv = await api.post('/invitations', { email: `e2e-zyw${pin}.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] });
    const k = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: ad, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${k.membershipId}/pin`, { pin }); return k.membershipId; };
  const mine = await katil('Mine Müdür', '8642'); await katil('Okan Müdür', '7531');
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); await pair(p, terminal.code); await enterPin(p, 'Mine Müdür', '8642'); await sleep(1500);
  const cihaz = await deviceToken(p); const k = terminalApi(cihaz, await terminalApi(cihaz).login(mine, '8642')); await k.ensureDrawer();
  const menu = await k.get('/pos/menu/terminal?areaPrices=1&typePrices=1'); const nakit = menu.paymentMethods.find((m) => m.kind === 'CASH'); const id = (n) => items[n].id ?? items[n];
  const ac = async (n) => { const { ticket } = await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() }); await k.cmd(ticket.id, { type: 'ADD_ITEM', menuItemId: id(n), quantity: 1 }); await k.cmd(ticket.id, { type: 'SEND' }).catch(() => {}); return ticket.id; };
  const kayit = async (tid) => (await sql('SELECT k.status, k.total, s.currency, s.status AS satis FROM pos_tickets k LEFT JOIN sales s ON s.id=k.sale_id WHERE k.id=$1', [tid]))[0];
  const ode = (tid) => k.cmd(tid, { type: 'PAY', paymentMethodId: nakit.id });
  const eski = await ac('Tost'); const kapali = await ac('Çay'); await ode(kapali); t.log('önce açık ' + J(await kayit(eski)) + ' kapalı ' + J(await kayit(kapali)));
  t.log('birim değişikliği ' + J(await api.patch(`/businesses/${biz}`, { currency: 'EUR' }).then((b) => b.currency, (e) => e.message)));
  t.log('kasanın gösterdiği birim ' + (await k.get('/pos/menu/terminal?areaPrices=1&typePrices=1')).terminal.currency); await ode(eski); const yeni = await ac('Kahve'); await ode(yeni);
  t.log('geçişte açık olan, euro ekranında ödendi ' + J(await kayit(eski)) + ' | yeni ' + J(await kayit(yeni)));
  const g = await k.get('/pos/receipts'); t.log('liste ' + J(g.rows.map((r) => [r.number, r.total, r.currency ?? 'yok'])) + ' özet ' + J(g.summary));
  const d = await k.get(`/pos/receipts/${kapali}`); t.log('ayrıntı ' + d.currency + ' / ' + d.ticket?.currency + ' | adisyon ucu ' + (await k.get(`/pos/tickets/${kapali}`)).currency);
  const c = await k.get('/pos/drawers').catch((e) => e.message); t.log('kasa ' + J(c).slice(0, 700));
  await api.put('/pos/ops/rules', { businessId: biz, rules: [{ action: 'REFUND', enabled: true, threshold: 100 }] });
  for (const [ad, tid] of [['eski lira', kapali], ['yeni euro', yeni]]) { await sleep(300); await k.cmd(tid, { type: 'REFUND', reason: 'Ürün hatalı' }).then((r) => t.log(ad + ' iade onaysız geçti ' + J(r.ticket?.currency)), (e) => t.log(ad + ' iade ' + (e.message + J(e.body ?? '')).slice(0, 420))); }
  const y = new Date().getFullYear(); const b = await api.get(`/sales-targets/budgets?year=${y}`); t.log('bütçe ' + J({ currency: b.currency, total: b.total, currencyTotals: b.currencyTotals?.length, sube: b.branches.map((x) => [x.currency, x.otherCurrencies, x.year.actual]) }));
} };
