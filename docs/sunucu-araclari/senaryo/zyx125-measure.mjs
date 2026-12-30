/** Dokunuş ve süre ölçümü: tek dokunuş kart, 100 lirayı üçe bölme (nakit, kart, nakit), hazır not. TUR=20 */
import { deviceToken, goQuickSale, pair, enterPin, addItem, sel, sleep, until } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx125', title: 'Dokunuş ve süre', timeoutMs: 580_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const m = await addMudur(api, branchId); const N = Number(process.env.TUR ?? 1), DET = N === 1;
  for (const [id, not] of [['Tost', 'Soğansız'], ['Tost', 'Az pişmiş']]) await api.post('/pos/note-presets', { businessId, text: not }).catch((e) => t.log('not ' + e.message.slice(0, 200)));
  const { page: a } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 }, hasTouch: true } }); a.setDefaultTimeout(8000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(a, s.terminals[0].code); const dv = await deviceToken(a); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer(); await enterPin(a, 'Mine Müdür', '8642'); await sleep(2500);
  let dok = 0; const tap = async (l) => { dok++; await l.tap(); }; const D = () => a.getByRole('dialog').last(); const O = process.env.OUT; const gor = async (l) => { if (!DET) return; await sleep(900); t.log(l + ' | ' + (await a.locator('button:visible').evaluateAll((x) => x.map((e) => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 34)))).join(' ; ').slice(-900)); await a.screenshot({ path: `${O}-zyx125-${l}.png` }); };
  const urun = async () => { await addItem(a, 'Tost'); await addItem(a, 'Su'); await sleep(500); };
  const sonuc = { kart: [], bol: [], not: [] }; const d = async (x, w) => { dok = 0; const t0 = Date.now(); await x(); sonuc[w].push([dok, Date.now() - t0]); };
  const odeme = async () => sql('SELECT t.number, t.status, t.total, array_agg(p.amount ORDER BY p.created_at) AS p FROM pos_tickets t JOIN pos_ticket_payments p ON p.ticket_id=t.id WHERE t.branch_id=$1 GROUP BY t.id ORDER BY t.number', [branchId]);
  await goQuickSale(a);
  for (let i = 0; i < N; i++) {
    await urun(); if (DET) await gor('sepet');
    await d(async () => { const b = a.getByRole('button', { name: /Kredi kartı ile öde/ }).first(); dok++; await b.dblclick(); await a.getByText(/Ödeme alındı|Yeni satış/).first().waitFor(); }, 'kart'); await gor('kart'); await a.keyboard.press('Enter'); await sleep(700);
    await urun();
    await d(async () => { await tap(a.getByRole('button', { name: /^Ödeme (al|ekranı)/ }).first()); await gor('odeme'); await tap(a.getByRole('button', { name: /^Üçe böl/ })); await gor('ucte'); for (const y of [/^Nakit/, /^Kredi kartı/, /^Nakit/]) { await tap(a.getByRole('button', { name: y }).last()); await gor('yontem'); if (process.env.DUR) return; await tap(a.locator('button[aria-keyshortcuts="Enter"]').last()); await gor('onay'); } }, 'bol').catch((e) => t.log('BÖLME ' + e.message.slice(0, 200))); await sleep(900); await a.keyboard.press('Enter'); await sleep(700);
    await a.getByRole('button', { name: /^Tost, ₺/ }).first().tap(); await sleep(500);
    await d(async () => { await tap(a.getByRole('button', { name: 'Tost notu' })); await gor('not'); await tap(a.getByRole('button', { name: 'Soğansız' }).or(a.getByRole('checkbox', { name: 'Soğansız' })).first()); await tap(a.getByRole('button', { name: 'Kaydet', exact: true })); await a.locator('li[data-line]').filter({ hasText: 'Soğansız' }).waitFor(); await gor('not2'); }, 'not').catch((e) => t.log('NOT ' + e.message.slice(0, 200)));
    await a.getByRole('button', { name: /Kredi kartı ile öde/ }).first().tap(); await a.getByText(/Yeni satış/).first().waitFor(); await a.keyboard.press('Enter'); await sleep(700);
    if (DET) break;
  }
  const od = await odeme(); const say = {}; for (const x of od) { const q = x.status + ' ' + x.total + ' = ' + x.p.join('+'); say[q] = (say[q] ?? 0) + 1; } t.log('adisyonlar ' + JSON.stringify(say));
  t.log('not yazılan satırlar ' + JSON.stringify(await sql("SELECT l.name, l.note, count(*)::int FROM pos_ticket_lines l JOIN pos_tickets t ON t.id=l.ticket_id WHERE t.branch_id=$1 GROUP BY 1,2 ORDER BY 1,2", [branchId]))); for (const [w, l] of Object.entries(sonuc)) if (l.length) { const x = l.map((y) => y[1]).sort((p, q) => p - q); t.log(`${w}: ${l.length} tekrar, dokunuş ${[...new Set(l.map((y) => y[0]))]}, ortanca ${x[x.length >> 1]} ms, en yavaş ${x.at(-1)} ms`); }
} };
