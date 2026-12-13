/**
 * Duman testi (bugünkü kodda geçmeli): kodla eşleme, PIN girişi, hızlı
 * satışta çevrimiçi ürün ekleme; sunucuda adisyon ve kalem tam bir kez.
 */
import assert from 'node:assert/strict';

import { itemTotals, ticketsOfTerminal } from '../lib/db.mjs';
import { addItem, expectTotals, goQuickSale, noPendingLines, sel, until } from '../lib/pos.mjs';

export default {
  name: 'smoke',
  title: 'Eşle → PIN → hızlı satışta ürün ekle (çevrimiçi) → sunucuda tam bir kez',
  timeoutMs: 120_000,
  async run(t) {
    const { page, terminal } = await t.pairedDevice('A', 'waiter');
    t.log(`eşlendi: ${terminal.name}; ${t.seed.staff.waiter.name} girdi`);
    await goQuickSale(page);
    await addItem(page, 'Çay');
    await addItem(page, 'Simit');
    await until(() => sel.line(page, 'Simit').count(), { message: 'Simit kalemi görünmedi' });
    await until(() => noPendingLines(page), { message: 'kalemler gönderilmedi' });

    const tickets = await until(async () => {
      const rows = await ticketsOfTerminal(terminal.id);
      return rows.length ? rows : null;
    }, { message: 'sunucuda adisyon yok' });
    assert.equal(tickets.length, 1, 'tek adisyon açılmalı');
    assert.equal(tickets[0].status, 'OPEN');
    await expectTotals(() => itemTotals(tickets[0].id), { Simit: 1, Çay: 1 }, 'smoke');
    const title = await sel.ticketTitle(page).innerText();
    assert.match(title, new RegExp(`#${tickets[0].number}\\b`), `başlıkta sunucu numarası (#${tickets[0].number}) olmalı: "${title}"`);
    t.log(`sunucuda #${tickets[0].number}: Çay 1, Simit 1`);
  },
};
