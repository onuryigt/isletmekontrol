/** Fişsiz iade: yanıt kaybolur, sonra işletmenin birimi değişir ya da kayıt eski sürümden kalmıştır. Kasiyer bu ekrandan çıkabiliyor mu? */
import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { enterPin, pair, sleep, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyv', title: 'Bekleyen fişsiz iade ve birim değişimi', timeoutMs: 280_000, async run(t) {
  const { owner, terminals: [terminal] } = await seed(); const api = ownerApi(owner); const biz = owner.businessId;
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü'); const katil = async (ad, pin) => { const inv = await api.post('/invitations', { email: `e2e-zyv${pin}.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId: owner.branchId }] });
    const k = await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: ad, password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 }); await api.put(`/pos/staff/${k.membershipId}/pin`, { pin }); };
  await katil('Mine Müdür', '8642'); await katil('Okan Müdür', '7531');
  await api.put('/pos/settings', { businessId: biz, settings: { looseRefund: true } });
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyv-${n}.png` }); const dialog = p.getByRole('dialog').last(); const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const menu = async (name) => { await p.getByRole('button', { name: 'Diğer işlemler' }).first().click(); await p.getByRole('menuitem', { name }).click(); };
  await pair(p, terminal.code); await enterPin(p, 'Mine Müdür', '8642'); await sleep(1500);
  await menu('Kasa ve vardiya'); await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500'); await dialog.getByRole('button', { name: 'Kasayı aç' }).click(); await visible(p.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000); await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
  let kes = true; const istek = []; await p.route('**/pos/loose-refunds', async (r) => { istek.push(JSON.parse(r.request().postData()).clientOpId.slice(0, 6)); const a = await r.fetch(); if (a.ok() && kes) { kes = false; return r.abort(); } return r.fulfill({ response: a }); });
  await menu('Fişsiz iade'); const d = p.getByRole('dialog', { name: 'Fişsiz iade' }); await d.getByRole('textbox', { name: 'Ürün ara' }).first().fill('Tost'); await d.getByRole('button', { name: 'Tost', exact: true }).click(); await sleep(600); await dialog.getByRole('button', { name: /^Ekle/ }).last().click();
  await d.getByRole('button', { name: 'Nakit', exact: true }).click(); await d.getByRole('textbox', { name: /İade tutarı/ }).fill('60'); await d.getByRole('button', { name: /^Sebep seç/ }).click(); await sleep(300); await dialog.getByRole('radio').first().click(); await dialog.getByRole('button', { name: 'İadeyi kaydet' }).dblclick(); await sleep(2000); t.log('onay ' + (await oku(dialog)).slice(0, 220)); await foto('onay'); await p.getByText('Okan Müdür').last().click().catch(() => {}); await p.keyboard.type('7531', { delay: 40 }); await p.getByRole('button', { name: 'Onayla', exact: true }).click(); await sleep(2500);
  t.log('yanıt kayboldu ' + (await oku(d)).slice(0, 420)); t.log('kayıt ' + JSON.stringify(await sql('SELECT amount FROM pos_refunds WHERE branch_id=$1', [owner.branchId])));
  if (process.env.ESKI) { await p.evaluate(() => { for (const D of [localStorage, sessionStorage]) for (const k of Object.keys(D)) { try { const j = JSON.parse(D[k]); if (j?.pendingCurrency) { delete j.pendingCurrency; D[k] = JSON.stringify(j); console.log("silindi"); } } catch { /* başka kayıt */ } } }); }
  else await api.patch(`/businesses/${biz}`, { currency: 'EUR' });
  await sleep(2500); await p.reload(); await sleep(2500); if (await p.getByText('Mine Müdür').count()) await enterPin(p, 'Mine Müdür', '8642').catch(() => {}); await sleep(1500); await menu('Fişsiz iade'); await sleep(1500);
  const yine = d.getByRole('button', { name: 'Aynı iadeyi yeniden gönder' }); t.log('yeniden açıldı ' + (await oku(d)).slice(0, 500) + ' | düğme açık mı ' + await yine.isEnabled().catch(() => 'yok')); if (await yine.isEnabled().catch(() => false)) { await yine.click(); await sleep(2000); }
  t.log('sonra ' + (await oku(d)).slice(0, 500)); await foto(process.env.ESKI ? 'eski' : 'birim'); t.log('istek ' + istek + ' | düğmeler ' + JSON.stringify((await d.getByRole('button').allInnerTexts()).slice(0, 12)));
  const gonderilen = istek.length; const sor = d.getByRole('button', { name: 'İade kaydını sorgula' }); if (await sor.count()) { await sor.dblclick(); await sleep(1800); t.log('sorgudan sonra ' + (await oku(d)).slice(0, 420)); t.log('yeni yazma isteği ' + (istek.length - gonderilen) + ' | iade ' + JSON.stringify(await sql('SELECT amount FROM pos_refunds WHERE branch_id=$1', [owner.branchId]).catch((e) => e.message))); }
  await d.getByRole('button', { name: 'Kapat' }).click(); await sleep(500); await menu('Zayi kaydı'); await sleep(1200); t.log('zayi ' + (await oku(p.getByRole('dialog').last())).slice(0, 200));
} };
