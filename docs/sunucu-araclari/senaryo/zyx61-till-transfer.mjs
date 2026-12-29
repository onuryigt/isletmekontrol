/** Kasalar arası aktarım (#577): çift dokunma, kayıp yanıt, hiç ulaşmayan istek, hedefin kapanıp açılması; gerçek sunucuda iki kasanın hareketleri. */
import assert from 'node:assert/strict';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx61', title: 'Kasalar arası aktarım', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { branchId } = s.owner; const uye = await addMudur(api, branchId);
  await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Paket kasası' }); const { tills } = await api.get(`/pos-admin/drawers/${branchId}/tills`);
  const ana = tills.find((x) => x.main), pk = tills.find((x) => !x.main); const pt = await newTerminal(s.owner, 'Paket'); await api.patch(`/pos/terminals/${pt.id}`, { drawerId: pk.id });
  const cihaz = async (ad, kod) => { const { page, context } = await t.newDevice(ad); await pair(page, kod).catch(() => {}); await enterPin(page, 'Mine Müdür', '8642'); const d = await deviceToken(page); return { page, context, d }; };
  const A = await cihaz('A', s.terminals[0].code), B = await cihaz('B', pt.code); const giris = async (x) => terminalApi(x.d, await terminalApi(x.d).login(uye, '8642'));
  let kb = await giris(B); const ka = await giris(A); await ka.post(`/pos/drawers/${ana.id}/open`, { opening: 50000 }); await kb.post(`/pos/drawers/${pk.id}/open`, { opening: 0 });
  const p = A.page, D = p.getByRole('dialog').last(); let mod = ''; const giden = [];
  await A.context.route(/\/pos\/drawers\/[^/]+\/movements/, async (r) => { if (r.request().method() !== 'POST') return r.continue(); giden.push(r.request().postDataJSON()); const m = mod; mod = ''; if (m === 'yanit') { await r.fetch(); return r.abort(); } if (m === 'istek') return r.abort(); return r.continue(); });
  const defter = async () => (await sql('SELECT COALESCE(d.name,\'Ana kasa\') AS name, m.kind, m.amount FROM pos_cash_movements m JOIN pos_drawer_sessions x ON x.id=m.session_id JOIN pos_drawers d ON d.id=x.drawer_id WHERE m.branch_id=$1 AND m.kind IN (\'IN\',\'OUT\') ORDER BY m.created_at, m.kind DESC', [branchId])).map((x) => `${x.name} ${x.kind} ${x.amount}`);
  const uyari = async () => (await D.getByRole('alert').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 420);
  const ac = async () => { if (await p.locator('#drawer-title').count()) return; await p.getByRole('button', { name: 'Diğer işlemler' }).click(); await p.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1200); };
  const doldur = async (tl) => { await D.getByRole('button', { name: 'Kasa aktarımı' }).click(); await D.getByRole('button', { name: 'Paket kasası' }).click(); await D.getByRole('textbox', { name: /^Tutar/ }).first().fill(tl); await D.getByRole('textbox', { name: 'Neden' }).fill('Bozuk para'); };
  const yolla = () => D.getByRole('button', { name: /→ Paket kasası/ });
  await ac(); await D.getByRole('button', { name: 'Kasa aktarımı' }).waitFor(); await doldur('220,01'); t.log('düğme: ' + await yolla().innerText()); await p.screenshot({ path: `${process.env.OUT}-zyx61-form.png` });
  await yolla().dblclick(); await sleep(1800); t.log('1 çift dokunma: ' + JSON.stringify(await defter()) + ' ' + await uyari()); assert.equal((await defter()).length, 2);
  // Yanıt kaybolur; aynı tutarlı olağan çıkışla karışmaz.
  await doldur('50'); mod = 'yanit'; await yolla().click(); await sleep(2200); t.log('2 yanıt kayıp: ' + await uyari()); await p.reload(); await sleep(1500); if (await p.getByText('Kim satış yapıyor?').count()) await enterPin(p, 'Mine Müdür', '8642'); await ac(); t.log('2 yenileyince: ' + await uyari());
  await D.getByRole('button', { name: /Sonucu öğren/ }).click(); await sleep(1800); t.log('2 sonuç: ' + await uyari() + ' ' + JSON.stringify(await defter())); assert.equal((await defter()).length, 4);
  // İstek hiç ulaşmaz, sayfa yenilenir.
  await doldur('30'); mod = 'istek'; await yolla().click(); await sleep(2200); await p.reload(); await sleep(1500); if (await p.getByText('Kim satış yapıyor?').count()) await enterPin(p, 'Mine Müdür', '8642'); await ac(); await D.getByRole('button', { name: /Sonucu öğren/ }).click(); await sleep(1500); t.log('3 ulaşmadı: ' + await uyari());
  await doldur('30'); t.log('3 yeniden girince düğme: ' + await yolla().innerText() + ' kapalı=' + await yolla().isDisabled()); await p.screenshot({ path: `${process.env.OUT}-zyx61-ulasmadi.png` });
  if (await yolla().isDisabled()) { await D.getByRole('button', { name: 'Vazgeç' }).first().click(); await sleep(900); await p.getByRole('dialog').last().getByRole('button', { name: 'Vazgeç' }).click(); await sleep(1500); t.log('3 vazgeçince: ' + await uyari()); t.log('3 düğme kapalı=' + await yolla().isDisabled().catch(() => 'yok')); }
  await yolla().click(); await sleep(1800); t.log('3 son: ' + JSON.stringify(await defter())); assert.equal((await defter()).length, 6);
  // Hedef kapanıp yeniden açılır.
  await doldur('10'); kb = await giris(B); const g = await kb.get('/pos/day-end'); await kb.post(`/pos/drawers/${pk.id}/close`, { sessionId: g.session.id, cash: 30001, banks: [], mobile: 0, carryOver: 0, endDay: false, reason: 'Deneme' }); kb = await giris(B); await kb.post(`/pos/drawers/${pk.id}/open`, { opening: 0 });
  await yolla().click(); await sleep(2000); t.log('4 hedef değişti: ' + await uyari() + ' ' + JSON.stringify((await defter()).length)); assert.equal((await defter()).length, 6);
  const tutar = await D.getByRole('textbox', { name: /^Tutar/ }).first().inputValue(); t.log('4 tutar kaldı mı: ' + tutar); await D.getByRole('button', { name: 'Paket kasası' }).click(); await yolla().click(); await sleep(1800); assert.equal((await defter()).length, 8);
  // Kasadakinden fazla.
  await doldur('9000'); await yolla().click(); await sleep(1800); t.log('5 kasadan fazla: ' + await uyari() + ' ' + (await defter()).length);
  for (const [ad, k, i] of [['ana', ka, ana.id], ['paket', kb, pk.id]]) { const x = await k.get('/pos/day-end?drawerId=' + i); t.log(ad + ' beklenen ' + JSON.stringify(x.expected ?? x.system ?? x.totals ?? Object.keys(x)).slice(0, 300)); }
  await D.getByRole('tab', { name: 'Hareketler' }).click(); await sleep(1200); t.log('hareketler: ' + (await D.innerText()).replace(/\s+/g, ' ').slice(0, 1300)); t.log('istek ' + giden.length);
} };
