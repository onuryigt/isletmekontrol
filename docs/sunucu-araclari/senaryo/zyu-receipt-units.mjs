/** Geçmiş fişler: işletmenin birimi değişse de her fiş kendi birimiyle görünür ve iade edilir; karışık toplam yazılmaz.
 *  BIRIM=ekle: sunucu sözleşmesi henüz yoksa `currency` alanı satış kaydından yanıta eklenir. */
import { randomUUID } from 'node:crypto';
import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyu', title: 'Kapanmış fişlerin kayıtlı birimi', timeoutMs: 260_000, async run(t) {
  const { owner, items, terminals: [terminal] } = await seed(); const api = ownerApi(owner); const biz = owner.businessId;
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü'); const inv = await api.post('/invitations', { email: `e2e-zyu.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] });
  const m = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${m.membershipId}/pin`, { pin: '8642' });
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.setDefaultTimeout(9000);
  const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyu-${n}.png` }); const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  await pair(p, terminal.code); const device = await deviceToken(p); let ta = terminalApi(device); ta = terminalApi(device, await ta.login(m.membershipId, '8642')); await ta.ensureDrawer();
  const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [biz]))[0].id; const id = (n) => items[n].id ?? items[n];
  const ac = async (ad) => { const { ticket } = await ta.post('/pos/tickets', { clientOpId: randomUUID() }); await ta.cmd(ticket.id, { type: 'ADD_ITEM', menuItemId: id(ad), quantity: 1 }); return ticket.id; };
  const ode = (k) => ta.cmd(k, { type: 'PAY', paymentMethodId: nakit });
  const a = await ac('Çay'); await ode(a);
  const b = await ac('Su'); const l = (await ta.get(`/pos/tickets/${b}`)).lines[0]; await ta.cmd(b, { type: 'TREAT', lineId: l.id, quantity: 1, reason: 'Sadık müşteri' }); await ode(b).catch((e) => t.log('ikram ' + e.message.slice(0, 250)));
  const c = await ac('Kahve'); await ode(c); await ta.cmd(c, { type: 'REFUND', reason: 'Ürün hatalı' });
  const x = await ac('Simit'); await ta.cmd(x, { type: 'CANCEL', reason: 'Yanlış giriş' }).catch((e) => t.log('iptal ' + e.message.slice(0, 200)));
  const kayit = async (ad) => { for (const [n, k] of Object.entries({ normal: a, ikram: b, iade: c, iptal: x })) t.log(`${ad} ${n} ` + JSON.stringify((await sql('SELECT t.status, t.total, t.refunded_total, s.currency, s.status AS satis FROM pos_tickets t LEFT JOIN sales s ON s.id=t.sale_id WHERE t.id=$1', [k]))[0])); };
  await kayit('lira');
  if (process.env.BIRIM === 'ekle') {
    const birim = async (k) => (await sql('SELECT s.currency FROM pos_tickets t JOIN sales s ON s.id=t.sale_id WHERE t.id=$1', [k]))[0]?.currency;
    await p.route(/\/api\/pos\/(receipts|tickets\/)/, async (r) => { const y = await r.fetch(); if (!y.ok()) return r.fulfill({ response: y }); const j = await y.json(); const f = async (o) => { if (o?.id && o.status && o.status !== 'OPEN') { const v = await birim(o.id); if (v) o.currency = v; } };
      if (j.rows) { for (const q of j.rows) await f(q); const u = [...new Set(j.rows.filter((q) => q.status === 'PAID').map((q) => q.currency))]; if (u.length === 1 && u[0]) j.summary.currency = u[0]; } else { await f(j); await f(j.ticket); }
      return r.fulfill({ response: y, json: j }); });
  }
  await p.reload(); await sleep(1500); await enterPin(p, 'Mine Müdür', '8642'); await sleep(1500);
  const gecmis = async (ad) => { await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await p.getByRole('menuitem', { name: /Önceki adisyonlar/ }).click(); await sleep(2000); t.log(ad + ' ' + (await oku(p.getByRole('dialog').last().or(p.locator('main')).last())).slice(0, 900)); await foto(ad); };
  await gecmis('lira-liste'); await p.keyboard.press('Escape'); await sleep(500);
  await api.patch(`/businesses/${biz}`, { currency: 'EUR' }); await sleep(3000); const d = await ac('Tost'); await ode(d); await gecmis('karma-liste');
  const no = (await sql('SELECT number FROM pos_tickets WHERE id=$1', [a]))[0].number;
  await p.getByRole('button', { name: new RegExp(`#${no} `) }).first().click().catch(async () => { await p.getByText(`#${no}`, { exact: true }).first().click(); }); await sleep(1500); const cek = p.getByRole('dialog').last(); t.log('ayrıntı ' + (await oku(cek)).slice(0, 900)); await foto('ayrinti');
  let istek = 0; p.on('request', (r) => { if (/"REFUND"/.test(r.postData() ?? '')) istek++; });
  await cek.getByRole('button', { name: /İade/ }).first().click(); await sleep(1200); const pen = p.getByRole('dialog').last(); t.log('iade ' + (await oku(pen)).slice(0, 500)); await pen.getByText('Ürün hatalı').first().click(); await sleep(500); await foto('iade'); await pen.getByRole('button', { name: /^İade et/ }).dblclick(); await sleep(2500);
  t.log('sonra ' + JSON.stringify(await p.locator('[role=alert],[role=status]').allInnerTexts())); await foto('sonra'); t.log('istek ' + istek + ' iade kaydı ' + JSON.stringify(await sql('SELECT total FROM pos_refunds WHERE ticket_id=$1', [a]).catch(() => sql('SELECT * FROM pos_refunds WHERE ticket_id=$1', [a])))); await kayit('euro');
  await p.keyboard.press('Escape'); await sleep(900); t.log('iade sonrası liste ' + (await oku(p.getByRole('dialog').last().or(p.locator('main')).last())).slice(-420)); await foto('liste-sonra');
  let gec = 0; await p.route(/\/api\/pos\/receipts\?/, async (r) => { if (gec) await sleep(gec); return r.fallback(); }); gec = 1500; const say = () => p.getByRole('button', { name: /ayrıntı/i }).count(); const once = await say(); await p.getByLabel('Adisyon no').first().fill('1'); const iz = []; for (let i = 0; i < 12; i++) { await sleep(200); iz.push(await say()); } t.log(`süzgeç yazarken satır sayısı ${once} -> ` + iz.join(' ')); gec = 0;
} };
