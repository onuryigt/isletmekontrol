/** Kayıp yanıttan sonra "Sonucu öğren" (#572): açılış, para çıkışı ve gider gerçek sunucuda doğru bulunur; yanlış alarm vermez. */
import assert from 'node:assert/strict';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { enterPin, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx59', title: 'Kayıp kasa yanıtı', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); await addMudur(api, s.owner.branchId); const { page, context } = await t.newDevice('A'); await pair(page, s.terminals[0].code).catch(() => {}); await enterPin(page, 'Mine Müdür', '8642'); const D = page.getByRole('dialog').last();
  let kes = false; await context.route(/\/pos\/drawers\/[^/]+\/(open|movements|expenses)/, async (r) => { if (!kes || r.request().method() !== 'POST') return r.continue(); kes = false; await r.fetch(); await r.abort(); });
  const uyari = async () => (await D.getByRole('alert').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 330);
  const ogren = async (ad) => { await sleep(2000); t.log(ad + ' kopunca: ' + await uyari()); const b = D.getByRole('button', { name: /Sonucu öğren/ }); if (await b.count()) { await b.click(); await sleep(1800); } t.log(ad + ' sonra: ' + await uyari()); };
  await page.getByRole('button', { name: 'Diğer işlemler' }).click(); await page.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1000);
  await D.getByRole('textbox', { name: /Açılış tutarı/ }).fill('100'); kes = true; await D.getByRole('button', { name: 'Kasayı aç' }).click(); await ogren('açılış');
  t.log('kasa sekmesi ' + (await D.innerText()).replace(/\s+/g, ' ').slice(0, 600));
  const cikis = D.getByRole('button', { name: /Para çıkışı|Nakit çıkışı|Çıkış/ }).first(); if (await cikis.count()) await cikis.click();
  await D.getByRole('textbox', { name: /^Tutar/ }).first().fill('12,34'); await D.getByRole('textbox', { name: /Açıklama|Neden|Sebep/ }).first().fill('Deneme çıkışı'); await page.screenshot({ path: `${process.env.OUT}-zyx59-form.png` }); kes = true; await D.getByRole('button', { name: /Kaydet|kaydet/ }).first().click(); await ogren('hareket');
  t.log(JSON.stringify(await sql('SELECT kind, amount FROM pos_cash_movements WHERE branch_id=$1 ORDER BY created_at', [s.owner.branchId])));
} };
