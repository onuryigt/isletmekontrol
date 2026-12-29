/** Toplu fatura okuma: belgeler arasında geçişte yazılan korunur, onayda çift tıklama tek fatura açar, sıradaki belge gelir. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
const csv = (no, ad, fiyat) => Buffer.from(`Fatura No;${no}\nTarih;2026-12-20\nTedarikçi;${ad}\nÜrün;Miktar;Birim;Birim Fiyat;KDV %\nDomates;5;Kg;${fiyat},00;0\nGenel Toplam;${5 * fiyat},00\n`);
export default { name: 'zyx', title: 'Toplu faturada belgeden belgeye geçiş', timeoutMs: 200_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); await api.put('/modules/FINANCE', { enabled: true }).catch((e) => t.log(e.message));
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1280, height: 850 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' '); const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyx-${n}.png` });
  await p.goto(t.url?.('/giris') ?? '/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(owner.password ?? PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(2500);
  await p.goto(process.env.YOL ?? '/panel/finans/toplu-fatura-okuma'); await sleep(1800); const sonra = p.getByRole('button', { name: 'Sonra', exact: true }); if (await sonra.count()) await sonra.first().click(); await p.keyboard.press('Escape');
  await p.locator('input[type=file]').first().setInputFiles([1, 2, 3].map((n) => ({ name: `belge${n}.csv`, mimeType: 'text/csv', buffer: csv('CSV-' + n, 'Tedarik ' + n, 10 * n) }))); await sleep(3500);
  t.log('sayfa ' + (await oku(p.locator('main'))).slice(0, 700)); await foto('liste');
  const istek = []; p.on('request', (r) => { if (/items\/.*\/confirm$/.test(r.url())) istek.push(r.url().slice(-20, -8)); });
  await p.getByRole('button', { name: /Eşleşmeleri onayla/ }).first().click(); await sleep(1200); const d = p.getByRole('dialog').last(); t.log('pencere ' + (await oku(d)).slice(0, 500)); await foto('belge1');
  const no = () => d.getByLabel('Belge no').inputValue(); await d.getByLabel('Belge no').fill('ELLE-1'); await d.getByRole('button', { name: 'Sonraki belge' }).click(); await sleep(900); t.log('ikinci belge no ' + await no()); await d.getByRole('button', { name: 'Önceki belge' }).click(); await sleep(700); t.log('geri dönünce ' + await no());
  await d.getByRole('radio', { name: /Yeni tedarikçi/ }).check(); await sleep(300); const onay = d.getByRole('button', { name: /Onayla|Taslak fatura/ }).last(); t.log('düğme ' + await oku(onay) + ' açık ' + await onay.isEnabled()); await onay.dblclick(); await sleep(400); await onay.click({ timeout: 300 }).catch(() => {}); await sleep(2500);
  t.log('onaydan sonra ' + (await d.count() ? (await oku(d)).slice(0, 260) + ' | no ' + await no().catch(() => '-') : 'pencere kapandı')); await foto('sonraki'); t.log('istek ' + istek + ' | fatura ' + JSON.stringify(await sql("SELECT i.document_no, i.status, i.grand_total FROM finance_invoices i JOIN accounts a ON a.id=i.account_id WHERE i.business_id=$1 ORDER BY i.created_at", [owner.businessId]).catch((e) => e.message)));
} };
