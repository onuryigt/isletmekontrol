/**
 * Panelde yazılan hazır açılış tutarları kasada düğme olur; dokununca tutar
 * dolar, kasa "Kasayı aç" denmeden açılmaz.
 */
import assert from 'node:assert/strict';

import { sql } from '../lib/db.mjs';
import { enterPin, pair, until, visible } from '../lib/pos.mjs';
import { newTerminal, PASSWORD, seed } from '../lib/seed.mjs';

export default {
  name: 'q',
  title: 'Hazır açılış tutarı: panelde ekle → kasada tek dokunuşla seç → kasa o tutarla açılır',
  timeoutMs: 120_000,
  async run(t) {
    const { owner, staff } = await seed();
    const { page: panel } = await t.newDevice('Panel');
    await panel.goto('/giris');
    await panel.getByLabel(/E-posta/).fill(owner.email);
    await panel.getByLabel(/^Parola/).first().fill(PASSWORD);
    await panel.getByRole('button', { name: 'Giriş yap' }).click();
    await panel.waitForURL(/\/panel/);
    await panel.goto('/panel/satis-ekrani/ayarlar');
    const field = panel.getByRole('textbox', { name: 'Açılış kasası' });
    for (const amount of ['1000', '500']) {
      await field.fill(amount);
      await panel.getByRole('button', { name: 'Açılış kasası · Ekle' }).click();
    }
    // İlk açılıştaki tur kutusu kaydet düğmesini örter.
    await panel.getByRole('button', { name: 'Sonra', exact: true }).click();
    await visible(panel.getByRole('button', { name: /^Kaldır · 1\.?000/ }), 5_000, 'eklenen tutar');
    await panel.getByRole('button', { name: 'Ayarları kaydet' }).first().click();
    const stored = async () => (await sql('SELECT settings FROM pos_settings WHERE business_id = $1', [owner.businessId]))[0]?.settings.openingPresets;
    await until(async () => (await stored())?.length === 2, { message: 'tutarlar kaydedilmedi' });
    assert.deepEqual(await stored(), [50_000, 100_000]);
    t.log('panelde ₺500 ve ₺1.000 kaydedildi');

    const { page } = await t.newDevice('Kasa');
    await pair(page, (await newTerminal(owner, 'Kasa')).code);
    await enterPin(page, staff.lead.name, staff.lead.pin);
    await page.getByRole('button', { name: 'Diğer işlemler' }).click();
    await page.getByRole('menuitem', { name: 'Kasa ve vardiya' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.getByRole('button', { name: /^₺1\.000/ }).click();
    const opening = dialog.getByRole('textbox', { name: /Açılış tutarı/ });
    await until(async () => /^1\.?000/.test(await opening.inputValue()), { message: 'tutar alana yazılmadı' });
    await dialog.getByRole('button', { name: /^₺500/ }).click();
    const sessions = () => sql('SELECT opening FROM pos_drawer_sessions WHERE branch_id = $1', [owner.branchId]);
    assert.equal((await sessions()).length, 0, 'dokunmak kasayı açmaz');
    await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    const [session] = await until(async () => { const r = await sessions(); return r.length ? r : null; }, { message: 'kasa açılmadı' });
    assert.equal(Number(session.opening), 50_000);
    t.log('kasa ₺500 ile açıldı');
  },
};
