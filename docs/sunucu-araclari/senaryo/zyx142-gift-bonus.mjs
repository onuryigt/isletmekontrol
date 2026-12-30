/** Kasada hediye kartı: nakit yükleme, çift dokunma, yanıtı kaybolan yükleme, sunucuya hiç varmayan yükleme, geri alma ve kasada beklenen nakit. */
import { randomUUID } from 'node:crypto';
import { call, ownerApi } from '../lib/http.mjs';
import { enterPin, goQuickSale, lockScreen, pair, sel, sleep, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', { body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { id: joined.membershipId, name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zyx142', title: 'Kasada hediye kartı yükleme ve geri alma', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals } = s; const api = ownerApi(owner);
  await api.put('/modules/FINANCE', { enabled: true });
  const g = await api.post('/finance/gift-cards/groups', { businessId: owner.businessId, name: 'Hediye', loadBonusBp: Number(process.env.BP ?? 1000) }); const gid = g.id ?? g.group?.id;
  await api.post('/finance/gift-cards/cards/import', { requestId: randomUUID(), groupId: gid, cards: [{ number: 'KART1001' }, { number: 'KART1002' }] });
  const hal = async (ad) => { const k = await api.get(`/finance/gift-cards/cards?businessId=${owner.businessId}`); const m = await api.get(`/finance/gift-cards/movements?businessId=${owner.businessId}`).catch((e) => ({ hata: e.message })); t.log(ad + ' kart ' + JSON.stringify((k.cards ?? k.items ?? k.rows ?? []).map((x) => [x.number, x.balance])) + ' hareket ' + JSON.stringify((m.entries ?? m.items ?? m.rows ?? m.movements ?? [m.hata ?? Object.keys(m)]).map((x) => x.kind ? [x.kind, x.amount, x.method] : x))); };
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await addManager(api, owner.branchId);
  let n = 0; const istek = []; p.on('request', (r) => { if (/gift-cards\/.*(load|reverse)$/.test(r.url()) && r.method() === 'POST') { n++; istek.push(r.postDataJSON()?.clientRequestId?.slice(0, 4) ?? 'geri'); } });
  let beklenen = null; p.on('response', async (r) => { if (/\/pos\/day-end$/.test(r.url()) && r.request().method() === 'GET') { const b = await r.json().catch(() => null); beklenen = JSON.stringify({ drawer: b?.drawer, control: b?.control }).slice(0, 1500); } });
  const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyx142-${a}.png` }); const d = () => p.getByRole('dialog').last(); const oku = async () => (await d().innerText()).replace(/\s+/g, ' ');
  await pair(p, terminals[0].code); await enterPin(p, staff.lead.name ?? 'Selin Sorumlu', staff.lead.pin); await goQuickSale(p); await sleep(1500);
  const menu = async (ad) => { await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await sleep(400); const m = p.getByRole('menuitem', { name: ad }); if (!await m.count()) { t.log('MENÜDE YOK ' + (await p.getByRole('menu').innerText()).replace(/\s+/g, ' ')); throw new Error('menü'); } await m.click(); await sleep(800); };
  const sorgu = async (no) => { await menu('Hediye kartı işlemleri'); await d().getByLabel('Kart numarası').fill(no); await d().getByRole('button', { name: 'Kartı sorgula' }).click(); await sleep(1300); };
  const kapat = async () => { await d().getByRole('button', { name: 'Kapat', exact: true }).last().click(); await sleep(500); };
  await sorgu('kart 1001'); t.log('kasa kapalı ' + (await oku())); await kapat();
  await menu(/Kasa ve/); await d().getByRole('textbox', { name: /Açılış tutarı/ }).fill('100'); await d().getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await kapat();
  await sorgu('kart 1001'); await d().getByLabel('Yükleme tutarı').fill('150,50'); await d().getByRole('button', { name: 'Nakit' }).click(); await d().getByRole('button', { name: 'Yüklemeyi incele' }).click(); await foto('incele'); await d().getByRole('button', { name: 'İşlemi onayla' }).dblclick(); await sleep(1800); t.log('1 yükleme, istek ' + n + ' ' + (await oku())); await foto('yuklendi'); await kapat(); await hal('1');
  // Yanıtı kaybolan yükleme: sunucu yazar, kasa yanıtı görmez.
  await sorgu('KART1002'); await p.route('**/pos/gift-cards/*/load', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 }); await d().getByLabel('Yükleme tutarı').fill('40'); await d().getByRole('button', { name: 'Nakit' }).click(); await d().getByRole('button', { name: 'Yüklemeyi incele' }).click(); await d().getByRole('button', { name: 'İşlemi onayla' }).click(); await sleep(1800); t.log('2 yanıt kayboldu ' + (await oku()).slice(0, 220)); await foto('kayip'); await p.reload(); await sleep(2500); if (await p.getByRole('button', { name: /Selin/ }).count()) await enterPin(p, staff.lead.name ?? 'Selin Sorumlu', staff.lead.pin); await sleep(1500); await sorgu('KART1002'); t.log('2 yeniden sorgu ' + (await oku())); await kapat(); await hal('2');
  // Sunucuya hiç varmayan yükleme;
  await sorgu('KART1001'); await p.route('**/pos/gift-cards/*/load', (r) => r.abort(), { times: 1 }); await d().getByLabel('Yükleme tutarı').fill('25'); await d().getByRole('button', { name: 'Harici kart' }).click(); await d().getByRole('button', { name: 'Yüklemeyi incele' }).click(); await d().getByRole('button', { name: 'İşlemi onayla' }).click(); await sleep(1500); t.log('3 varmadı ' + (await oku()).slice(0, 200)); await kapat(); await sorgu('KART1001'); t.log('3 yeniden ' + (await oku()).slice(0, 420)); await foto('bekleyen'); await d().getByRole('button', { name: 'Aynı yüklemeyi kontrol et' }).click(); await d().getByRole('button', { name: 'İşlemi onayla' }).dblclick(); await sleep(1600); t.log('3 tamam ' + (await oku()).slice(0, 260) + ' kimlikler ' + istek.join(',')); await kapat(); await hal('3');
  // Geri alma: sorumluda düğme yok, müdürde var
  await sorgu('KART1001'); t.log('sorumluda geri al ' + await d().getByRole('button', { name: 'Geri al', exact: true }).count()); await kapat(); await lockScreen(p); await enterPin(p, 'Mine Müdür', '8642'); await sleep(1500);
  await sorgu('KART1001'); n = 0; await d().getByRole('button', { name: 'Geri al', exact: true }).last().click(); await d().getByLabel('Geri alma sebebi').fill('Yanlış kart'); await d().getByRole('button', { name: 'Geri almayı incele' }).click(); await foto('geri'); await d().getByRole('button', { name: 'İşlemi onayla' }).dblclick(); await sleep(1600); t.log('4 geri alma, istek ' + n + ' ' + (await oku())); await foto('geri-alindi'); await kapat(); await hal('4');
  await menu(/Kasa ve/); await sleep(1200); for (const [tab, son] of [['Hareketler', 700], ['Gün sonu', 1500]]) { await d().getByRole('tab', { name: tab }).click(); await sleep(1300); t.log('kasa ' + tab + ': ' + (await oku()).slice(100, son)); } const say = d().getByRole('button', { name: 'Ara sayım' }); await d().getByRole('tab', { name: 'Ara sayım' }).click(); await sleep(900); const kutu = d().getByRole('textbox').first(); await kutu.fill('140'); await d().getByRole('button', { name: /kaydet/i }).last().click(); await sleep(1500); t.log('ara sayım 140 TL: ' + (await oku()).slice(100, 1100)); await foto('kasa');
} };
