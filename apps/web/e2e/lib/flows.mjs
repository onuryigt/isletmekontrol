/** Çok cihazlı senaryoların (f*) ortak adımları. */
import assert from 'node:assert/strict';

import { expireLock, ticketsOfTable } from './db.mjs';
import { addItem, noPendingLines, openTable, sel, sleep, until, visible } from './pos.mjs';

/** Cihaz açar, masayı açar, çevrimiçi ürün ekler; sunucudaki açık adisyonu döner. */
export async function tableWithItem(t, label, staffKey, tableName, item) {
  const d = await t.pairedDevice(label, staffKey);
  await openTable(d.page, tableName);
  await addItem(d.page, item);
  await until(() => noPendingLines(d.page), { message: `${label}: ${item} gönderilmedi` });
  d.T = await openTicketOn(t, tableName);
  t.log(`${label} (${d.staff.name}) ${tableName} → #${d.T.number}: ${item}`);
  return d;
}

export async function openTicketOn(t, tableName, { timeoutMs = 15_000 } = {}) {
  return until(async () => (await ticketsOfTable(t.seed.owner.branchId, tableName)).find((x) => x.status === 'OPEN'), {
    timeoutMs,
    message: `${tableName} için sunucuda açık adisyon yok`,
  });
}

/** B cihazı işini bitirip bıraktı: bağlam kapanır, kirası düşer. */
export async function leave(device, ticketId) {
  await device.context.close();
  if (ticketId) await expireLock(ticketId);
}

/**
 * Çakışma ekranını bekler (kendiliğinden açılmazsa bağlantı göstergesine
 * dokunup panelde arar), açıklamayı denetler, metnini döner.
 */
export async function expectConflict(page, explanation, { timeoutMs = 30_000 } = {}) {
  let opened = false;
  await until(async () => {
    if (await sel.conflict(page).isVisible().catch(() => false)) return true;
    if (!opened && (await sel.connButton(page).count())) {
      await sleep(8_000);
      if (await sel.conflict(page).isVisible().catch(() => false)) return true;
      opened = true;
      await sel.connButton(page).click().catch(() => undefined);
    }
    return false;
  }, { timeoutMs, message: 'çakışma ekranı görünmedi' });
  const text = await sel.conflict(page).innerText();
  assert.match(text, explanation, `çakışma açıklaması beklenen değil:\n${text}`);
  return text;
}

export async function chooseConflict(page, action) {
  const btn = sel.conflictAction(page, action);
  await visible(btn, 5_000, `çakışma seçeneği ${action}`);
  await btn.first().click();
}
