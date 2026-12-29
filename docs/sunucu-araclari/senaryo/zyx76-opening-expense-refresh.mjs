/** Açılış ve gider kaydedilip kasa yanıtı iki kez kesilirse ikinci işlem gitmez, fiş hatası kaybolmaz (#592). */
import { Buffer } from 'node:buffer';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { enterPin, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx76', title: 'Açılış ve gider sonrası bakiye', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId } = s.owner; await addMudur(api, branchId);
  const { page: a, context } = await t.newDevice('A'); await pair(a, s.terminals[0].code).catch(() => {});
  const D = () => a.getByRole('dialog').last(); const yaz = async (n) => t.log(n + ': ' + (await D().innerText()).replace(/\s+/g, ' ').slice(0, 420)); const foto = (n) => a.screenshot({ path: `${process.env.OUT}-zyx76-${n}.png` });
  const say = async () => 'kayıt ' + JSON.stringify(await sql('SELECT kind, amount FROM pos_cash_movements WHERE branch_id=$1 ORDER BY created_at', [branchId])) + ' oturum ' + (await sql('SELECT id FROM pos_drawer_sessions WHERE branch_id=$1', [branchId])).length + ' gider ' + JSON.stringify(await sql('SELECT amount FROM expenses WHERE branch_id=$1', [branchId]));
  let kes = 0, foto503 = false, istek = []; await context.route('**/pos/day-end*', (r) => kes > 0 && r.request().method() === 'GET' ? (kes--, r.fulfill({ status: 503, contentType: 'application/json', body: '{"statusCode":503,"code":"BUSY","message":"Yoğunluk var."}' })) : r.continue());
  a.on('request', (q) => { if (q.method() === 'POST' && /drawers|photo|day-end/.test(q.url())) istek.push(q.url().replace(/.*\/pos\//, '').replace(/[0-9a-f-]{36}/g, '…')); });
  await context.route(/photo/, (r) => foto503 && r.request().method() !== 'GET' ? r.fulfill({ status: 503, contentType: 'application/json', body: '{"statusCode":503,"message":"x"}' }) : r.continue());
  await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500); if (!await a.locator('#drawer-title').count()) { await a.getByRole('button', { name: 'Diğer işlemler' }).click(); await a.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1500); }
  await yaz('açılış formu'); const cik = async () => { istek = []; };
  await D().getByRole('textbox').first().fill('300'); await cik(); kes = 2; await D().getByRole('button', { name: /Kasayı aç/ }).first().dblclick(); await sleep(2500); await yaz('açıldı, yanıt 1 kesik'); await foto('acilis'); await a.keyboard.press('Enter'); await sleep(800);
  t.log('kesinti kaldı ' + kes + ' alan ' + await D().getByRole('textbox').count() + ' ' + await say()); await D().getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await yaz('yanıt 2 kesik'); await D().getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await yaz('geldi'); t.log(JSON.stringify(istek)); 
  await D().getByRole('tab', { name: 'Giderler' }).click(); await sleep(800); await yaz('gider formu'); const alan = async () => { t.log('alanlar ' + JSON.stringify(await D().getByRole('textbox').evaluateAll((x) => x.map((e) => (e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.id))))); }; await alan();
  await D().getByRole('textbox', { name: /Gider tutarı/ }).first().fill('45'); await D().getByRole('textbox', { name: /Açıklama/ }).first().fill('Buz'); await D().locator('input[type=file]').first().setInputFiles({ name: 'fis.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  foto503 = true; await cik(); kes = 2; await foto('gider0'); await D().getByRole('button', { name: /Gideri kaydet|Gider ekle|^Kaydet/ }).first().dblclick(); await sleep(3000); await yaz('gider, yanıt 1 kesik'); await foto('gider'); t.log('alan ' + await D().getByRole('textbox').count() + ' ' + await say());
  await D().getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await yaz('yanıt 2 kesik'); await D().getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await yaz('geldi'); await foto('gider-son'); t.log(JSON.stringify(istek) + ' ' + await say());
} };
