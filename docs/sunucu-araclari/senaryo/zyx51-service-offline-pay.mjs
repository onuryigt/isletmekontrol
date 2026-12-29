/** Otomatik servis ücreti (yüzde ve kişi başı) varken kesintide ürün ekleyip nakit alma: tutar denetimi doğru satışı durdurmamalı. TUR=PERCENT|FIXED|PER_GUEST */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goFloor, noPendingLines, openTable, pair, sel, sleep, until, waitOfflineReady } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx51', title: 'Servis ücretiyle kesintide ödeme', timeoutMs: 280_000, async run(t) {
  for (const [tur, deger] of [['PERCENT', 1250], ['FIXED', 1500], ['PER_GUEST', 700], ['NONE', 0]].filter((y) => !process.env.TUR || y[0] === process.env.TUR)) {
    const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
    await api.put('/pos/settings', { businessId, settings: { askGuestCount: tur === 'PER_GUEST' } });
    await api.put('/pos/ops/policy', { businessId, serviceChargeType: tur, serviceChargeValue: deger, serviceChargeAuto: tur !== 'NONE', serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
    const { page: a, context } = await t.newDevice(tur); a.setDefaultTimeout(9000); await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await sleep(1500);
    const yaz = async (e) => t.log(`${tur} ${e} ` + JSON.stringify((await a.locator('[role=dialog],[role=alert]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 230)).filter(Boolean)) + JSON.stringify(await sql('SELECT total, service_charge_total sc, status, paid_total od FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at', [branchId])));
    await sel.table(a, 'Masa 1').click(); await sleep(900); const ac = a.getByRole('button', { name: 'Masayı aç' }); const uc = a.getByRole('dialog').getByText('3', { exact: true }); if (await uc.count()) { await uc.click(); await sleep(300); if (await ac.count()) await ac.click(); } await sleep(1200);
    await addItem(a, 'Kahve'); await until(() => noPendingLines(a), { message: 'kahve' }); await waitOfflineReady(a, { requireIdb: false }).catch(() => {});
    // Kasa oturumu açılsın.
    await a.getByRole('button', { name: /^Ödeme (ekranı|al)/ }).last().click(); await sleep(1200); await a.getByRole('dialog').first().getByRole('button', { name: /^Nakit/ }).click(); await sleep(1200); if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).last().click(); await sleep(2000); }
    for (let i = 0; i < 4 && await a.getByRole('dialog').count(); i++) { await a.keyboard.press('Escape'); await sleep(700); } await yaz('bağlıyken');
    await context.setOffline(true); await sleep(4500); await addItem(a, 'Tost'); await sleep(1200); t.log(`${tur} kesintide toplam ` + (await a.locator('body').innerText()).replace(/\s+/g, ' ').match(/Toplam ₺[\d.,]+/)?.[0]); await a.screenshot({ path: `${process.env.OUT}-zyx51-${tur}.png` });
    await sel.payCash(a).click(); await sleep(1200); await yaz('kesintide nakit'); await a.getByRole('dialog').last().getByRole('button', { name: /^Ödemeyi al/ }).click(); await sleep(2500); await yaz('kesintide alındı');
    await context.setOffline(false); await until(async () => (await sql("SELECT 1 FROM pos_tickets WHERE branch_id=$1 AND status='PAID'", [branchId])).length, { message: tur + ' kapanmadı', timeout: 60000 }); await yaz('bağlanınca'); await a.close();
  }
} };
