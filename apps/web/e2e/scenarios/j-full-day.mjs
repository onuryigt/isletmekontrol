/**
 * Bir iş günü baştan sona, gerçek sunucuyla: kasa açılışı → nakit satış →
 * nakit ve kartla bölünen hesap → kartlı hızlı satış → yönetici onaylı kısmi
 * iade → kesintide nakit satış → kasadan çıkış → X raporu → sayım ve gün sonu
 * → panel raporu. Bütün tutarlar kuruşu kuruşuna tutmalı.
 *
 * Kendi hesabını açar: gün kapanınca o şubede satış yapılamaz ve başka
 * senaryoların açık adisyonları günü kapatmaya engel olur.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { call, ownerApi } from '../lib/http.mjs';
import {
  addItem, enterPin, expectTotals, noPendingLines, openTable, pair, sel, until, visible, waitBackOnline, waitConn, waitOfflineReady, waitQueueDrained,
} from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';

const TL = 100;
const OPENING = 500 * TL;

/** Kasiyerin yetmediği işi onaylayan şube müdürü. */
async function addManager(api, branchId) {
  const role = (await api.get('/roles')).find((r) => r.name === 'Şube Müdürü');
  const invite = await api.post('/invitations', { email: `e2e-mudur.${Date.now()}@ornek.test`, roleId: role.id, units: [{ branchId }] });
  const joined = await call('POST', '/invitations/accept', {
    body: { token: invite.token, fullName: 'Mine Müdür', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200,
  });
  await api.put(`/pos/staff/${joined.membershipId}/pin`, { pin: '8642' });
  return { name: 'Mine Müdür', pin: '8642' };
}

export default {
  name: 'j',
  title: 'Bir iş günü: açılış → nakit, bölme, kart, iade, kesinti, çıkış → gün sonu ve panel raporu kuruşu kuruşuna',
  timeoutMs: 240_000,
  async run(t) {
    const { owner, staff, terminals: [terminal] } = await seed();
    const api = ownerApi(owner);
    const cashier = staff.lead;
    const manager = await addManager(api, owner.branchId);

    const { page } = await t.newDevice('G');
    await pair(page, terminal.code);
    await enterPin(page, cashier.name, cashier.pin);
    const dialog = page.getByRole('dialog').last();
    const menu = async (item) => {
      await page.getByRole('button', { name: 'Diğer işlemler' }).click();
      await page.getByRole('menuitem', { name: item }).click();
    };
    const paid = async (text) => {
      await visible(sel.paidDialog(page), 20_000, 'Ödeme alındı');
      if (text) await visible(sel.paidDialog(page).getByText(text), 5_000, String(text));
      await sel.paidDialog(page).getByRole('button', { name: /^Yeni satış/ }).click();
      await sel.paidDialog(page).waitFor({ state: 'hidden' });
    };
    const takeCash = () => sel.cashDialog(page).getByRole('button', { name: /^Ödemeyi al/ }).click();
    const sendCard = () => page.getByRole('button', { name: /^Terminale gönder/ }).click();
    const sold = () => until(() => noPendingLines(page), { message: 'kalemler gönderilmedi' });

    // Açılış ₺500
    await menu('Kasa ve vardiya');
    await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500');
    await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(page.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'), 10_000);
    await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
    t.log('kasa ₺500 ile açıldı');

    // Masa 1: ₺130, ₺200 verildi
    await openTable(page, 'Masa 1');
    await addItem(page, 'Çay', 2);
    await addItem(page, 'Tost');
    await sold();
    await sel.payCash(page).click();
    await sel.cashDialog(page).getByRole('button', { name: '₺200,00 alındı' }).click();
    await visible(sel.cashDialog(page).getByText('₺70,00'), 5_000, 'para üstü ₺70,00');
    await takeCash();
    await paid('₺70,00');
    t.log('Masa 1: ₺130 nakit, para üstü ₺70');

    // Masa 2: ₺90, yarısı nakit yarısı kart
    await openTable(page, 'Masa 2');
    await addItem(page, 'Tost');
    await sold();
    await page.getByRole('button', { name: 'Ödeme ekranı' }).click();
    await page.getByRole('button', { name: /^Yarıya böl/ }).click();
    await sel.payCash(page).last().click();
    await takeCash();
    await visible(page.getByRole('button', { name: 'Bölmeyi bitir' }), 15_000, 'ikinci pay');
    await page.getByRole('button', { name: 'Kredi kartı ile öde', exact: true }).click();
    await sendCard();
    await paid('Kredi kartı');
    t.log('Masa 2: ₺45 nakit + ₺45 kart');

    // Hızlı satış: ₺85 kart
    await sel.quickSale(page).click();
    await addItem(page, 'Kahve');
    await addItem(page, 'Simit');
    await sold();
    await page.getByRole('button', { name: /^Kredi kartı ile öde/ }).click(); // tek dokunuş, ayrıca onay istemez
    await paid();
    t.log('hızlı satış: ₺85 kart');

    // İlk fişten bir çay iade: kasiyerin yetkisi yok, müdür PIN'iyle onaylar
    await page.getByRole('button', { name: 'Son satışlar' }).click();
    await page.getByRole('button', { name: 'Adisyon #1 iade' }).click();
    await dialog.getByRole('button', { name: 'Kalem seç' }).click();
    await dialog.getByRole('button', { name: 'Çay iade adedi artır' }).click();
    await dialog.getByText('Hatalı tahsilat').click();
    await dialog.getByRole('button', { name: /^İade et · ₺20,00/ }).click();
    await visible(page.getByRole('dialog', { name: 'Yönetici onayı' }).getByText(manager.name), 10_000, 'tek onaycı seçili gelir');
    await page.keyboard.type(manager.pin, { delay: 40 });
    await page.getByRole('button', { name: 'Onayla', exact: true }).click();
    const refunds = await until(async () => {
      const rows = await sql('SELECT amount, approval_id FROM pos_refunds WHERE branch_id = $1', [owner.branchId]);
      return rows.length ? rows : null;
    }, { message: 'iade sunucuya yazılmadı' });
    assert.equal(refunds.length, 1, 'tek iade');
    assert.equal(refunds[0].amount, 20 * TL);
    assert.ok(refunds[0].approval_id, 'iade onay kaydına bağlı');
    t.log(`₺20 nakit iade, onaylayan ${manager.name}`);

    // Kesintide Masa 5: ₺100 nakit
    await page.goto('/satis');
    await waitOfflineReady(page);
    await page.context().setOffline(true);
    await waitConn(page, 'Çevrimdışı', 40_000);
    await openTable(page, 'Masa 5');
    await addItem(page, 'Tost');
    await addItem(page, 'Su');
    await sel.payCash(page).click();
    await takeCash();
    await paid(/Kapandı \(kuyrukta\)/);
    await page.context().setOffline(false);
    await waitBackOnline(page, 40_000);
    await waitQueueDrained(page, 40_000);
    t.log('kesintide ₺100 nakit, bağlantı dönünce aktarıldı');

    await expectTotals(async () => Object.fromEntries((await sql(
      `SELECT m.name, sum(p.amount)::int AS amount, count(*)::int AS n FROM pos_ticket_payments p
         JOIN pos_tickets k ON k.id = p.ticket_id JOIN pos_payment_methods m ON m.id = p.payment_method_id
        WHERE k.branch_id = $1 AND p.status = 'SUCCESS' GROUP BY 1`, [owner.branchId])).map((r) => [r.name, [r.amount, r.n]])),
    { Nakit: [275 * TL, 3], 'Kredi kartı': [130 * TL, 2] }, 'yönteme göre ödemeler', 30_000);

    // Kasadan ₺30 çıkış
    await menu('Kasa ve vardiya');
    await dialog.getByRole('button', { name: 'Para çıkışı' }).click();
    await dialog.getByRole('textbox', { name: /Tutar/ }).fill('30');
    await dialog.getByRole('textbox', { name: /Neden/ }).fill('Buz');
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await visible(page.getByText('Kasa hareketi kaydedildi.'), 10_000);
    // Kayıt ve yenileme sürerken sekmeler dokunuşu yok sayar.
    await until(() => dialog.getByRole('button', { name: 'Yenile' }).isEnabled(), { message: 'kasa ekranı meşgul kaldı' });

    // X raporu: 405 satış, 20 iade, 385 ciro
    await dialog.getByRole('tab', { name: 'X raporu' }).click();
    const xReport = [/Toplam ciro\s+₺385,00/, /Ürün tutarı\s+₺405,00/, /İptal ve iade tutarı\s+₺20,00/, /Ödeme tutarı\s+Brüt[^\n]*\s+₺405,00/];
    await until(async () => { const text = await dialog.innerText(); return xReport.every((row) => row.test(text)); }, { message: 'X raporu: ciro 385, ürün 405, iade 20, brüt ödeme 405 değil' });

    // Sayım: 500 + 130 + 45 + 100 − 20 − 30 = 725
    await dialog.getByRole('tab', { name: 'Gün sonu' }).click();
    for (const [note, count] of [['₺200,00', 3], ['₺100,00', 1], ['₺20,00', 1], ['₺5,00', 1]]) await dialog.getByLabel(`${note} × adet`).fill(String(count));
    await dialog.getByLabel('Kart (₺)').fill('130');
    await dialog.getByLabel('Kasada bırakılan (₺)').fill('500');
    await visible(dialog.getByText('Sayılan nakit ₺725,00'), 5_000);
    await dialog.getByRole('button', { name: 'Sayımı kaydet ve Z al' }).click();
    // İstek hiç çıkmadı, sunucu reddetti, özet açılmadı: üçü ayrı görünsün.
    const closing = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/pos/day-end'), { timeout: 20_000 })
      .catch((e) => { throw new Error(`gün sonu isteğine yanıt gelmedi: ${e.message}`); });
    const [closed] = await Promise.all([closing, page.getByRole('button', { name: 'Günü kapat' }).click()]);
    assert.ok(closed.ok(), `gün sonu reddedildi: ${closed.status()} ${await closed.text().catch(() => '')}`);
    await visible(page.getByText('Toplam fark ₺0,00'), 20_000, 'kapanış özeti');
    await visible(page.getByText('Nakit · Sayılan ₺725,00 · Beklenen ₺725,00 · Fark ₺0,00'), 5_000);
    await visible(page.getByText('Kart · Sayılan ₺130,00 · Beklenen ₺130,00 · Fark ₺0,00'), 5_000);
    t.log(`gün kapandı: kasa ₺${(OPENING + 225 * TL) / TL}, fark ₺0`);

    const closes = await sql('SELECT business_date::text AS day, total, receipt_count, cash_total, card_total FROM pos_day_closes WHERE branch_id = $1', [owner.branchId]);
    assert.equal(closes.length, 1, 'tek gün sonu kaydı');
    const { day, ...totals } = closes[0];
    assert.deepEqual(totals, { total: 385 * TL, receipt_count: 4, cash_total: 255 * TL, card_total: 130 * TL });

    const report = await api.get(`/sales/summary?from=${day}&to=${day}&branchId=${owner.branchId}`);
    const { gross, returns, net, receipts, returnCount } = report.totals;
    assert.deepEqual({ gross, returns, net, receipts, returnCount }, { gross: 405 * TL, returns: 20 * TL, net: 385 * TL, receipts: 4, returnCount: 1 });
    t.log('panel raporu aynı: satış ₺405, iade ₺20, net ₺385');
  },
};
