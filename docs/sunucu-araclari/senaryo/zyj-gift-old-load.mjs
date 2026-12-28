/** Son 20 hareketin dışına düşen yükleme: kasa sonucu tanır, para iki kez alınmaz ya da verilmez. */
import { randomUUID } from 'node:crypto';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { enterPin, deviceToken, goQuickSale, pair, sel, sleep, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', { body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { id: joined.membershipId, name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zyj', title: 'Son 20 hareketten eski yükleme: doğrulama ve geri alma', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals } = s; const api = ownerApi(owner);
  await api.put('/modules/FINANCE', { enabled: true });
  const g = await api.post('/finance/gift-cards/groups', { businessId: owner.businessId, name: 'Hediye' }); const gid = g.id ?? g.group?.id;
  await api.post('/finance/gift-cards/cards/import', { requestId: randomUUID(), groupId: gid, cards: [{ number: 'KART1001' }, { number: 'KART1002' }] });
  const hal = async (ad) => { const k = await api.get(`/finance/gift-cards/cards?businessId=${owner.businessId}`); const m = await api.get(`/finance/gift-cards/movements?businessId=${owner.businessId}`).catch((e) => ({ hata: e.message })); t.log(ad + ' kart ' + JSON.stringify((k.cards ?? k.items ?? k.rows ?? []).map((x) => [x.number, x.balance])) + ' hareket ' + JSON.stringify((m.entries ?? m.items ?? m.rows ?? m.movements ?? [m.hata ?? Object.keys(m)]).map((x) => x.kind ? [x.kind, x.amount, x.method] : x))); };
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const mudur = await addManager(api, owner.branchId);
  let n = 0; const istek = []; p.on('request', (r) => { if (/gift-cards\/.*(load|reverse)$/.test(r.url()) && r.method() === 'POST') { n++; istek.push(r.postDataJSON()?.clientRequestId?.slice(0, 4) ?? 'geri'); } });
  let beklenen = null; p.on('response', async (r) => { if (/\/pos\/day-end$/.test(r.url()) && r.request().method() === 'GET') { const b = await r.json().catch(() => null); beklenen = JSON.stringify({ drawer: b?.drawer, control: b?.control }).slice(0, 1500); } });
  const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyj-${a}.png` }); const d = () => p.getByRole('dialog').last(); const oku = async () => (await d().innerText()).replace(/\s+/g, ' ');
  await pair(p, terminals[0].code); await enterPin(p, 'Mine Müdür', '8642'); await goQuickSale(p); await sleep(1500);
  const menu = async (ad) => { await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await sleep(400); const m = p.getByRole('menuitem', { name: ad }); if (!await m.count()) { t.log('MENÜDE YOK ' + (await p.getByRole('menu').innerText()).replace(/\s+/g, ' ')); throw new Error('menü'); } await m.click(); await sleep(800); };
  const sorgu = async (no) => { await menu('Hediye kartı işlemleri'); await d().getByLabel('Kart numarası').fill(no); await d().getByRole('button', { name: 'Kartı sorgula' }).click(); await sleep(1300); };
  const kapat = async () => { await d().getByRole('button', { name: 'Kapat', exact: true }).last().click(); await sleep(500); };
  const device = await deviceToken(p); let ta = terminalApi(device); const oturum = await ta.login(mudur.id, mudur.pin); ta = terminalApi(device, oturum); await ta.ensureDrawer();
  const kart = async (no) => (await ta.post('/pos/gift-cards/lookup', { number: no })).card; const seans = (await ta.get('/pos/day-end')).session?.id; const k1 = await kart('KART1001'); const k2 = await kart('KART1002');
  const yukle = (id, amount) => ta.post(`/pos/gift-cards/${id}/load`, { clientRequestId: randomUUID(), amount, method: 'CASH', sessionId: seans });
  // 1) Yanıtı kaybolan yüklemenin ardından 21 yükleme daha
  await sorgu('KART1001'); await p.route('**/pos/gift-cards/*/load', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 }); await d().getByLabel('Yükleme tutarı').fill('33'); await d().getByRole('button', { name: 'Nakit' }).click(); await d().getByRole('button', { name: 'Yüklemeyi incele' }).click(); await d().getByRole('button', { name: 'İşlemi onayla' }).click(); await sleep(1500); await kapat();
  for (let i = 0; i < 21; i++) await yukle(k1.id, 100);
  n = 0; await sorgu('KART1001'); t.log('1 eski yükleme ' + (await oku()).slice(0, 190) + ' | listede 33 ' + /33,00/.test(await oku()) + ' yeni istek ' + n); await kapat(); t.log('1 bakiye ' + (await kart('KART1001')).balance + ' beklenen 5400');
  // 2) Listenin son satırındaki yüklemeyi geri alma: geri alma satırı onu listeden iter
  await yukle(k2.id, 7700); for (let i = 0; i < 19; i++) await yukle(k2.id, 100);
  await sorgu('KART1002'); await d().getByRole('button', { name: 'Geri al', exact: true }).last().click(); t.log('2 seçilen ' + (await oku()).slice(0, 200)); await d().getByLabel('Geri alma sebebi').fill('Yanlış kart'); await d().getByRole('button', { name: 'Geri almayı incele' }).click(); await d().getByRole('button', { name: 'İşlemi onayla' }).dblclick(); await sleep(1800); t.log('2 sonuç ' + (await oku()).slice(0, 190) + ' istek ' + n); await foto('yirminci'); t.log('2 bakiye ' + (await kart('KART1002')).balance + ' beklenen 1900');
} };
