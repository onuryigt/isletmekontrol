/** Silinen döviz ödemesini geri alma: kur değişse de alınan para aynen döner, çift dokunma, kayıp yanıt, kapanış. */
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
export default { name: 'zyp', title: 'Silinen döviz ödemesini geri alma', timeoutMs: 280_000, async run(t) {
  const { owner, terminals } = await seed(); const api = ownerApi(owner); await addManager(api, owner.branchId);
  const kur = (rates) => api.put('/pos-admin/currency-rates', { businessId: owner.businessId, rates });
  t.log('kur ' + JSON.stringify(await kur([{ code: 'EUR', rate: 44.255 }, { code: 'USD', rate: 40.285 }])).slice(0, 200));
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  let n = 0; p.on('request', (r) => { if (r.method() === 'POST' && r.postData()?.includes('PAYMENT_RESTORE')) n++; });
  const d = () => p.getByRole('dialog').last(); const oku = async () => (await d().innerText()).replace(/\s+/g, ' '); const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyp-${a}.png` });
  const odemeler = async (ad) => t.log(ad + ' ' + JSON.stringify(await sql('SELECT amount, tendered, change, foreign_code c, foreign_amount fa, foreign_rate fr FROM pos_ticket_payments WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE business_id=$1) ORDER BY created_at', [owner.businessId])));
  const adim = async (ad, f) => { try { await f(); t.log('TAMAM ' + ad); } catch (e) { await foto('hata-' + ad.replace(/\W+/g, '')); t.log('HATA ' + ad + ' ' + e.message.split('\n').slice(0, 3).join(' ').slice(0, 250)); } };
  await pair(p, terminals[0].code); await enterPin(p, 'Mine Müdür', '8642'); await goQuickSale(p);
  const nakit = async () => { await p.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(900); };
  const bitir = async () => { await sleep(1500); await p.getByRole('button', { name: /^Yeni satış/ }).first().click(); await sleep(700); };
  await addItem(p, 'Tost'); await nakit(); if (/Açılış tutarı/.test(await oku())) { await d().getByRole('textbox', { name: /Açılış tutarı/ }).fill('147,04'); await d().getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await d().getByRole('button', { name: 'Kapat' }).last().click(); await sleep(500); await nakit(); }
  const onay = () => d().locator('button[aria-keyshortcuts="Enter"]').last(); const doviz = async (k, tutar) => { await d().getByRole('button', { name: k, exact: true }).click(); await d().getByRole('textbox', { name: 'Alınan nakit' }).first().fill(tutar); await sleep(300); };
  const durum = async (ad) => { await sleep(300); t.log(ad + ' ' + JSON.stringify(await sql('SELECT p.status s, p.amount a, tendered t, change ch, foreign_code c, foreign_amount fa, foreign_rate fr, k.status ks, k.paid_total pt FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE k.business_id=$1 ORDER BY p.created_at', [owner.businessId]))); };
  const odemeEkrani = async () => { const b = p.getByRole('button', { name: 'Ödeme ekranı' }); if (await b.count()) { await b.first().click(); await sleep(900); } };
  const sil = async () => { await odemeEkrani(); await p.getByRole('button', { name: /ödemesini sil|^Sil$/ }).first().click(); await sleep(600); await foto('sil'); await d().getByText('Yanlış tutar').first().click(); await d().getByRole('button', { name: /sil|onayla/i }).last().click(); await sleep(1500); };
  const geri = () => p.getByRole('button', { name: /ödemesini geri al$/ });
  await adim('al ve sil', async () => { if (!await d().getByRole('button', { name: 'EUR', exact: true }).count()) await nakit(); await doviz('EUR', '1'); await onay().click(); await sleep(2000); await durum('alındı'); await sil(); await durum('silindi'); });
  await adim('kur değişince geri al', async () => { await kur([{ code: 'EUR', rate: 50 }]); await sleep(2500); await geri().first().click(); await sleep(500); await foto('onay'); t.log('pencere ' + (await oku()).slice(0, 400)); n = 0; await d().getByRole('button', { name: 'Kaydı geri al' }).dblclick(); await sleep(2500); await foto('geri'); t.log('istek ' + n + ' ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(-300)); await durum('geri alındı'); });
  await adim('onay açıkken ana birim değişir', async () => { await sil(); await geri().first().click(); await sleep(500); await api.patch(`/businesses/${owner.businessId}`, { currency: 'USD' }); let kapandi = false; for (let i = 0; i < 40 && !kapandi; i++) { await sleep(1000); kapandi = !(await p.getByText('Silinen ödemeyi geri al').count()); } t.log('açık onay kapandı ' + kapandi); await foto('birim'); await api.patch(`/businesses/${owner.businessId}`, { currency: 'TRY' }); await p.keyboard.press('Escape'); await sleep(4000); await durum('birim'); });
  await adim('kayıp yanıt', async () => { await odemeEkrani(); let bir = true; await p.route('**/commands', async (r) => { if (bir && r.request().postData()?.includes('PAYMENT_RESTORE')) { bir = false; await r.fetch(); return r.abort(); } return r.continue(); }); await geri().first().click(); await sleep(500); n = 0; await d().getByRole('button', { name: 'Kaydı geri al' }).click(); await sleep(7000); await foto('kayip'); t.log('düştü ' + !bir + ' istek ' + n + ' ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(-400)); await p.unrouteAll({ behavior: 'ignoreErrors' }); await durum('kayıp'); });
  await adim('geri alınca kapanır', async () => { await sil(); await nakit(); await d().getByRole('textbox', { name: 'Alınan nakit' }).first().fill('45,74'); await onay().click(); await sleep(2000); await durum('kalan alındı'); await odemeEkrani(); await foto('kalan'); await geri().first().click(); await sleep(500); await d().getByRole('button', { name: 'Kaydı geri al' }).click(); await sleep(3000); await foto('kapandi'); t.log('ekran ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(-300)); await durum('kapandı'); });
} };
