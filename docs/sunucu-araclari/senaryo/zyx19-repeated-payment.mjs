/** Aynı ödeme kimliği iki satırda gelirse kasa durur; yanıt düzelince kasiyer devam edebilir. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx19', title: 'Yinelenen ödeme kimliği', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { branchId, accountId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
  const { page: a } = await t.newDevice('A'); a.setDefaultTimeout(12000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a);
  let boz = false, bozulan = 0; const kopya = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(kopya); if (Array.isArray(o.payments) && o.payments[0]?.id) { o.payments.push({ ...o.payments[0] }); bozulan++; } if (o.ticket) kopya(o.ticket); };
  await a.route('**/api/pos/tickets/**', async (r) => { if (!boz) return r.continue(); const x = await r.fetch().catch(() => null); if (!x) return; let j; try { j = await x.json(); } catch { return r.fulfill({ response: x }); } kopya(j); await r.fulfill({ response: x, json: j }); });
  let yaz = 0; a.on('request', (r) => { if (r.method() === 'POST' && /"(PAY|CLOSE|PAYMENT_VOID)"/.test(r.postData() ?? '')) yaz++; });
  const dur = async (e) => t.log(`${e} istek=${yaz} bozulan=${bozulan} ` + JSON.stringify((await a.locator('[role=dialog],[role=alert],[role=status]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 230)).filter(Boolean)) + ' ödeme ekranı düğmesi ' + (await a.getByRole('button', { name: 'Ödeme ekranı' }).first().isEnabled({ timeout: 800 }).catch(() => 'yok')));
  await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await until(() => noPendingLines(a), { message: 'gitmedi' });
  const ac = async () => { await a.getByRole('button', { name: 'Ödeme ekranı' }).click(); await sleep(1000); await a.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(1500); };
  await ac(); if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).last().click(); await sleep(2000); await a.keyboard.press('Escape'); await sleep(1000); if (await a.getByRole('dialog').count()) await a.getByRole('button', { name: /^Nakit/ }).last().click(); else await ac(); await sleep(1200); }
  await a.getByRole('textbox', { name: 'Alınan nakit' }).first().fill('60'); await sleep(400); boz = true; t.log(JSON.stringify(await a.getByRole('dialog').last().locator('button').allInnerTexts()).slice(0, 500)); await a.getByRole('button', { name: /al, kalanı bırak/ }).click(); await sleep(2500); await dur('kısmi ödeme, bozuk yanıt'); await a.screenshot({ path: `${process.env.OUT}-zyx19-1.png` });
  const once = yaz; for (const k of ['F8', 'F9', 'F7', 'Enter']) { await a.keyboard.press(k); await sleep(500); } await dur('tuşlardan sonra yeni istek ' + (yaz - once));
  await a.keyboard.press('Escape'); await sleep(900); await dur('Escape'); for (const n of ['Kapat', 'Yeni satış']) { const b = a.getByRole('dialog').getByRole('button', { name: n }).first(); if (await b.count()) { await b.click().catch(() => {}); await sleep(900); await dur(n + ' basıldı'); } }
  await a.screenshot({ path: `${process.env.OUT}-zyx19-2.png` });
  boz = false; await sleep(12000); await dur('yanıt düzeldi, 12 sn'); if (!(await a.getByRole('button', { name: 'Ödeme ekranı' }).first().isEnabled({ timeout: 800 }).catch(() => false))) { await a.reload(); await sleep(4000); await dur('sayfa yenilendi'); }
  await a.getByRole('button', { name: 'Ödeme ekranı' }).click().catch((e) => t.log(e.message.slice(0, 80))); await sleep(1500); await dur('yeniden ödeme'); t.log(JSON.stringify(await sql('SELECT amount, status FROM pos_ticket_payments WHERE account_id=$1', [accountId])));
} };
