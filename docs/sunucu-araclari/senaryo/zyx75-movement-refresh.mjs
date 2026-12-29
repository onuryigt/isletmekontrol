/** Kasa hareketi kaydedilip yeni bakiye okunamazsa eski parayla ikinci hareket girilemez (#589). */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx75', title: 'Hareket kaydı sonrası bakiye', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId } = s.owner; const uye = await addMudur(api, branchId);
  await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Paket kasası' }); const { tills } = await api.get(`/pos-admin/drawers/${branchId}/tills`); const ana = tills.find((x) => x.main), pk = tills.find((x) => !x.main);
  const pt = await newTerminal(s.owner, 'Paket'); await api.patch(`/pos/terminals/${pt.id}`, { drawerId: pk.id });
  const { page: a, context } = await t.newDevice('A'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); const d = await deviceToken(a);
  const k = terminalApi(d, await terminalApi(d).login(uye, '8642')); await k.post(`/pos/drawers/${ana.id}/open`, { opening: 50000 });
  const { page: b } = await t.newDevice('B'); await pair(b, pt.code).catch(() => {}); const db = await deviceToken(b); const kb = terminalApi(db, await terminalApi(db).login(uye, '8642')); await kb.post(`/pos/drawers/${pk.id}/open`, { opening: 0 });
  const D = () => a.getByRole('dialog').last(); const yaz = async (n) => t.log(n + ': ' + (await D().innerText()).replace(/\s+/g, ' ').slice(0, 330)); const say = async () => JSON.stringify(await sql('SELECT kind, amount FROM pos_cash_movements WHERE branch_id=$1 ORDER BY created_at', [branchId]));
  const ac = async () => { await a.getByRole('button', { name: 'Diğer işlemler' }).click(); await a.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1500); };
  let kes = false; await context.route('**/pos/day-end*', (r) => kes && r.request().method() === 'GET' ? r.fulfill({ status: 503, contentType: 'application/json', body: '{"statusCode":503,"code":"BUSY","message":"Yoğunluk var."}' }) : r.continue());
  await ac(); await D().getByRole('button', { name: 'Kasa aktarımı' }).click(); await D().getByRole('button', { name: 'Paket kasası' }).click(); await D().getByRole('textbox', { name: /^Tutar/ }).first().fill('120'); await D().getByRole('textbox', { name: 'Neden' }).fill('Bozuk para');
  kes = true; await D().getByRole('button', { name: /→ Paket kasası/ }).dblclick(); await sleep(2500); await yaz('kayıt oldu, bakiye yok'); t.log(await say()); await a.screenshot({ path: `${process.env.OUT}-zyx75-bekle.png` });
  await D().getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await yaz('yenile, hâlâ yok');
  t.log('sekme ' + await D().getByRole('tab').count() + ' alan ' + await D().getByRole('textbox').count()); await a.keyboard.press('Enter'); await sleep(500); kes = false; await D().getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await yaz('yenile, geldi'); t.log(await say());
  await D().getByRole('button', { name: 'Kasa aktarımı' }).click(); await D().getByRole('button', { name: 'Paket kasası' }).click(); await D().getByRole('textbox', { name: /^Tutar/ }).first().fill('400'); await sleep(300); t.log('yeni sınır ' + JSON.stringify(await D().getByRole('alert').allInnerTexts()));
  // Kapatıp açmak da kurtarır; satış ekranı etkilenmez.
  kes = true; await D().getByRole('textbox', { name: /^Tutar/ }).first().fill('30'); await D().getByRole('textbox', { name: 'Neden' }).fill('Bozuk para'); await D().getByRole('button', { name: /→ Paket kasası/ }).click(); await sleep(2000); await D().getByRole('button', { name: 'Kapat' }).click(); await sleep(800); t.log('kapandı, pencere ' + await a.getByRole('dialog').count()); kes = false; await ac(); await yaz('yeniden açılınca'); t.log(await say());
} };
