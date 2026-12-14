/** Çok cihazlı senaryoların (f*) ortak adımları. */
import assert from 'node:assert/strict';

import { expireLock, ticketsOfTable } from './db.mjs';
import { addItem, noPendingLines, openTable, sel, TEXT, until, visible } from './pos.mjs';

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
 * Çakışma ekranını bekler: kendiliğinden açık değilse bildirimdeki
 * "Çakışmayı aç"a, o da yoksa göstergeye → panelde "Çakışmaları aç"a
 * dokunur. Açıklamayı denetler, diyalog metnini döner.
 */
export async function expectConflict(page, explanation, { timeoutMs = 30_000 } = {}) {
  await until(async () => {
    if (await sel.conflict(page).isVisible().catch(() => false)) return true;
    if (await sel.conflictToast(page).isVisible().catch(() => false)) {
      await sel.conflictToast(page).click().catch(() => undefined);
      return false;
    }
    if (await sel.panelConflicts(page).isVisible().catch(() => false)) {
      await sel.panelConflicts(page).click().catch(() => undefined);
      return false;
    }
    return false;
  }, { timeoutMs, message: 'çakışma ekranı görünmedi' });
  // Diyalog açılırken (geçiş) metin bir an boş olabilir: açıklama görünene dek kısa süre beklenir.
  let text = '';
  await until(async () => {
    text = await sel.conflict(page).innerText().catch(() => '');
    return explanation.test(text);
  }, { timeoutMs: 5_000 }).catch(() => undefined);
  assert.match(text, explanation, `çakışma açıklaması beklenen değil:\n${text}`);
  return text;
}

/** Seçeneğe dokunur; "Vazgeç" / "Sunucudakini koru" ikinci dokunuşla onaylanır. */
export async function chooseConflict(page, action) {
  const btn = sel.conflictAction(page, action);
  await visible(btn, 5_000, `çakışma seçeneği ${action}`);
  await btn.first().click();
  if (action === TEXT.discard || action === TEXT.keepServer) {
    const confirm = sel.conflictAction(page, `${action}${TEXT.confirmSuffix}`);
    await visible(confirm, 5_000, `${action} onayı`);
    await confirm.first().click();
  }
}

/** Bağlantı panelini açıp eşitleme günlüğünün metnini döner (panel kapatılır). */
export async function syncLogText(page) {
  await sel.connButton(page).click();
  await visible(sel.connPanel(page), 5_000, 'Bağlantı paneli / eşitleme günlüğü');
  const text = await sel.connPanel(page).innerText();
  await sel.panelClose(page).click().catch(() => undefined);
  return text;
}
