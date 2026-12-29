/** Lirayla yüklenen hediye kartı, işletme avroya geçince avro gibi harcanabiliyor mu? */
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { call } from '../lib/http.mjs';
import { PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx2', title: 'Birim değişince hediye kartı bakiyesi', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner); const biz = owner.businessId;
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü'); const kisi = {};
  for (const [ad, pin] of [['Mine Müdür', '8642'], ['Okan Müdür', '7531']]) { const inv = await api.post('/invitations', { email: `e2e-zyx1${pin}.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] });
    const k = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: ad, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${k.membershipId}/pin`, { pin }); kisi[ad] = k.membershipId; }
  await api.put('/pos/settings', { businessId: biz, settings: { looseRefund: true } });
  const { page } = await t.newDevice('Kasa'); await pair(page, terminal.code).catch(() => {}); await sleep(800);
  const dev = await deviceToken(page); const k = terminalApi(dev, await terminalApi(dev).login(kisi['Mine Müdür'], '8642'));
  const dene = (p) => p.then((x) => x, (e) => ({ HATA: String(e.message).replace(/\s+/g, ' ').slice(0, 260) })); const J = (x) => String(JSON.stringify(x)).slice(0, 420); const tost = s.items.Tost.id ?? s.items.Tost;
  const nakit = async () => (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH' LIMIT 1", [biz]))[0].id;
  for (const m of ['FINANCE', 'LOYALTY', 'POS']) await api.put(`/modules/${m}`, { enabled: true }).catch(() => {});
  const g = await api.post('/finance/gift-cards/groups', { businessId: biz, name: 'Hediye' }); const gid = g.id ?? g.group?.id; await api.post('/finance/gift-cards/cards/import', { requestId: randomUUID(), groupId: gid, cards: [{ number: 'KART1001' }] });
  await k.ensureDrawer(); const kart = async (x = k) => (await x.post('/pos/gift-cards/lookup', { number: 'KART1001' })).card; const c = await kart(); const seans = (await k.get('/pos/day-end')).session?.id;
  t.log('yükleme ' + J(await dene(k.post(`/pos/gift-cards/${c.id}/load`, { clientRequestId: randomUUID(), amount: 10000, method: 'CASH', sessionId: seans })))); t.log('lira kart ' + J((await kart()).balance));
  const ad = await k.post('/pos/tickets', { clientOpId: randomUUID() }); await k.cmd(ad.ticket.id, { type: 'ADD_ITEM', menuItemId: tost, quantity: 1 }); t.log('lira satış ' + J(await dene(k.cmd(ad.ticket.id, { type: 'PAY', paymentMethodId: await nakit(), amount: 9000, tendered: 9000 })).then((x) => x.ticket?.status ?? x)));
  const did = (await k.get('/pos/day-end')).id; const sid = (await k.get('/pos/day-end')).session?.id; t.log('kasa kapat ' + J(await dene(k.post(`/pos/drawers/${did}/close`, { sessionId: sid, cash: 19000, banks: [], mobile: 0, carryOver: 0, endDay: false, reason: 'Deneme' })).then((x) => x.HATA ?? 'kapandı')));
  t.log('birim ' + J(await dene(api.patch(`/businesses/${biz}`, { currency: 'EUR' })).then((x) => x.HATA ?? x.currency)));
  const k2 = terminalApi(dev, await terminalApi(dev).login(kisi['Mine Müdür'], '8642')); await dene(k2.ensureDrawer()); t.log('avro kart ' + J(await dene(kart(k2)).then((x) => x.HATA ?? x.balance)));
  const y = await dene(k2.post('/pos/tickets', { clientOpId: randomUUID() })); if (y.HATA) return t.log('adisyon ' + y.HATA); await k2.cmd(y.ticket.id, { type: 'ADD_ITEM', menuItemId: tost, quantity: 1 });
  const hm = (await sql("SELECT id, kind, name FROM pos_payment_methods WHERE business_id=$1", [biz])); t.log('yöntem ' + J(hm.map((x) => x.kind + ' ' + x.name))); const hed = hm.find((x) => /GIFT/.test(x.kind)) ?? hm.find((x) => /Hediye/.test(x.name));
  t.log('avro adisyonu lira kartıyla öde ' + J(await dene(k2.cmd(y.ticket.id, { type: 'PAY', paymentMethodId: hed?.id, amount: 9000, giftCardNumber: 'KART1001' })).then((x) => x.HATA ?? { durum: x.ticket?.status, birim: x.ticket?.currency }))); t.log('kart sonra ' + J(await dene(kart(k2)).then((x) => x.balance ?? x)));
  t.log('satışlar ' + J(await sql('SELECT currency, total FROM sales WHERE branch_id=$1 ORDER BY created_at', [owner.branchId])));
} };
