/**
 * (g) POS-10b: kesikken nakit ödeme. Çevrimiçi açılan adisyona kesikken ürün
 * eklenir, nakit alınır (para üstü cihazda), ekran "Kapandı (kuyrukta)" der.
 * Bağlantı gelince sunucuda tam bir ödeme satırı (çevrimdışı işaretli,
 * istemci işlem kimlikli), adisyon PAID; kopya işlem yok.
 */
import assert from 'node:assert/strict';

import { duplicateOpIds, itemTotals, payments, ticketFull, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, expectQueued, expectTotals, goQuickSale, noPendingLines, ONLINE_AFTER_OUTAGE_MS, sel, sleep, TEXT, until, visible, waitBackOnline, waitConn, waitOfflineReady, waitQueueDrained } from '../lib/pos.mjs';

const kurus = (s) => Math.round(Number(s.replace(/[^\d,]/g, '').replace(',', '.')) * 100);

export default {
  name: 'g',
  title: 'Çevrimdışı nakit ödeme → para üstü cihazda, "Kapandı (kuyrukta)" → bağlan → tek ödeme, adisyon PAID, çevrimdışı işaretli',
  timeoutMs: 180_000,
  async run(t) {
    // POS-8: nakit açık kasa ister; cihaz kasanın açık olduğunu girişte öğrenir (kesikte nakdin ön koşulu).
    const lead = await t.apiTerminal('G-kasa', 'lead');
    await lead.api.ensureDrawer();
    const { page, context, terminal } = await t.pairedDevice('A', 'waiter');
    await goQuickSale(page);
    await addItem(page, 'Çay');
    await until(() => noPendingLines(page), { message: 'çevrimiçi Çay gönderilmedi' });
    const [T] = await until(async () => {
      const r = await ticketsOfTerminal(terminal.id);
      return r.length ? r : null;
    }, { message: 'sunucuda adisyon yok' });
    t.log(`çevrimiçi adisyon #${T.number}: Çay 1`);
    await waitConn(page, TEXT.online, 10_000);

    await waitOfflineReady(page, { requireIdb: false });
    await context.setOffline(true);
    await waitConn(page, TEXT.offline, 6_000);
    await addItem(page, 'Tost');
    await expectQueued(page, '');
    t.log('çevrimdışı: Tost eklendi (kuyrukta)');

    // Nakit: ekrandaki toplam 20 + 90 = 110 TL; hazır tutarlardan biri seçilir.
    await visible(sel.payCash(page), 5_000, '"Nakit ile öde"');
    await sel.payCash(page).click();
    await visible(sel.cashDialog(page), 5_000, 'nakit diyaloğu');
    const tenders = sel.tenderButtons(page);
    await until(async () => (await tenders.count()) > 0, { timeoutMs: 5_000, message: 'hazır tutar düğmesi yok' });
    const labels = await tenders.allInnerTexts();
    const pickIdx = labels.findIndex((l) => kurus(l) > 11_000);
    const idx = pickIdx >= 0 ? pickIdx : labels.length - 1;
    const tendered = kurus(labels[idx]);
    await tenders.nth(idx).click();
    const changeShown = await sel.cashDialog(page).getByLabel(TEXT.change).innerText();
    assert.equal(kurus(changeShown), tendered - 11_000, `para üstü ${changeShown}`);
    await sel.payQueued(page).click();

    const paid = sel.paidDialog(page);
    await visible(paid, 10_000, '"Ödeme alındı" ekranı');
    await visible(paid.getByText(TEXT.queuedClose), 3_000, '"Kapandı (kuyrukta)"');
    assert.equal(kurus(await paid.getByLabel(TEXT.changeDue).innerText()), tendered - 11_000, 'verilecek para üstü');
    t.log(`nakit ${tendered / 100} TL alındı, para üstü ${(tendered - 11_000) / 100} TL; kuyrukta kapandı`);

    await sleep(3_000); // kesikken yeniden denemeler
    assert.equal((await ticketFull(T.id)).status, 'OPEN', 'kesikken sunucuda adisyon açık kalmalı');
    assert.equal((await payments(T.id)).length, 0, 'kesikken sunucuda ödeme olmamalı');
    await paid.getByRole('button', { name: TEXT.newSale }).click();

    await context.setOffline(false);
    await waitBackOnline(page);
    await waitQueueDrained(page, 30_000);
    t.log('kuyruk boşaldı');

    const row = await until(async () => {
      const r = await ticketFull(T.id);
      return r?.status === 'PAID' ? r : null;
    }, { timeoutMs: 20_000, message: 'adisyon sunucuda PAID olmadı' });
    await expectTotals(() => itemTotals(T.id), { Çay: 1, Tost: 1 }, 'eşitleme sonrası kalemler');
    const pays = await payments(T.id);
    assert.equal(pays.length, 1, `tam bir ödeme satırı (bulunan ${pays.length})`);
    const [p] = pays;
    assert.equal(p.kind, 'CASH');
    assert.equal(p.status, 'SUCCESS');
    assert.equal(p.amount, 11_000);
    assert.equal(p.tendered, tendered);
    assert.equal(p.change, tendered - 11_000);
    assert.equal(p.offline, true, 'ödeme çevrimdışı işaretli');
    assert.ok(p.clientOpId, 'ödeme istemci işlem kimliği taşımalı');
    assert.ok(p.clientAt, 'ödemenin cihaz saati yazılmalı');
    assert.equal(row.paidTotal, 11_000);
    assert.deepEqual(await duplicateOpIds(T.id), [], 'aynı clientOpId iki kez yazılmamalı');
    t.log(`sunucu: #${T.number} PAID, tek nakit ödeme ${p.amount / 100} TL (çevrimdışı), para üstü ${p.change / 100} TL`);
    await waitConn(page, TEXT.online, ONLINE_AFTER_OUTAGE_MS);
  },
};
