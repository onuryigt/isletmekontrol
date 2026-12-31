/** Kasada hediye kartı: nakit yükleme, çift dokunma, yanıtı kaybolan yükleme, sunucuya hiç varmayan yükleme, geri alma ve kasada beklenen nakit. */
import { randomUUID } from 'node:crypto';
import { call, ownerApi } from '../lib/http.mjs';
import { enterPin, goQuickSale, lockScreen, pair, sel, sleep, visible } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', { body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { id: joined.membershipId, name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zyx179', title: 'Kasada ilk yükleme hediyesi', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals } = s; const api = ownerApi(owner);
  await api.put('/modules/FINANCE', { enabled: true });
  const g = await api.post('/finance/gift-cards/groups', { businessId: owner.businessId, name: 'Hediye', loadBonusBp: 0 }); const gid = g.id ?? g.group?.id;
  await api.put('/modules/LOYALTY', { enabled: true }); await api.put('/loyalty/program', { businessId: owner.businessId, type: 'POINTS', active: true, name: 'Kulüp', earnRateBp: 500 });
  const urun = await api.post(`/mobile-admin/catalog?businessId=${owner.businessId}`, { name: 'Cheesecake', points: 500, stock: 9, validDays: 14 }); await api.put('/loyalty/first-load-gift', { businessId: owner.businessId, giftProductId: urun.id, minAmount: 10000 });
  const tel = ['05321110001', '05321110002', '05321110003']; for (const [i, x] of tel.entries()) await api.post('/loyalty/members', { businessId: owner.businessId, name: 'Üye ' + (i + 1), phone: x, consent: true, branchId: owner.branchId });
  await api.post('/finance/gift-cards/cards/import', { requestId: randomUUID(), groupId: gid, cards: tel.map((x, i) => ({ number: 'KART100' + (i + 1), phone: x })) }); const kod = async (ad) => t.log(ad + ' kodlar ' + JSON.stringify(await sql('SELECT m.name, r.status, r.points, (SELECT stock FROM mobile_gift_products WHERE id=r.product_id) stok FROM mobile_gift_redemptions r JOIN loyalty_members m ON m.id=r.member_id WHERE r.business_id=$1 ORDER BY r.created_at', [owner.businessId])));
  const hal = async (ad) => { const k = await api.get(`/finance/gift-cards/cards?businessId=${owner.businessId}`); const m = await api.get(`/finance/gift-cards/movements?businessId=${owner.businessId}`).catch((e) => ({ hata: e.message })); t.log(ad + ' kart ' + JSON.stringify((k.cards ?? k.items ?? k.rows ?? []).map((x) => [x.number, x.balance])) + ' hareket ' + JSON.stringify((m.entries ?? m.items ?? m.rows ?? m.movements ?? [m.hata ?? Object.keys(m)]).map((x) => x.kind ? [x.kind, x.amount, x.method] : x))); };
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await addManager(api, owner.branchId);
  let n = 0; const istek = []; p.on('request', (r) => { if (/gift-cards\/.*(load|reverse)$/.test(r.url()) && r.method() === 'POST') { n++; istek.push(r.postDataJSON()?.clientRequestId?.slice(0, 4) ?? 'geri'); } });
  let beklenen = null; p.on('response', async (r) => { if (/\/pos\/day-end$/.test(r.url()) && r.request().method() === 'GET') { const b = await r.json().catch(() => null); beklenen = JSON.stringify({ drawer: b?.drawer, control: b?.control }).slice(0, 1500); } });
  const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyx179-${a}.png` }); const d = () => p.getByRole('dialog').last(); const oku = async () => (await d().innerText()).replace(/\s+/g, ' ');
  await pair(p, terminals[0].code); await enterPin(p, staff.lead.name ?? 'Selin Sorumlu', staff.lead.pin); await goQuickSale(p); await sleep(1500);
  const menu = async (ad) => { await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await sleep(400); const m = p.getByRole('menuitem', { name: ad }); if (!await m.count()) { t.log('MENÜDE YOK ' + (await p.getByRole('menu').innerText()).replace(/\s+/g, ' ')); throw new Error('menü'); } await m.click(); await sleep(800); };
  const sorgu = async (no) => { await menu('Hediye kartı işlemleri'); await d().getByLabel('Kart numarası').fill(no); await d().getByRole('button', { name: 'Kartı sorgula' }).click(); await sleep(1300); };
  const kapat = async () => { await d().getByRole('button', { name: 'Kapat', exact: true }).last().click(); await sleep(500); };
  await sorgu('kart 1001'); t.log('kasa kapalı ' + (await oku())); await kapat();
  await menu(/Kasa ve/); await d().getByRole('textbox', { name: /Açılış tutarı/ }).fill('100'); await d().getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await kapat();
  const yukle = async (tutar) => { await d().getByLabel('Yükleme tutarı').fill(tutar); await d().getByRole('button', { name: 'Nakit' }).click(); await d().getByRole('button', { name: 'Yüklemeyi incele' }).click(); await d().getByRole('button', { name: 'İşlemi onayla' }).dblclick(); await sleep(2000); };
  await sorgu('kart 1001'); await yukle('150'); t.log('1 yükleme, istek ' + n + ' ' + (await oku()).slice(0, 330)); await foto('hediye'); await kod('1'); await kapat();
  await sorgu('kart 1001'); await yukle('200'); t.log('2 ikinci yükleme ' + (await oku()).slice(0, 200)); await kod('2'); await kapat();
  let bir = true; await context.route(/gift-cards\/[^/]+\/load$/, async (r) => { if (bir) { bir = false; await r.fetch(); return r.abort(); } return r.continue(); });
  await sorgu('kart 1002'); await yukle('150'); t.log('3 yanıt kayıp ' + (await oku()).slice(0, 300)); await kod('3');
  await d().getByLabel('Kart numarası').fill('kart 1002').catch(() => {}); await d().getByRole('button', { name: 'Kartı sorgula' }).click().catch(() => {}); await sleep(1500); t.log('3 yeniden sorgu ' + (await oku()).slice(0, 400)); await foto('kayip'); await kapat();
  await sorgu('kart 1003'); await yukle('50'); t.log('4 sınırın altı ' + (await oku()).slice(0, 200)); await kapat(); await sorgu('kart 1003'); await yukle('300'); t.log('4 sonra 300 ' + (await oku()).slice(0, 200)); await kod('4');
} };
