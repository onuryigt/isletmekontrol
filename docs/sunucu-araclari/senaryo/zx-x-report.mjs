import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addItem, enterPin, goFloor, openTable, pair, sleep, visible } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zx', title: 'X raporu: salon süzgeci, yazıcı seçimi, kayıp yanıtta aynı istek, çift tıklama', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner, terminals: [terminal] } = s; const api = ownerApi(owner);
  for (const [ad, on] of [['Bahçe', 'B'], ['Teras', 'T']]) { const a = await api.post('/pos/areas', { branchId: owner.branchId, name: ad }); await api.put(`/pos/areas/${a.id}/layout`, { layoutVersion: 1, tables: [1, 2].map((n) => ({ name: `${on}${n}`, shape: 'RECT', x: n * 3, y: 0, w: 2, h: 2, rotation: 0, seats: 4 })), fixtures: [] }); }
  for (const [n, d] of [['Kasa fişi', true], ['Büro', false]]) await api.post('/pos/printers', { branchId: owner.branchId, name: n, connection: 'NETWORK', host: '192.168.1.5' + (d ? 0 : 1), isDefault: d });
  const { page: k } = await t.newDevice('Kasa'); k.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); const pic = (n) => k.screenshot({ path: `${process.env.OUT}-zx-${n}.png` });
  await pair(k, terminal.code); await enterPin(k, s.staff.lead.name, s.staff.lead.pin); await goFloor(k);
  const sekme = (ad) => k.getByRole('button', { name: new RegExp('^' + ad) }).or(k.getByRole('tab', { name: new RegExp('^' + ad) })).first(); let ilk = true;
  for (const [salon, masa, urun] of [['Bahçe', 'B1', 'Çay'], ['Teras', 'T1', 'Tost']]) {
    await sekme(salon).click(); await sleep(700); await openTable(k, masa); await addItem(k, urun); await sleep(1200); await k.getByRole('button', { name: /^Nakit ile öde/ }).click(); await sleep(1500);
    if (ilk) { ilk = false; await k.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await k.getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(2000); await k.getByRole('dialog').last().getByRole('button', { name: 'Kapat', exact: true }).last().click(); await sleep(600); await k.getByRole('button', { name: /^Nakit ile öde/ }).click(); await sleep(1200); }
    await k.getByRole('dialog').last().getByRole('button', { name: /^Ödemeyi al/ }).click(); await sleep(2000); const y = k.getByRole('button', { name: 'Yeni satış' }); if (await y.count()) await y.first().click(); await sleep(600); await goFloor(k).catch(() => {});
  }
  await k.getByRole('button', { name: 'Diğer işlemler' }).first().click().catch(() => {}); await sleep(400); const kv = k.getByRole('menuitem', { name: /Kasa ve/ }).or(k.getByRole('button', { name: /Kasa ve/ })); t.log('kasa menüsü ' + await kv.count()); await kv.first().click(); await sleep(1500);
  const D = k.getByRole('dialog').first(); await D.getByRole('tab', { name: 'X raporu' }).or(D.getByRole('button', { name: 'X raporu' })).first().click(); await sleep(1800); await pic('ilk'); 
  const f = D.getByRole('button', { name: 'Filtreler' }); if (await f.count()) await f.click(); 
  const sec = async (ad) => { await D.getByRole('combobox', { name: 'Salon' }).click(); const o = await k.getByRole('option').allInnerTexts(); await k.getByRole('option', { name: ad, exact: true }).click(); await sleep(300); return o; };
  const ozet = async () => (await D.innerText()).replace(/\s+/g, ' ').match(/Şube[^₺]{0,60}₺[\d.,]+.{0,120}/g)?.slice(0, 2);
  t.log('salonlar ' + (await sec('Bahçe')).join(' | ')); const istek = []; k.on('request', (r) => { if (/reports\/x/.test(r.url())) istek.push(r.method() + ' ' + r.url().split('/x')[1] + ' ' + (r.postData() ?? '')); });
  await D.getByRole('button', { name: 'Filtrele', exact: true }).click(); await sleep(2000); await pic('bahce'); t.log('Bahçe ' + JSON.stringify([await ozet(), istek]));
  t.log('metin ' + (await D.innerText()).replace(/\s+/g, ' ').slice(0, 900));
  await sec('Teras').catch(async () => { await f.click(); await sec('Teras'); }); istek.length = 0;
  let kay = 0; await k.route('**/reports/x/print', async (r) => { if (++kay === 1) { await r.fetch(); await r.abort(); } else await r.continue(); });
  await D.getByRole('button', { name: 'Yazdır', exact: true }).first().click(); await sleep(600); const P = k.getByRole('dialog').last(); await pic('yazdir'); await P.getByRole('combobox', { name: 'Yazıcı' }).click(); t.log('yazıcılar ' + (await k.getByRole('option').allInnerTexts()).join(' | ')); await k.getByRole('option', { name: 'Büro' }).click();
  t.log('pencere ' + (await P.innerText()).replace(/\s+/g, ' ')); await P.getByRole('button', { name: /^Yazdır/ }).last().dblclick(); await sleep(2500); await pic('kayip'); t.log('kayıp sonrası ' + (await P.innerText()).replace(/\s+/g, ' '));
  await P.getByRole('button', { name: /Yeniden|Tekrar|Yazdır/ }).last().dblclick(); await sleep(2500); const ids = istek.filter((x) => x.startsWith('POST')).map((x) => JSON.parse(x.slice(x.indexOf('{')))); t.log('baskı istekleri ' + JSON.stringify(ids.map((x) => [x.clientRequestId.slice(0, 6), x.areaId?.slice(0, 6), x.printerId?.slice(0, 6), x.scope])));
  t.log('baskı işleri ' + JSON.stringify(await sql("SELECT j.kind, p.name, j.status FROM pos_print_jobs j JOIN pos_printers p ON p.id = j.printer_id WHERE j.account_id = $1", [owner.accountId]).catch((e) => e.message)));
  await k.setViewportSize({ width: 390, height: 844 }); await sleep(700); await pic('telefon'); t.log('telefon taşma ' + await k.evaluate(() => document.documentElement.scrollWidth - innerWidth));
} };
