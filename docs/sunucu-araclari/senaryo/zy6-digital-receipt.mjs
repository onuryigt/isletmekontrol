import { execFileSync } from 'node:child_process';
import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';
/** Dijital fiş: açık hesap, ödeme, iade ve eski takip kodu, gerçek sunucu yanıtıyla. KOD_BETIGI karekod üretir. */
export default { name: 'zy6', title: 'Dijital fiş telefonda', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner } = s; const api = ownerApi(owner); const biz = owner.businessId; const id = (n) => s.items[n].id ?? s.items[n];
  const rol = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü'); const dav = await api.post('/invitations', { email: `e2e-zy6.${Date.now()}@ornek.test`, roleId: rol.id, units: [{ branchId: owner.branchId }] });
  await call('POST', '/invitations/accept', { body: { token: dav.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  const kisi = await sql("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.account_id = $1 AND u.full_name = 'Mine Müdür'", [owner.accountId]); await api.put(`/pos/staff/${kisi[0].id}/pin`, { pin: '8642' });
  const term = await newTerminal(owner, 'Kasa D'); const { deviceToken } = await call('POST', '/pos/terminal/pair', { body: { code: term.code }, expect: 200 }); const k = terminalApi(deviceToken, await terminalApi(deviceToken).login(kisi[0].id, '8642')); await k.ensureDrawer();
  const ms = (await api.get(`/pos/payment-methods?businessId=${biz}`)).methods; const nakit = ms.find((m) => m.kind === 'CASH'); const kart = ms.find((m) => m.kind === 'CARD'); const odenmez = ms.find((m) => m.kind === 'UNPAID') ?? await api.post('/pos/payment-methods', { businessId: biz, kind: 'UNPAID', name: 'Ödenmez' });
  const kod = (tid, tur) => execFileSync('node', [process.env.KOD_BETIGI, owner.accountId, owner.branchId, tid, tur ?? 'receipt'], { encoding: 'utf8' }).trim();
  const ac = async (list) => { const x = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() })).ticket.id; for (const [n, q] of list) await k.cmd(x, { type: 'ADD_ITEM', menuItemId: id(n), quantity: q }); return x; };
  const { page: p } = await t.newDevice('Telefon', { contextOptions: { viewport: { width: 390, height: 844 }, locale: process.env.YER || 'tr-TR' } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const yol = []; p.on('response', (r) => { if (/receipt/.test(r.url())) yol.push(r.url().split('/').pop() + ':' + r.status()); });
  const oku = async (ad) => { t.log(ad + ' [' + yol.splice(0).join(',') + '] ' + (await p.locator('main').innerText()).replace(/\s+/g, ' ')); await p.screenshot({ path: `${process.env.OUT}-zy6-${ad.replace(/\W+/g, '')}.png`, fullPage: true }); };
  const git = async (h) => { await p.goto('about:blank'); await p.goto('/siparis-takip#' + h); await sleep(2000); };
  if (process.env.KISMI) { const x = await ac([['Kahve', 2]]); await k.cmd(x, { type: 'PAY', paymentMethodId: nakit.id, mode: 'AMOUNT', amount: 5000, tip: 500 }); await git(kod(x)); await oku('kismi'); await k.cmd(x, { type: 'PAY', paymentMethodId: nakit.id }); await git(kod(x)); await oku('kismitamam'); return; }
  const a = await ac([['Kahve', 2], ['Çay', 1], ['Tost', 1]]); await k.cmd(a, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' });
  const kalem = (await k.get('/pos/tickets/' + a)).lines.find((l) => l.name === 'Çay'); await k.cmd(a, { type: 'TREAT', lineId: kalem.id, quantity: 1, reason: 'Sadık müşteri' }).catch((e) => t.log('ikram ' + e.message));
  await git(kod(a)); await oku('acik'); await k.cmd(a, { type: 'PAY', paymentMethodId: nakit.id }); await sleep(16500); await oku('odendi'); t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  const son = await k.get('/pos/tickets/' + a); t.log('adisyon ' + JSON.stringify({ total: son.total, sub: son.subtotal, ind: son.discountTotal, ikram: son.treatTotal, paid: son.paidTotal }));
  await k.cmd(a, { type: 'REFUND', paymentId: son.payments[0].id, amount: 3000, reason: 'Ürün hatalı' }).catch((e) => t.log('iade ' + e.message)); await p.getByRole('button', { name: process.env.YENI ? new RegExp(process.env.YENI) : 'Fişi yenile' }).dblclick(); await sleep(2000); await oku('iade');
  await p.getByRole('button', { name: process.env.TAK ? new RegExp(process.env.TAK) : 'Sipariş takibi' }).click(); await sleep(1500); await oku('takip');
  t.log('ödenmez ' + JSON.stringify(ms.map((m) => m.kind))); if (odenmez) { const b = await ac([['Kahve', 1]]); await k.cmd(b, { type: 'PAY', paymentMethodId: nakit.id, mode: 'AMOUNT', amount: 2000 }); await k.cmd(b, { type: 'PAY', paymentMethodId: odenmez.id, reason: 'Personel yemeği' }).catch((e) => t.log('ödenmez ' + e.message)); await git(kod(b)); await oku('odenmez'); }
  const mk = (u, b) => api.post(u, { businessId: biz, ...b }); const slot = (await mk('/pos/set-slots', { name: 'Ana', minSelect: 1, maxSelect: 3, allowRepeat: true, items: [{ menuItemId: id('Tost') }] })).id;
  const menu = (await mk('/pos/menu/items', { name: 'Tost menü', price: 25000, taxRateBp: 1000, kind: 'SET' })).id; await api.put(`/pos/menu/items/${menu}/set-slots`, { businessId: biz, slots: [{ slotId: slot }] }).catch(() => api.put(`/pos/menu/items/${menu}/set-slots`, { slots: [{ slotId: slot }] }));
  const kilo = (await mk('/pos/menu/items', { name: 'Baklava', price: 90000, taxRateBp: 1000, saleUnit: 'KG' }).catch((e) => { t.log('kilo ' + e.message); return {}; })).id;
  const d = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() })).ticket.id;
  await k.cmd(d, { type: 'ADD_ITEM', menuItemId: menu, quantity: 2, components: [{ slotId: slot, menuItemId: id('Tost'), quantity: 3 }] }).catch((e) => t.log('menü ' + e.message));
  if (kilo) await k.cmd(d, { type: 'ADD_ITEM', menuItemId: kilo, quantity: 0.375 }).catch((e) => t.log('tartı ' + e.message));
  await k.cmd(d, { type: 'ADD_ITEM', menuItemId: id('Çay'), quantity: 3 }); await git(kod(d)); await oku('menukilo');
  const tl = (await k.get('/pos/tickets/' + d)).lines.find((l) => l.name === 'Çay'); await k.cmd(d, { type: 'TREAT', lineId: tl.id, quantity: 1, reason: 'Sadık müşteri' }); await k.cmd(d, { type: 'VOID_LINE', lineId: tl.id, quantity: 1, reason: 'Yanlış giriş' }).catch((e) => t.log('iptal ' + e.message));
  await k.cmd(d, { type: 'PAY', paymentMethodId: nakit.id }); await k.cmd(d, { type: 'REFUND', lines: [{ lineId: tl.id, quantity: 1 }], reason: 'Ürün hatalı' }).catch((e) => t.log('kısmi iade ' + e.message)); await git(kod(d)); await oku('kismiiade');
  const c = await ac([['Su', 1]]); await git(kod(c, 'tracking')); await oku('eskikod'); await k.cmd(c, { type: 'CANCEL_TICKET', reason: 'Yanlış adisyon' }); await git(kod(c)); await oku('iptal');
  await p.emulateMedia({ media: 'print' }); await git(kod(a)); await oku('baski');
} };
