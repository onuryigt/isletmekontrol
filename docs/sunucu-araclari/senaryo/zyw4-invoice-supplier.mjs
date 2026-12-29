/** Toplu fatura okuma: belgeler arasında geçişte yazılan korunur, onayda çift tıklama tek fatura açar, sıradaki belge gelir. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
const csv = (no, ad, fiyat) => Buffer.from(`Fatura No;${no}\nTarih;2026-12-20\nTedarikçi;${ad}\nÜrün;Miktar;Birim;Birim Fiyat;KDV %\nDomates;5;Kg;${fiyat},00;0\nGenel Toplam;${5 * fiyat},00\n`);
export default { name: 'zyw4', title: 'Toplu faturada önerilen yerine başka tedarikçi', timeoutMs: 200_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); for (const m of ['FINANCE', 'STOCK']) await api.put('/modules/' + m, { enabled: true }).catch((e) => t.log(e.message));
  for (const name of ['Tedarik 1', 'Hal Pazarı']) await api.post('/finance/parties', { businessId: owner.businessId, name, isSupplier: true });
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1280, height: 850 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const oku = async (l) => (await l.innerText()).replace(/\s+/g, ' '); const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyx-${n}.png` });
  await p.goto(t.url?.('/giris') ?? '/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(owner.password ?? PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(2500);
  await p.goto(process.env.YOL ?? '/panel/finans/toplu-fatura-okuma'); await sleep(1800); const sonra = p.getByRole('button', { name: 'Sonra', exact: true }); if (await sonra.count()) await sonra.first().click(); await p.keyboard.press('Escape');
  await p.locator('input[type=file]').first().setInputFiles([1, 2, 3].map((n) => ({ name: `belge${n}.csv`, mimeType: 'text/csv', buffer: csv('CSV-' + n, 'Tedarik ' + n, 10 * n) }))); await sleep(3500);
  t.log('sayfa ' + (await oku(p.locator('main'))).slice(0, 700)); await foto('liste');
  const istek = []; p.on('request', (r) => { if (/items\/.*\/confirm$/.test(r.url())) istek.push(r.postDataJSON()); });
  await p.getByRole('button', { name: /Eşleşmeleri onayla/ }).first().click(); await sleep(1200); const d = p.getByRole('dialog').last();
  const onay = d.getByRole('button', { name: /Onayla|Taslak fatura/ }).last(), kutu = d.getByRole('checkbox', { name: /Önerilen stok/ });
  const st = async (n) => { t.log(`${n}: düğme ${await onay.isEnabled()} kutu ${await kutu.count() ? await kutu.isChecked() : '-'} seçili ${await d.getByRole('radio', { checked: true }).first().evaluate((x) => x.closest('label')?.innerText)} | ${(await oku(d)).slice(0, 420)}`); await foto(n.replace(/\W+/g, '')); };
  await st('açılış');
  let kapi; const bek = new Promise((r) => { kapi = r; }); let mod = 'bekle'; await p.route('**/items/*?partyId=*', async (r) => { if (mod === 'hata') return r.abort(); await bek; return r.continue(); });
  await d.getByRole('radio', { name: 'Tedarikçi seç' }).check(); await d.getByRole('combobox', { name: /^Tedarikçi/ }).click(); await sleep(800); await p.getByRole('option', { name: 'Hal Pazarı' }).click(); await sleep(500);
  await st('yanıt beklenirken'); await onay.dblclick({ timeout: 1000, force: true }).catch(() => {}); await sleep(500); t.log('beklerken istek ' + istek.length);
  kapi(); await sleep(1500); await st('yanıt geldi'); await onay.dblclick(); await sleep(3000); t.log('istek ' + JSON.stringify(istek.map((x) => [x.partyId?.slice(0, 6), x.acceptSuggestions])));
  t.log('fatura ' + JSON.stringify(await sql('SELECT i.document_no, i.status, i.grand_total, p.name FROM finance_invoices i LEFT JOIN ledger_parties p ON p.id=i.party_id WHERE i.business_id=$1', [owner.businessId]).catch((e) => e.message)));
} };
