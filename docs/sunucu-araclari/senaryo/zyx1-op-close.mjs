/** Fişsiz iade ve zayinin sunucu sözleşmesi: beklenen birim, kapatma, geç gelen istek, yarış, ödeme kimliği, birim değişimi. */
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
import { deviceToken, pair, sleep } from '../lib/pos.mjs';
import { call } from '../lib/http.mjs';
import { PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyx1', title: 'İşlem kapatma ve beklenen birim', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner); const biz = owner.businessId;
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü'); const kisi = {};
  for (const [ad, pin] of [['Mine Müdür', '8642'], ['Okan Müdür', '7531']]) { const inv = await api.post('/invitations', { email: `e2e-zyx1${pin}.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] });
    const k = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: ad, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${k.membershipId}/pin`, { pin }); kisi[ad] = k.membershipId; }
  await api.put('/pos/settings', { businessId: biz, settings: { looseRefund: true } });
  const { page } = await t.newDevice('Kasa'); await pair(page, terminal.code).catch(() => {}); await sleep(800);
  const dev = await deviceToken(page); const k = terminalApi(dev, await terminalApi(dev).login(kisi['Mine Müdür'], '8642'));
  const dene = (p) => p.then((x) => x, (e) => ({ HATA: String(e.message).replace(/\s+/g, ' ').slice(0, 260) })); const J = (x) => String(JSON.stringify(x)).slice(0, 420);
  const menu = await k.get('/pos/menu/terminal?areaPrices=1&typePrices=1'); t.log('bayrak ' + menu.terminal.acceptsExpectedCurrency + ' ' + menu.terminal.currency); const tost = s.items.Tost.id ?? s.items.Tost;
  await k.ensureDrawer(); const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH' LIMIT 1", [biz]))[0].id;
  const iade = (id, ek = {}) => ({ clientOpId: id, items: [{ menuItemId: tost, quantity: 1 }], methodId: nakit, amount: 6000, reason: 'Ürün hatalı', approval: { membershipId: kisi['Okan Müdür'], pin: '7531' }, ...ek });
  const zayi = (id, ek = {}) => ({ clientOpId: id, items: [{ menuItemId: tost, quantity: 1 }], reason: 'Son kullanma tarihi geçti', ...ek });
  const say = async () => J(await sql('SELECT (SELECT count(*)::int FROM pos_refunds WHERE branch_id=$1) iade, (SELECT count(*)::int FROM pos_ticket_events e JOIN pos_tickets p ON p.id=e.ticket_id WHERE p.branch_id=$1 AND e.type=\'WASTE_LINE\') zayi, (SELECT count(*)::int FROM audit_logs WHERE action=\'pos.op_closed\' AND account_id=(SELECT account_id FROM businesses WHERE id=$2)) kapanan', [owner.branchId, biz]));
  t.log('yanlış birim iade ' + J(await dene(k.post('/pos/loose-refunds', iade(randomUUID(), { expectedCurrency: 'EUR' }))))); t.log('yanlış birim zayi ' + J(await dene(k.post('/pos/waste', zayi(randomUUID(), { expectedCurrency: 'EUR' }))))); t.log('kayıt ' + await say());
  const a = randomUUID(); t.log('iade ' + J(await dene(k.post('/pos/loose-refunds', iade(a, { expectedCurrency: 'TRY' }))))); t.log('durum ' + J((await dene(k.get(`/pos/ops/${a}`))).loose)); t.log('yazılmışı kapat ' + J(await dene(k.post(`/pos/ops/${a}/close`, {})).then((x) => ({ applied: x.applied, closed: x.closed, loose: !!x.loose, tutar: x.loose?.amount, HATA: x.HATA }))));
  const z = randomUUID(); t.log('zayi ' + J(await dene(k.post('/pos/waste', zayi(z, { expectedCurrency: 'TRY' }))))); t.log('zayi durum ' + J((await dene(k.get(`/pos/ops/${z}`))).loose));
  const b = randomUUID(); t.log('bilinmeyeni kapat ' + J(await dene(k.post(`/pos/ops/${b}/close`, {})))); t.log('iki kez ' + J(await dene(k.post(`/pos/ops/${b.toUpperCase()}/close`, {})).then((x) => ({ closed: x.closed, HATA: x.HATA })))); t.log('geç iade ' + J(await dene(k.post('/pos/loose-refunds', iade(b))))); t.log('geç zayi ' + J(await dene(k.post('/pos/waste', zayi(b))))); t.log('kayıt ' + await say());
  const sonuc = {}; for (let i = 0; i < 24; i++) { const id = randomUUID(); const [x, y] = await Promise.all([sleep((i % 8) * 2).then(() => dene(k.post('/pos/waste', zayi(id)))), sleep(0).then(() => dene(k.post(`/pos/ops/${id}/close`, {})))]); const key = `yazan:${x.HATA ? (/OPERATION_CLOSED|kapatılmış/.test(x.HATA) ? 'kapalı' : x.HATA) : 'yazdı'} kapatan:${y.HATA ?? (y.applied ? 'yazılmış' : y.closed ? 'kapandı' : 'belirsiz')}`; sonuc[key] = (sonuc[key] ?? 0) + 1; } t.log('yarış ' + J(sonuc));
  // Ödeme kimliği bu uçla kapatılırsa geç gelen ödeme işlenir mi?
  const ad = await k.post('/pos/tickets', { clientOpId: randomUUID() }); const tid = ad.ticket.id; await k.cmd(tid, { type: 'ADD_ITEM', menuItemId: tost, quantity: 1 }); const o = randomUUID(); t.log('ödeme kimliğini kapat ' + J(await dene(k.post(`/pos/ops/${o}/close`, {}))));
  const v = (await k.get(`/pos/tickets/${tid}`)).version; t.log('geç ödeme ' + J(await dene(k.post(`/pos/tickets/${tid}/commands`, { type: 'PAY', clientOpId: o, version: v, paymentMethodId: nakit, amount: 9000, tendered: 9000 })).then((x) => ({ durum: x.ticket?.status, HATA: x.HATA })))); t.log('sonra durum ' + J(await dene(k.get(`/pos/ops/${o}`)).then((x) => ({ applied: x.applied, closed: x.closed, type: x.type }))));
  t.log('açık kasada birim ' + J(await dene(api.patch(`/businesses/${biz}`, { currency: 'EUR' })))); t.log('birim dışı ayar ' + J(await dene(api.patch(`/businesses/${biz}`, { name: 'Yeni ad', currency: 'TRY' })).then((x) => ({ ad: x?.name, HATA: x?.HATA }))));
} };
