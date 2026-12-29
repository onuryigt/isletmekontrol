/** Ana para birimi değişince açık ödeme, eski kurlar ve eski kur ekranı. */
import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', { body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { id: joined.membershipId, name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zyo', title: 'Ana para birimi değişimi', timeoutMs: 280_000, async run(t) {
  const { owner, terminals } = await seed(); const api = ownerApi(owner); await addManager(api, owner.branchId);
  const kur = (rates) => api.put('/pos-admin/currency-rates', { businessId: owner.businessId, rates });
  t.log('kur ' + JSON.stringify(await kur([{ code: 'EUR', rate: 44.255 }, { code: 'USD', rate: 40.285 }])).slice(0, 200));
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  let n = 0; p.on('request', (r) => { if (r.method() === 'POST' && r.postData()?.includes('"PAY"')) n++; });
  const d = () => p.getByRole('dialog').last(); const oku = async () => (await d().innerText()).replace(/\s+/g, ' '); const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyo-${a}.png` });
  const odemeler = async (ad) => t.log(ad + ' ' + JSON.stringify(await sql('SELECT amount, tendered, change, foreign_code c, foreign_amount fa, foreign_rate fr FROM pos_ticket_payments WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE business_id=$1) ORDER BY created_at', [owner.businessId])));
  const adim = async (ad, f) => { try { await f(); t.log('TAMAM ' + ad); } catch (e) { await foto('hata-' + ad.replace(/\W+/g, '')); t.log('HATA ' + ad + ' ' + e.message.split('\n').slice(0, 3).join(' ').slice(0, 250)); } };
  await pair(p, terminals[0].code); await enterPin(p, 'Mine Müdür', '8642'); await goQuickSale(p);
  const nakit = async () => { await p.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(900); };
  const bitir = async () => { await sleep(1500); await p.getByRole('button', { name: /^Yeni satış/ }).first().click(); await sleep(700); };
  await addItem(p, 'Tost'); await nakit(); if (/Açılış tutarı/.test(await oku())) { await d().getByRole('textbox', { name: /Açılış tutarı/ }).fill('147,04'); await d().getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await d().getByRole('button', { name: 'Kapat' }).last().click(); await sleep(500); await nakit(); }
  const onay = () => d().locator('button[aria-keyshortcuts="Enter"]').last(); const doviz = async (k, tutar) => { await d().getByRole('button', { name: k, exact: true }).click(); await d().getByRole('textbox', { name: 'Alınan nakit' }).first().fill(tutar); await sleep(300); };

  const birim = (currency) => api.patch('/businesses/' + owner.businessId, { currency });
  const liste = async (ad) => { const x = await api.get('/pos-admin/currency-rates?businessId=' + owner.businessId); t.log(ad + ' ' + x.currency + ' ' + JSON.stringify(x.rates.map((r) => r.code + ' ' + r.rate))); return x; };
  await adim('kur ekranı', async () => {
    const W = `http://127.0.0.1:${process.env.E2E_WEB_PORT}`; const { page: b } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); b.setDefaultTimeout(7000);
    await b.goto(W + '/giris'); await b.getByLabel(/E-posta/).fill(owner.email); await b.getByLabel(/^Parola/).first().fill(PASSWORD); await b.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3000); await b.goto(W + '/panel/satis-ekrani/odeme-yontemleri'); await sleep(2500); await b.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 800 }).catch(() => {}); await b.getByRole('button', { name: 'Döviz kurları' }).click(); await sleep(1200);
    const k = b.getByRole('dialog').last(); const yaz = async () => (await k.innerText()).replace(/\s+/g, ' ');
    t.log('düğmeler ' + await yaz()); await k.getByRole('button', { name: /Başka döviz/ }).click(); t.log('açılınca CHF ' + await k.getByRole('button', { name: 'CHF ekle' }).count());
    await k.getByRole('textbox', { name: 'EUR' }).fill('442,55'); await k.getByRole('button', { name: 'Değişiklikleri incele' }).click(); await sleep(300); await b.screenshot({ path: `${process.env.OUT}-zyo-sapma.png` }); t.log('sapma ' + await yaz());
    await k.getByRole('button', { name: 'Geri' }).click(); await k.getByRole('textbox', { name: 'EUR' }).fill('45'); await k.getByRole('button', { name: 'Değişiklikleri incele' }).click(); t.log('küçük fark ' + await yaz());
    await doviz('EUR', '5'); await birim('USD'); await liste('USD olunca'); await sleep(4000); await foto('birim'); t.log('kasa ' + (await oku()).slice(0, 420) + ' | onay kapalı ' + await onay().isDisabled({ timeout: 2000 }).catch(() => 'düğme yok'));
    n = 0; if (await onay().count() && !await onay().isDisabled()) { await onay().click(); await sleep(2500); t.log('basınca istek ' + n + ' ' + (await oku()).slice(0, 300)); } await odemeler('kayıt');
    await k.getByRole('button', { name: 'Kurları kaydet' }).click(); await sleep(1500); t.log('eski ekran ' + await yaz()); await liste('eski ekrandan sonra');
    await birim('TRY'); await sleep(4000); await liste('TRY geri'); t.log('kasa ' + (await oku()).slice(0, 300)); });
  await adim('sonra satış', async () => { await p.reload(); await sleep(4000); if (await p.getByRole('button', { name: /Mine Müdür/ }).count()) await enterPin(p, 'Mine Müdür', '8642').catch(() => {}); await sleep(1000); await nakit(); t.log('pencere ' + (await oku()).slice(0, 250)); n = 0; await onay().dblclick(); await sleep(1800); t.log('istek ' + n); await odemeler('sonra'); });
} };
