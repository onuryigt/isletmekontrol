/** Kasa açıkken ana para birimi değişir: menü, sepet, ödeme ve ikinci müşteri penceresi yeni birimi gösterir. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyr', title: 'Ana para birimi değişince açık kasa', timeoutMs: 200_000, async run(t) {
  const { owner, staff, terminals } = await seed(); const api = ownerApi(owner); await api.put('/pos-admin/currency-rates', { businessId: owner.businessId, rates: [{ code: 'EUR', rate: 44.255 }] });
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const oku = async (x) => (await x.innerText()).replace(/\s+/g, ' '); const say = (s) => JSON.stringify({ '₺': (s.match(/₺/g) ?? []).length, '$': (s.match(/\$/g) ?? []).length }); const foto = (a, x = p) => x.screenshot({ path: `${process.env.OUT}-zyr-${a}.png` }); const d = () => p.getByRole('dialog').last();
  await pair(p, terminals[0].code); await enterPin(p, staff.lead.name, staff.lead.pin); await goQuickSale(p); await addItem(p, 'Tost'); await sleep(1200);
  await p.getByRole('button', { name: 'Sepet araçları' }).last().click(); await sleep(400); await p.getByRole('button', { name: 'Mutfak ve fiş' }).last().click(); await sleep(700); await p.getByRole('button', { name: /ikinci pencerede aç/ }).last().click(); await sleep(2500);
  const m = context.pages().find((x) => /musteri-ekrani/.test(x.url())); await d().getByRole('button', { name: 'Kapat' }).last().click(); await p.bringToFront(); t.log('TRY: kasa ' + say(await oku(p.locator('body'))) + ' müşteri ' + say(await oku(m.locator('body'))));
  await api.patch(`/businesses/${owner.businessId}`, { currency: 'USD' }); let sn = 0; for (; sn < 60; sn++) { await sleep(500); if (/\$/.test(await oku(p.locator('body')))) break; } await sleep(1500);
  const k = await oku(p.locator('body')); t.log(`USD: ${sn / 2} sn sonra kasa ${say(k)} müşteri ${say(await oku(m.locator('body')))}`); await foto('kasa'); await foto('musteri', m); t.log('₺ kalan yerler ' + JSON.stringify(k.match(/.{0,30}₺.{0,12}/g)?.slice(0, 12)));
  await p.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(1000); if (/Açılış tutarı/.test(await oku(d()))) { await d().getByRole('textbox', { name: /Açılış tutarı/ }).fill('0'); await d().getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await d().getByRole('button', { name: 'Kapat' }).last().click(); await sleep(500); await p.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(900); }
  t.log('ödeme ' + (await oku(d())).slice(0, 350)); await foto('odeme'); await d().locator('button[aria-keyshortcuts="Enter"]').last().click(); await sleep(2500); await foto('bitti'); t.log('sonuç ' + (await oku(d())).slice(0, 300) + ' | müşteri ' + (await oku(m.locator('body'))).slice(0, 250)); t.log(JSON.stringify(await sql('SELECT total, paid_total, status FROM pos_tickets WHERE business_id=$1', [owner.businessId])));
} };
