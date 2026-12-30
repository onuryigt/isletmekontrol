/** Günlük iptal/ikram sınırı uyarısı sunucunun onay isteğiyle aynı mı; kısmen ödenmiş kalemde menü (#622, #624). */
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { addItem, deviceToken, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx112', title: 'Günlük sınır uyarısı ve kısmen ödenmiş kalem', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId, accountId } = s.owner; await addMudur(api, branchId); const O = process.env.OUT; const id = (n) => s.items[n].id ?? s.items[n];
  const rol = await api.post('/roles', { name: 'Sınırlı kasiyer', permissions: ['BUSINESS_VIEW', 'BRANCH_VIEW', 'POS_SELL', 'POS_TAKE_PAYMENT', 'POS_VIEW_ALL_TICKETS', 'POS_DISCOUNT', 'POS_VOID', 'POS_WASTE', 'POS_TREAT', 'POS_TICKET_CANCEL', 'POS_MOVE_LINES'].map((permission) => ({ permission, scope: 'BRANCH' })) });
  await api.put('/pos/ops/limits', { businessId, limits: [{ roleId: rol.id, maxVoidCountDaily: 2, maxTreatDaily: 10000 }] });
  const dv = await api.post('/invitations', { email: `e2e.${Date.now()}@ornek.test`, roleId: rol.id, units: [{ branchId }] }); const kt = await call('POST', '/invitations/accept', { body: { token: dv.token, fullName: 'Kaan Kasiyer', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${kt.membershipId}/pin`, { pin: '6420' });
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false } });
  const { page: a } = await t.newDevice('A', { contextOptions: { viewport: { width: 1366, height: 900 } } }); a.setDefaultTimeout(9000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(a, s.terminals[0].code).catch(() => {});
  const dev = await deviceToken(a); const k = terminalApi(dev, await terminalApi(dev).login(kt.membershipId, '6420')); const md = (await sql("SELECT m.id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.account_id=$1 AND u.full_name='Mine Müdür'", [accountId]))[0].id; const mk = terminalApi(dev, await terminalApi(dev).login(md, '8642')); await mk.ensureDrawer();
  const D = () => a.getByRole('dialog').last(); const metin = async (n = 420) => (await D().count()) ? (await D().innerText()).replace(/\s+/g, ' ').slice(0, n) : 'pencere yok'; const foto = (n) => a.screenshot({ path: `${O}-zyx112-${n}.png` });
  const kul = async () => { const o = await k.get('/pos/terminal/ops'); return JSON.stringify(o.usage); };
  await enterPin(a, 'Kaan Kasiyer', '6420'); await goQuickSale(a); for (const u of ['Tost', 'Kahve', 'Kahve', 'Su', 'Çay', 'Simit']) await addItem(a, u); await sleep(1500); await a.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(3000); await foto('gonderildi'); t.log('sepet ' + (await a.locator('ul').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 400));
  const menu = async (ad) => { await a.locator('li[data-line]', { hasText: ad }).first().locator('button').first().click(); await sleep(400); const b = a.locator('button', { hasText: /^İşlemler$/ }).first(); if (!await b.count()) { await a.locator('li[data-line]', { hasText: ad }).first().locator('button').first().click(); await sleep(400); } await b.click(); await sleep(800); };
  const sec = async (ad) => { await D().locator('button', { hasText: new RegExp('^' + ad) }).first().click(); await sleep(900); };
  const bitir = async (ad, sebep) => { t.log(ad + ' pencere: ' + await metin(520)); const c = D().getByText(sebep, { exact: true }).first(); if (await c.count()) await c.click(); await sleep(400); t.log('  uyarı: ' + ((await metin(900)).match(/Günlük[^.]*\.[^.]*\./) ?? ['yok'])[0]); await foto(ad.replace(/\W/g, '')); await D().getByRole('button').last().click(); await sleep(2200); t.log('  sonra: ' + (await metin(160)) + ' | ' + await kul()); };
  const kapa = async () => { for (let i = 0; i < 3 && await D().count(); i++) { await a.keyboard.press('Escape'); await sleep(500); } };
  for (const [u, n] of [['Su', 1], ['Çay', 2], ['Simit', 3]]) { await menu(u); await sec('İptal'); await bitir(`iptal${n}`, 'Yanlış giriş'); await kapa(); }
  await menu('Kahve'); await sec('İkram'); t.log('ikram 2 adet: ' + await metin(600)); await foto('ikram'); await D().getByRole('button', { name: /azalt|Azalt|−/ }).first().click().catch((e) => t.log('azalt ' + e.message.slice(0, 80))); await sleep(400); await bitir('ikram 1 adet', 'Sadık müşteri'); await kapa();
  // Kısmen ödenmiş kalem
  const tk = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() })).ticket.id; await k.cmd(tk, { type: 'ADD_ITEM', menuItemId: id('Çay'), quantity: 3 }); await k.cmd(tk, { type: 'SEND' }).catch(() => {}); const nk = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods.find((x) => x.kind === 'CASH').id; const v = await k.get('/pos/tickets/' + tk);
  await k.cmd(tk, { type: 'PAY', paymentMethodId: nk, mode: 'ITEMS', lines: [{ lineId: v.lines[0].id, quantity: 2 }], amount: 4000, tendered: 4000 }).catch((e) => t.log('ödeme ' + e.message.slice(0, 300))); await k.post(`/pos/tickets/${tk}/unlock`, {}).catch(() => {});
  await a.getByRole('button', { name: /Adisyonlar/ }).first().click(); await sleep(900); await D().getByText('Devam et').first().click(); await sleep(2500); await foto('kismi');
  await menu('Çay').catch((e) => t.log('menü ' + e.message.slice(0, 90))); t.log('kısmi menü: ' + await metin(900)); await foto('kismimenu'); await sec('İkram').catch(() => {}); await bitir('kısmi ikram', 'Sadık müşteri'); await foto('son'); t.log(JSON.stringify(await sql('SELECT name, quantity::float q, paid_quantity::float pq, total FROM pos_ticket_lines WHERE ticket_id=$1', [tk])));
  for (const u of ['İptal', 'Zayi', 'Ürünü taşı']) { await kapa(); await menu('Çay').catch(() => {}); await sec(u).catch((e) => t.log(u + ' basılamadı')); t.log('ödenen 2, ikram 1 sonrası ' + u + ': ' + await metin(260)); }
  await kapa();
  // Toplu iptal ve adisyon iptali: sayı 1 kala
  await api.put('/pos/ops/limits', { businessId, limits: [{ roleId: rol.id, maxVoidCountDaily: 3, maxVoidAmountDaily: 9000 }] });
  const t3 = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() })).ticket.id; for (const u of ['Su', 'Simit', 'Kahve']) await k.cmd(t3, { type: 'ADD_ITEM', menuItemId: id(u), quantity: 1 }); await k.cmd(t3, { type: 'SEND' }); await k.post(`/pos/tickets/${t3}/unlock`, {}).catch(() => {}); const n3 = (await k.get('/pos/tickets/' + t3)).number;
  await a.reload(); await sleep(5000); if (await a.getByText('Kim satış yapıyor?').count()) await enterPin(a, 'Kaan Kasiyer', '6420'); await goQuickSale(a).catch(() => {}); await sleep(1500);
  await a.getByRole('button', { name: /Adisyonlar/ }).first().click(); await sleep(900); await D().locator('li, .MuiPaper-root, div', { hasText: `#${n3}` }).getByText('Devam et').last().click().catch((e) => t.log('aç3 ' + e.message.slice(0, 80))); await sleep(2500); await foto('uc');
  const f6 = async (x) => { await a.keyboard.press('F6'); await sleep(1000); t.log('F6: ' + (await metin(60))); await D().locator('button', { hasText: x }).first().click(); await sleep(900); };
  await f6('Toplu işlem'); await D().getByRole('checkbox').nth(0).check(); await D().getByRole('checkbox').nth(1).check(); await D().locator('button', { hasText: /İptal/ }).first().click(); await sleep(900); await bitir('toplu iptal', 'Yanlış giriş'); await kapa(); await kapa();
  await f6(/Adisyonu iptal|İptal et/); await bitir('adisyon iptali', 'Yanlış adisyon'); await foto('adisyoniptal');
} };
