/** Kesintide rastgele ikram, iptal, zayi, indirim ve ürün; sonra nakit. Dönüşte sunucunun hesabı ekrandakiyle aynı mı, çakışma kaldı mı?
 * TOHUM=1 TUR=4 ADIM=6; SERVIS=1250 yüzde servis; DBL=1 onay düğmesine çift dokunur; EN=1366|390. */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql, payments } from '../lib/db.mjs';
import { addItem, deviceToken, enterPin, goFloor, openTable, pair, sel, sleep, until, waitConn, TEXT } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
const E = process.env; let x = Number(E.TOHUM ?? 1) * 7919; const r = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor(x / 65536) % n; };
export default { name: 'zyx152', title: 'Kesintide para işlemleri', timeoutMs: 295_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const m = await addMudur(api, branchId);
  await api.put('/pos/settings', { businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true, allowOps: true } });
  if (E.SERVIS) await api.put('/pos/ops/policy', { businessId, serviceChargeType: 'PERCENT', serviceChargeValue: Number(E.SERVIS), serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
  await api.post('/pos/ops/discounts', { businessId, name: 'Komşu', type: 'PERCENT', value: 1750, maxAmount: 1300, scope: 'ANY' }).catch((e) => t.log('indirim ' + e.message.slice(0, 200)));
  const EN = Number(E.EN ?? 1366); const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: EN, height: EN < 600 ? 844 : 768 } } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(p, s.terminals[0].code).catch(() => {}); const k = terminalApi(await deviceToken(p), await terminalApi(await deviceToken(p)).login(m, '8642')); await k.ensureDrawer(); await enterPin(p, 'Mine Müdür', '8642'); await sleep(2000);
  const bas = (b) => E.DBL ? b.dblclick() : b.click(); const d = () => p.getByRole('dialog').last(); const kapat = async () => { for (let i = 0; i < 4 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await sleep(350); } };
  const toplam = async () => { const y = (await p.getByLabel('Toplam', { exact: true }).last().innerText()).match(/₺([\d.]+),(\d\d)/); return y ? Number(y[1].replace(/\./g, '') + y[2]) : NaN; };
  let hata = 0;
  for (let n = 1; n <= Number(E.TUR ?? 3); n++) {
    await goFloor(p); await openTable(p, 'Masa ' + n); for (const u of ['Çay', 'Çay', 'Tost', 'Kahve'].slice(0, 2 + r(3))) await addItem(p, u); await sleep(700); await p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1500);
    const [{ id }] = await sql('SELECT id FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [branchId]);
    await context.setOffline(true); await waitConn(p, TEXT.offline, 40_000).catch(() => {}); const iz = []; const don = async () => { if (!(await p.getByLabel('Toplam', { exact: true }).count())) { await openTable(p, 'Masa ' + n); await sleep(900); } }; await don();
    for (let a = 0; a < Number(E.ADIM ?? 6); a++) {
      const is = r(6); const once = await toplam();
      try {
        if (is === 0) { const u = ['Su', 'Çay', 'Tost', 'Simit'][r(4)]; await addItem(p, u); await sleep(500); if (r(2)) await p.locator('button', { hasText: /^Gönder$/ }).first().click({ timeout: 1500 }).catch(() => {}); await sleep(900); await don(); iz.push(`+${u}`); }
        else if (is === 5) {
          await p.getByRole('button', { name: 'Diğer işlemler' }).last().click(); await p.getByRole('menu').getByText('Adisyon işlemleri').click(); const o = d().getByRole('menuitem', { name: /^Adisyon indirimi/ }).first(); if (await o.isDisabled()) { iz.push('adisyon indirimi kapalı'); await kapat(); continue; }
          await o.click(); await sleep(400); const tanim = r(2); if (tanim) { await d().getByRole('tab').last().click(); await d().getByRole('radio', { name: /^Komşu/ }).click(); } else await d().getByRole('textbox', { name: /Yüzde/ }).fill(String(3 + r(30)));
          await d().getByRole('radiogroup', { name: /Sebep/ }).getByRole('radio').first().click({ timeout: 1200 }).catch(() => {}); await bas(d().getByRole('button', { name: /^İndirim uygula/ })); await sleep(900); iz.push(tanim ? 'Komşu' : '%indirim');
        } else {
          const L = p.locator('li[data-line]'); const c = await L.count(); if (!c) { iz.push('kalem yok'); continue; } const li = L.nth(r(c)); const e = li.locator('button[aria-expanded]').first(); if (await e.getAttribute('aria-expanded') !== 'true') await e.click(); await sleep(300);
          await p.getByRole('button', { name: /işlemleri$/ }).last().click(); await sleep(400); const ad = ['', 'İkram', 'İptal', 'Zayi', 'İndirim'][is]; const o = d().getByRole('menuitem', { name: new RegExp('^' + ad) }).first();
          if (!(await o.count()) || await o.isDisabled()) { iz.push(ad + ' kapalı'); await kapat(); continue; } await o.click(); await sleep(400);
          if (is === 4) await d().getByRole('textbox', { name: /Yüzde/ }).fill(String(3 + r(40)));
          else { const g = d().getByRole('button', { name: /azalt|Azalt|eksilt|Eksilt/ }).first(); if (r(2) && await g.count() && await g.isEnabled()) await g.click(); }
          const sb = d().getByRole('radiogroup').getByRole('radio'); if (is !== 4) await sb.first().click({ timeout: 1200 }).catch(() => {}); else await d().getByRole('radiogroup', { name: /Sebep/ }).getByRole('radio').first().click({ timeout: 1200 }).catch(() => {});
          await bas(d().getByRole('button', { name: /^(İkram et|İptal et|Zayi|İndirim uygula)/ }).last()); await sleep(900); iz.push(ad);
        }
        if (await p.getByRole('dialog').count()) { iz.push('RET: ' + (await d().locator('[role=alert]').allInnerTexts()).join(' ').replace(/\s+/g, ' ').slice(0, 140)); await kapat(); }
        iz.push(`${once / 100}→${await toplam() / 100}`);
      } catch (e) { iz.push('HATA ' + e.message.split('\n')[0].slice(0, 110)); await p.screenshot({ path: `${E.OUT}-zyx152-hata.png` }); await kapat(); }
    }
    const ekran = await toplam(); if (n === 1) await p.screenshot({ path: `${E.OUT}-zyx152-${EN}.png` });
    let ode = 'alınmadı'; if (ekran > 0) { await sel.payCash(p).click().catch(() => {}); await sleep(800); if (await p.getByRole('dialog').count()) { await d().locator('button[aria-keyshortcuts="Enter"]').last().click().catch(() => {}); await sleep(1500); ode = 'alındı'; } await kapat(); }
    await context.setOffline(false); await sleep(1500); await until(async () => !(await p.evaluate(() => 0)) && (await sql('SELECT status FROM pos_tickets WHERE id=$1', [id]))[0].status !== 'OPEN' , { timeout: ekran > 0 ? 25_000 : 9000 }).catch(() => {}); await sleep(1500);
    const [T] = await sql('SELECT total, paid_total, discount_total, service_charge_total, status FROM pos_tickets WHERE id=$1', [id]); const P = await payments(id).catch(() => []); const ck = await p.getByRole('button', { name: /akışma/ }).count();
    const iyi = T.total === ekran && !ck && (ekran <= 0 || T.paid_total === ekran); if (!iyi) hata++;
    t.log(`${iyi ? 'AYNI' : 'FARKLI !!'} masa ${n}: ekran ${ekran / 100} sunucu ${T.total / 100} ödenen ${T.paid_total / 100} ${T.status} nakit ${ode} çakışma ${ck} | ${iz.join(' ; ')}`); if (!iyi) await p.screenshot({ path: `${E.OUT}-zyx152-fark${n}.png` });
  }
  t.log('farklı ' + hata);
} };
