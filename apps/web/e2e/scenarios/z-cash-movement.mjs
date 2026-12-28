/**
 * Kasa açılışının ve para çıkışının yanıtı kaybolur, sayfa yenilenir: kayıt bulunur,
 * ikinci kez yazılmaz. Sunucuya hiç ulaşmayan para girişi aynı numarayla bir kez yazılır.
 * Gün sonunda beklenen nakit tutar.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { enterPin, pair, until, visible } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';

const TL = 100;

export default {
  name: 'z',
  title: 'Kasa hareketinin yanıtı kaybolur, sayfa yenilenir: tek kayıt kalır, gün sonu tutar',
  timeoutMs: 180_000,
  async run(t) {
    const { owner, staff, terminals: [terminal] } = await seed();
    const { page } = await t.newDevice('Kasa');
    // Sonucu bilinmeyen işlem varken tarayıcı sayfadan ayrılmayı sorar.
    page.on('dialog', (d) => d.accept());
    await pair(page, terminal.code);
    await enterPin(page, staff.lead.name, staff.lead.pin);
    await page.getByRole('button', { name: 'Diğer işlemler' }).click();
    await page.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click();
    const dialog = page.getByRole('dialog').last();
    const lookup = dialog.getByRole('button', { name: 'Sonucu öğren' });

    const moves = async (kind) => (await sql('SELECT amount FROM pos_cash_movements WHERE branch_id = $1 AND kind = $2', [owner.branchId, kind])).map((r) => Number(r.amount));
    /** İlk isteğin yanıtını düşürür; `arrives` ise sunucu kaydı yazmıştır. */
    const lose = async (url, arrives) => {
      const sent = [];
      await page.route(url, async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        sent.push(route.request().postDataJSON().clientRequestId);
        if (sent.length > 1) return route.continue();
        if (arrives) assert.ok((await route.fetch()).ok(), 'ilk istek sunucuda yazılmalı');
        return route.abort('connectionreset');
      });
      return sent;
    };
    const record = async (kind, amount, reason) => {
      await dialog.getByRole('button', { name: kind, exact: true }).click();
      await dialog.getByRole('textbox', { name: /^Tutar/ }).fill(amount);
      await dialog.getByRole('textbox', { name: 'Neden' }).fill(reason);
      await dialog.getByRole('button', { name: /^(Kaydet|Hareketi tekrar gönder)$/ }).click();
    };

    const OPEN = '**/api/pos/drawers/*/open';
    await lose(OPEN, true);
    await dialog.getByRole('textbox', { name: /Açılış tutarı/ }).fill('500');
    await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(lookup, 20_000, 'açılışın sonucu bilinmiyor uyarısı');
    await page.reload();
    await visible(dialog.getByText('Açılış ₺500,00'), 20_000, 'açık kasa');
    assert.deepEqual(await moves('OPEN'), [500 * TL]);
    await page.unroute(OPEN);
    t.log('açılışın yanıtı kayboldu: kasa tek kez açıldı');

    const MOVE = '**/api/pos/drawers/*/movements';
    await lose(MOVE, true);
    await record('Para çıkışı', '30', 'Avans');
    await visible(lookup, 20_000, 'çıkışın sonucu bilinmiyor uyarısı');
    await page.reload();
    await visible(lookup, 20_000, 'yenileme sonrası uyarı');
    await visible(dialog.getByText('Para çıkışı · ₺30,00'), 5_000);
    await lookup.click();
    await visible(dialog.getByText(/Kayıt bulundu · Para çıkışı/), 10_000);
    assert.deepEqual(await moves('OUT'), [30 * TL]);
    await page.unroute(MOVE);
    t.log('çıkışın yanıtı kayboldu: yenileme sonrası kayıt bulundu, tek');

    const sent = await lose(MOVE, false);
    await record('Para girişi', '100', 'Bozuk para');
    await visible(lookup, 20_000, 'girişin sonucu bilinmiyor uyarısı');
    await page.reload();
    await visible(lookup, 20_000, 'yenileme sonrası uyarı');
    await lookup.click();
    await visible(dialog.getByText(/Kaydedilmemiş görünüyor/), 10_000);
    assert.deepEqual(await moves('IN'), []);
    await record('Para girişi', '100', 'Bozuk para');
    await visible(page.getByText('Kasa hareketi kaydedildi.'), 10_000);
    assert.deepEqual(await moves('IN'), [100 * TL]);
    assert.equal(sent.length, 2);
    assert.ok(sent[0] && sent[0] === sent[1], 'ikinci istek aynı kimliği taşımalı');
    t.log('hiç ulaşmayan giriş aynı kimlikle bir kez yazıldı');

    // Sayım: 500 − 30 + 100 = 570
    await until(() => dialog.getByRole('button', { name: 'Yenile' }).isEnabled(), { message: 'kasa ekranı meşgul kaldı' });
    await dialog.getByRole('tab', { name: 'Gün sonu' }).click();
    for (const [note, count] of [['₺200,00', 2], ['₺100,00', 1], ['₺50,00', 1], ['₺20,00', 1]]) await dialog.getByLabel(`${note} × adet`).fill(String(count));
    await dialog.getByLabel('Kasada bırakılan (₺)').fill('500');
    await visible(dialog.getByText('Sayılan nakit ₺570,00'), 5_000);
    await dialog.getByRole('button', { name: 'Sayımı kaydet ve Z al' }).click();
    await page.getByRole('button', { name: 'Günü kapat' }).click();
    await visible(page.getByText('Nakit · Sayılan ₺570,00 · Beklenen ₺570,00 · Fark ₺0,00'), 20_000, 'kapanış özeti');
    t.log('gün kapandı: kasa ₺570, fark ₺0');
  },
};
