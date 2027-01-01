/** #701: kesintide ürüne göre bölme (indirimli adisyon) ve biniş kartı okutma (zorunlu). EN KOYU BOL=1|KART=1 */
import { enterPin, openTable, pair, addItem, sleep, deviceToken, waitOfflineReady } from '../lib/pos.mjs'; import { ownerApi, terminalApi } from '../lib/http.mjs'; import { seed } from '../lib/seed.mjs'; import { sql } from '../lib/db.mjs'; import { addMudur } from '../lib/mudur.mjs';
export default { name: 'zyx245', title: '#701 bölme ve biniş kartı', timeoutMs: 290_000, async run(t) {
  const EN = +(process.env.EN ?? 1366), KOYU = process.env.KOYU === '1'; const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const M = await addMudur(api, branchId);
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false, tableSales: true, multiTicket: true, ...(process.env.KART ? { boardingPass: 'REQUIRED' } : {}) }, offline: { enabled: true, maxMinutes: 240, allowCash: true } });
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: EN, height: EN > 900 ? 768 : 844 }, colorScheme: KOYU ? 'dark' : 'light' } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('HATA ' + e.message));
  const giden = []; p.on('request', (r) => { if (/YILMAZ|ABC123/i.test(decodeURIComponent(r.url()) + (r.postData() ?? ''))) giden.push(r.method() + ' ' + r.url().slice(-60) + ' ' + (r.postData() ?? '').slice(0, 900)); });
  await pair(p, s.terminals[0].code); const dv = await deviceToken(p); const k = terminalApi(dv, await terminalApi(dv).login(M, '8642')); await k.ensureDrawer(); await sql('UPDATE pos_terminals SET revoked_at=now() WHERE id=$1', [s.terminals[1].id]).catch(() => {});
  await enterPin(p, 'Mine Müdür', '8642'); await sleep(2500); const foto = (a) => p.screenshot({ path: `/tmp/p701-${a}-${EN}${KOYU ? '-k' : ''}.png` }); const metin = async () => (await p.getByRole('dialog').last().innerText().catch(() => 'yok')).replace(/\s+/g, ' ').slice(0, 700);
  await openTable(p, 'Masa 1'); await sleep(1500);
  for (const n of ['Kahve', 'Tost', 'Çay', 'Çay', 'Çay']) await addItem(p, n); await sleep(2000);
  if (process.env.KART) {
    const oku = async (kod) => { for (const c of kod) await p.keyboard.press(c === ' ' ? 'Space' : c === 'İ' ? 'İ' : c, { delay: 0 }).catch(() => p.keyboard.type(c)); await p.keyboard.press('Enter'); };
    const ode = p.getByRole('button', { name: /Nakit/ }).first(); await ode.click().catch((e) => t.log('öde ' + e.message.slice(0, 80))); await sleep(1500); t.log('kartsız öde: ' + await metin()); await foto('kart-pencere');
    if (process.env.PENCERE) {
      const hizli = (k, hedef) => p.evaluate(async ([k, hedef]) => { const h = hedef ? document.querySelector(hedef) : document.body; for (const c of [...k, 'Enter']) { await new Promise((r) => setTimeout(r, 5)); (h ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: c, bubbles: true, cancelable: true })); } }, [k, hedef]);
      const yaz = async (a) => t.log(a + ': ' + JSON.stringify(await sql('SELECT boarding_pass b, total FROM pos_tickets WHERE branch_id=$1', [branchId])) + ' | adet ' + JSON.stringify((await sql('SELECT l.name, l.quantity::float q FROM pos_ticket_lines l JOIN pos_tickets t ON t.id=l.ticket_id WHERE t.branch_id=$1 AND l.removed_at IS NULL ORDER BY l.created_at', [branchId])).map((x) => x.name + x.q)) + ' | pencere ' + (await metin()).slice(0, 130) + ' | uyarı ' + (await p.getByRole('alert').allInnerTexts()).join('/').slice(0, 160));
      await p.evaluate(() => document.activeElement?.blur?.()); await hizli('M1YILMAZ/ONUR         EABC123 ISTAYTTK 2134 002Y012A0045 100'); await sleep(2500); await yaz('pencerede okutma'); await foto('pencere'); const kay = p.getByRole('dialog').last().getByRole('button', { name: 'Kaydet' }); if (await kay.count()) { await kay.click().catch(() => {}); await sleep(1500); await yaz('kaydet'); }
      for (let i = 0; i < 3 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await sleep(700); }
      await p.getByText('Tost', { exact: true }).last().click().catch(() => {}); await sleep(600); await hizli('M1YILMAZ/ONUR         EAB2CDE ISTMXPTK 1873 002Y012A0045 147+++5181--70X'); await sleep(2500); await yaz('satır seçili okutma');
      await p.keyboard.type('+'); await sleep(1500); await yaz('elle +'); await p.keyboard.type('3*'); await sleep(300); await addItem(p, 'Simit'); await sleep(2000); await yaz('elle 3* Simit'); await p.keyboard.type('2*'); await p.getByRole('button', { name: /^Simit,/ }).first().click(); await sleep(2500); await yaz('2* hemen dokunma');
      const kutu = p.getByRole('searchbox').or(p.getByPlaceholder(/Ara|ürün/i)).first(); if (await kutu.count() && await kutu.isVisible()) { await kutu.click(); await p.keyboard.type('M1YILMAZ/ONUR         EAB2CDE ISTESBTK 2222 002Y012A0045 100', { delay: 2 }); await p.keyboard.press('Enter'); await sleep(2500); await yaz('arama kutusu [' + await kutu.inputValue() + ']'); } else t.log('arama kutusu görünmüyor'); await foto('pencere-son'); t.log('istekte ad: ' + JSON.stringify(giden)); return;
    }
    await p.keyboard.press('Escape'); await sleep(800);
    const kod = 'M1YILMAZ/ONUR         EABC123 ISTAYTTK 2134 002Y012A0045 147>5181  7002BTK              2A23521234567890 1TK TK 123456789           N3AS';
    if (!process.env.CARPAN) {
    await p.evaluate(() => document.activeElement?.blur?.()); await p.keyboard.type(kod, { delay: 2 }); await p.keyboard.press('Enter'); await sleep(2500); await foto('kart-okundu'); }
    t.log('okundu: ' + JSON.stringify(await sql('SELECT boarding_pass FROM pos_tickets WHERE branch_id=$1', [branchId]))); t.log('arama kutusu: ' + await p.getByRole('searchbox').first().inputValue().catch(() => 'yok'));
    if (process.env.CARPAN) { // X'ten önce rakam: gizli çarpan kalır mı?
      await p.evaluate(() => document.activeElement?.blur?.()); await p.evaluate(async (k) => { for (const c of [...k, 'Enter']) { await new Promise((r) => setTimeout(r, 5)); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: c, bubbles: true, cancelable: true })); } }, 'M1YILMAZ/ONUR         EAB2CDE ISTMXPTK 1873 002Y012A0045 100'); await sleep(2000); await foto('kart-carpan');
      await addItem(p, 'Simit'); await sleep(2500); t.log('okutma sonrası bir Simit: ' + JSON.stringify(await sql('SELECT l.name, l.quantity, l.total FROM pos_ticket_lines l JOIN pos_tickets t ON t.id=l.ticket_id WHERE t.branch_id=$1 AND l.removed_at IS NULL ORDER BY l.created_at', [branchId]))); await foto('kart-carpan2'); return;
    }
    await ode.click().catch(() => {}); await sleep(1500); t.log('kartlı öde: ' + (await metin()).slice(0, 160)); await foto('kart-ode'); await p.keyboard.press('Escape'); await sleep(700);
    // Kesintide okutma: yolcu adı aramaya, ekrana, depoya düşer mi?
    await waitOfflineReady(p, { requireIdb: false }).catch(() => {}); await context.setOffline(true); await sleep(8000);
    await p.evaluate(() => document.activeElement?.blur?.()); await p.keyboard.type(kod, { delay: 2 }); await p.keyboard.press('Enter'); await sleep(2000); await foto('kart-kesinti');
    t.log('kesintide ekranda ad: ' + /YILMAZ|ABC123/.test(await p.locator('body').innerText()) + ' | uyarı ' + (await p.getByRole('alert').allInnerTexts()).join(' / ').slice(0, 300));
    await context.setOffline(false); await sleep(8000);
    t.log('depoda ad: ' + await p.evaluate(async () => { let h = JSON.stringify({ ...localStorage, ...sessionStorage }); for (const d of await indexedDB.databases()) { const db = await new Promise((r) => { const q = indexedDB.open(d.name); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); if (!db) continue; for (const n of db.objectStoreNames) h += JSON.stringify(await new Promise((r) => { const q = db.transaction(n).objectStore(n).getAll(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); })); db.close(); } return /YILMAZ|ABC123/.test(h); }));
    t.log('istekte ad: ' + JSON.stringify(giden)); await foto('kart-donus'); t.log('dönüşte ekran ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 700)); t.log('sunucuda ' + JSON.stringify(await sql("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND (table_name ILIKE '%sync_report%' OR table_name ILIKE '%sync_error%')"))); return;
  }
  await waitOfflineReady(p, { requireIdb: false }).catch(() => {}); await context.setOffline(true); await sleep(9000); await foto('bol-once');
  await p.getByRole('button', { name: /^Böl$|Hesabı böl/ }).first().click(); await sleep(1200); t.log('böl: ' + await metin()); await p.getByRole('button', { name: 'Ürüne göre' }).click(); await sleep(900); t.log('liste: ' + await metin()); await foto('bol-liste');
  t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  const sec = async (n) => { const d = p.getByRole('dialog').last(); await d.getByText(n, { exact: true }).first().click(); await sleep(500); };
  const al = async (ad) => { const d = p.getByRole('dialog').last(); await d.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(1200); const o = p.getByRole('dialog').last(); t.log(ad + ' pencere: ' + (await metin()).slice(0, 220)); await o.getByRole('button', { name: /Ödemeyi/ }).last().click(); await sleep(2000); t.log(ad + ' sonra: ' + (await metin()).slice(0, 420)); await foto('bol-' + ad); };
  await sec('Kahve'); await al('birinci');
  await p.getByRole('button', { name: 'Bölmeyi bitir' }).click(); await sleep(1500); t.log('kapanınca: ' + (await p.getByRole('alert').allInnerTexts()).join(' / ').slice(0, 200));
  await p.getByRole('button', { name: /^Böl$|Hesabı böl/ }).first().click(); await sleep(1200); t.log('yeniden: ' + await metin()); await foto('bol-yeniden');
  await sec('Çay'); await foto('bol-adet'); await al('ikinci');
  await p.getByRole('button', { name: /Tümünü seç|Hepsini seç|Tümü/ }).last().click().catch((e) => t.log('hepsi ' + e.message.slice(0, 80))); await sleep(600); await al('son');
  await context.setOffline(false); await sleep(22000); await foto('bol-donus');
  t.log('adisyon ' + JSON.stringify(await sql('SELECT status, total FROM pos_tickets WHERE branch_id=$1', [branchId]))); t.log('ödeme ' + JSON.stringify(await sql('SELECT p.amount, p.status FROM pos_ticket_payments p JOIN pos_tickets t ON t.id=p.ticket_id WHERE t.branch_id=$1 ORDER BY p.created_at', [branchId])));
} };
