/** Fişsiz iade ve silinen ödemeyi geri alma: ayar, onay, kayıp yanıt, çift basış; gün sonu ve raporlar tutar. */
import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, lockScreen, goQuickSale, noPendingLines, pair, sel, sleep, until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', { body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { name: 'Mine Müdür', pin: '8642' };
}
export default { name: 'zya', title: 'Fişsiz iade ve ödeme geri alma', timeoutMs: 280_000, async run(t) {
  const { owner, staff, terminals: [terminal] } = await seed(); const api = ownerApi(owner); const manager = await addManager(api, owner.branchId);
  const { page: p } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zya-${n}.png` }); const dialog = p.getByRole('dialog').last(); const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const menu = async (name) => { await p.getByRole('button', { name: 'Diğer işlemler' }).click(); await p.getByRole('menuitem', { name }).click(); };
  await pair(p, terminal.code); await enterPin(p, staff.lead.name, staff.lead.pin);
  await p.getByRole('button', { name: 'Diğer işlemler' }).click(); t.log('ayar kapalı, menüde ' + await p.getByRole('menuitem', { name: 'Fişsiz iade' }).count()); await p.keyboard.press('Escape');
  await api.put('/pos/settings', { businessId: owner.businessId, settings: { looseRefund: true } });
  await p.reload(); await sleep(2500); if (await p.getByRole('button', { name: new RegExp(staff.lead.name) }).count()) await enterPin(p, staff.lead.name, staff.lead.pin);
  await menu('Kasa ve vardiya'); await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500'); await dialog.getByRole('button', { name: 'Kasayı aç' }).click(); await visible(p.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000); await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
  // 1) satış
  await goQuickSale(p); await addItem(p, 'Tost'); await until(() => noPendingLines(p), {}); await sel.payCash(p).click(); await sel.cashDialog(p).getByRole('button', { name: /^Ödemeyi al/ }).click(); await visible(sel.paidDialog(p), 20_000); await sel.paidDialog(p).getByRole('button', { name: /^Yeni satış/ }).click(); await sel.paidDialog(p).waitFor({ state: 'hidden' });
  // 2) fişsiz iade: onay + kayıp yanıt
  const istek = []; let kes = true; await p.route('**/pos/loose-refunds', async (r) => { istek.push(JSON.parse(r.request().postData()).clientOpId.slice(0, 6)); const a = await r.fetch(); if (!a.ok()) { t.log('sunucu ' + a.status() + ' ' + (await a.text()).slice(0, 160)); return r.fulfill({ response: a }); } if (kes) { kes = false; return r.abort(); } return r.fulfill({ response: a }); });
  await menu('Fişsiz iade'); const d = p.getByRole('dialog', { name: 'Fişsiz iade' }); await d.getByRole('textbox', { name: 'Ürün ara' }).first().fill('Tost'); await d.getByRole('button', { name: 'Tost', exact: true }).click(); await sleep(600); await dialog.getByRole('button', { name: /^Ekle/ }).last().click();
  t.log('yöntemler ' + await oku(d)); await d.getByRole('button', { name: 'Nakit', exact: true }).click(); const tutar = d.getByRole('textbox', { name: /İade tutarı/ }); await tutar.fill('95'); await foto('form');
  const kaydet = async () => { await d.getByRole('button', { name: /^Sebep seç/ }).click(); await sleep(300); await dialog.getByRole('radio').first().click(); await foto('onay'); await dialog.getByRole('button', { name: 'İadeyi kaydet' }).dblclick(); await sleep(1500); };
  const onayla = async () => { if (await p.getByRole('dialog', { name: 'Yönetici onayı' }).count()) { await p.keyboard.type(manager.pin, { delay: 40 }); await p.getByRole('button', { name: 'Onayla', exact: true }).click(); await sleep(1800); } };
  await kaydet(); await onayla(); t.log('fazla tutar ' + (await oku(d)).slice(0, 500)); await foto('fazla');
  if (await tutar.count()) { await tutar.fill('60'); await kaydet(); await onayla(); }
  t.log('yanıt kayboldu ' + (await oku(d)).slice(0, 460)); await foto('belirsiz'); await d.getByRole('button', { name: 'Aynı iadeyi yeniden gönder' }).click(); await sleep(1500); await onayla(); t.log('sonuç ' + (await oku(d)).slice(0, 400) + ' istek ' + istek); await foto('sonuc');
  t.log('kayıt ' + JSON.stringify(await sql('SELECT kind, amount, restock FROM pos_refunds WHERE branch_id=$1', [owner.branchId]))); await d.getByRole('button', { name: 'Kapat' }).click();
  // 3) parçalı ödeme, sil, geri al (geri alma, ödeme silme yetkisi ister)
  await lockScreen(p); await enterPin(p, manager.name, manager.pin);
  await goQuickSale(p); await addItem(p, 'Kahve'); await until(() => noPendingLines(p), {}); await p.getByRole('button', { name: /^Ödeme ekranı/ }).click(); await sleep(800); for (const k of ['Temizle', '2', '0']) await dialog.getByRole('button', { name: k, exact: true }).click(); await dialog.locator('button', { hasText: /^Nakit/ }).last().click(); await sleep(700); const al = p.getByRole('button', { name: /^Ödemeyi al/ }); if (await al.count()) await al.last().click(); await sleep(1500); t.log('kısmi ' + (await oku(dialog)).slice(0, 700)); await foto('kismi');
  await dialog.getByRole('list', { name: 'Ödeme geçmişi' }).getByRole('button', { name: /sil/i }).first().click(); await sleep(600); if (await dialog.getByRole('radio').count()) await dialog.getByRole('radio').first().click(); await foto('sil'); await dialog.getByRole('button', { name: /sil|iptal/i }).last().click(); await sleep(1500); await onayla(); await foto('silindi');
  const geri = p.getByRole('button', { name: /ödemesini geri al/ }); t.log('geri al düğmesi ' + await geri.count()); let n = 0; p.on('request', (r) => { if (/PAYMENT_RESTORE/.test(r.postData() ?? '')) n++; }); await geri.first().click(); await sleep(400); await foto('geri-sor'); await p.getByRole('button', { name: 'Kaydı geri al' }).dblclick(); await sleep(1800); t.log('geri alındı, istek ' + n + ' ' + (await oku(p.locator('body'))).slice(0, 900)); await foto('geri');
  const od = async () => JSON.stringify(await sql('SELECT p.amount, p.status FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE k.branch_id=$1 ORDER BY p.created_at', [owner.branchId])); t.log('ödemeler ' + await od());
  await p.getByRole('dialog').last().locator('button', { hasText: /^Nakit/ }).last().click(); await sleep(700); if (await al.count()) await al.last().click(); await sleep(2000); t.log('kapanış ' + await od()); if (await sel.paidDialog(p).count()) await sel.paidDialog(p).getByRole('button', { name: /^Yeni satış/ }).click();
  // 4) gün sonu: 500 + 90 − 60 + 60
  await sleep(500); await menu('Gün sonu ve raporlar'); await dialog.getByRole('tab', { name: 'Gün sonu' }).click(); await sleep(500); for (const [note, c] of [['₺200,00', 2], ['₺100,00', 1], ['₺50,00', 1], ['₺20,00', 2]]) await dialog.getByLabel(`${note} × adet`).fill(String(c)); await dialog.getByLabel('Kasada bırakılan (₺)').fill('500'); await dialog.getByRole('button', { name: 'Sayımı kaydet ve Z al' }).click(); await sleep(600); await foto('gunsonu'); await p.getByRole('button', { name: 'Günü kapat' }).click(); await sleep(2500); t.log('gün sonu ' + (await oku(p.locator('body'))).match(/Toplam fark [^ ]+/)?.[0] + ' ' + JSON.stringify(await sql('SELECT total, receipt_count, cash_total FROM pos_day_closes WHERE branch_id=$1', [owner.branchId]))); await foto('z');
  t.log('özet ' + JSON.stringify((await api.get(`/sales/summary?from=${today()}&to=${today()}&branchId=${owner.branchId}`)).totals));
} };
