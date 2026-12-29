/** Kasa aktarımı uyarısı ve hareket yolu (#583, #582): sınırlı/sınırsız kasa, rapor yetkisi olan/olmayan kişi. */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { newTerminal, seed } from '../lib/seed.mjs';
export default { name: 'zyx66', title: 'Aktarım uyarısı', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const uye = await addMudur(api, branchId);
  if (process.env.SINIR) await api.put('/pos-admin/cash-limits', { businessId, tillLimit: 5000000 });
  await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Paket kasası' }); const { tills } = await api.get(`/pos-admin/drawers/${branchId}/tills`); const ana = tills.find((x) => x.main), pk = tills.find((x) => !x.main);
  const pt = await newTerminal(s.owner, 'Paket'); await api.patch(`/pos/terminals/${pt.id}`, { drawerId: pk.id });
  const cihaz = async (ad, kod, kim, pin) => { const { page } = await t.newDevice(ad); await pair(page, kod).catch(() => {}); await enterPin(page, kim, pin); return { page, d: await deviceToken(page) }; };
  const A = await cihaz('A', s.terminals[0].code, 'Mine Müdür', '8642'), B = await cihaz('B', pt.code, 'Mine Müdür', '8642'); const giris = async (x) => terminalApi(x.d, await terminalApi(x.d).login(uye, '8642'));
  const ka = await giris(A), kb = await giris(B); await ka.post(`/pos/drawers/${ana.id}/open`, { opening: 50000 }); await kb.post(`/pos/drawers/${pk.id}/open`, { opening: 0 });
  const gun = await ka.get('/pos/day-end'); t.log('beklenen alanı ' + JSON.stringify({ expectedCash: gun.expectedCash, cashLimit: gun.cashLimit, canReport: gun.canReport }));
  const ac = async (p) => { await p.getByRole('button', { name: 'Diğer işlemler' }).click(); await p.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click(); await sleep(1500); };
  const dene = async (p, ad) => { const D = p.getByRole('dialog').last(); await ac(p); await D.getByRole('button', { name: 'Kasa aktarımı' }).click(); await D.getByRole('button', { name: 'Paket kasası' }).click();
    for (const tl of ['500', '500,01', '9000']) { await D.getByRole('textbox', { name: /^Tutar/ }).first().fill(tl); await sleep(200); t.log(`${ad} ${tl}: ` + JSON.stringify((await D.getByRole('alert').allInnerTexts()).filter((x) => /aktarım/i.test(x)))); }
    await p.screenshot({ path: `${process.env.OUT}-zyx66-${ad}.png` }); return D; };
  const D = await dene(A.page, 'mudur'); await D.getByRole('textbox', { name: /^Tutar/ }).first().fill('120'); await D.getByRole('textbox', { name: 'Neden' }).fill('Bozuk para'); await D.getByRole('button', { name: /→ Paket kasası/ }).click(); await sleep(1800); await D.getByRole('tab', { name: 'Hareketler' }).click(); await sleep(1200); t.log('hareketler: ' + (await D.innerText()).replace(/\s+/g, ' ').slice(-400)); await A.page.screenshot({ path: `${process.env.OUT}-zyx66-hareket.png` });
  const p2 = B.page; await ac(p2); const D2 = p2.getByRole('dialog').last(); await D2.getByRole('tab', { name: 'Hareketler' }).click(); await sleep(1200); t.log('hedef kasada: ' + (await D2.innerText()).replace(/\s+/g, ' ').slice(-300));
  const C = await cihaz('C', (await newTerminal(s.owner, 'Üç')).code, 'Selin Sorumlu', '9753'); await dene(C.page, 'yetkisiz').catch((e) => t.log('yetkisiz: ' + e.message.slice(0, 150)));
} };
