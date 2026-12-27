/**
 * (c) Çevrimdışı PIN: bu cihazda daha önce çevrimiçi girmiş personel kesikken
 * (yenilemeden sonra bile) PIN'iyle girer; yanlış PIN hata verir; bu cihazda
 * hiç girmemiş personel kesikken giremez (açık mesaj). Bağlantı gelince o
 * personel çevrimiçi girebilir.
 */
import assert from 'node:assert/strict';

import { backToStaff, enterPin, lockScreen, sel, sleep, TEXT, visible, waitConn, waitOfflineReady } from '../lib/pos.mjs';

export default {
  name: 'c',
  title: 'Çevrimdışı PIN: önceden girmiş personel girer, yanlış PIN reddedilir, hiç girmemiş giremez',
  timeoutMs: 150_000,
  async run(t) {
    const { page, context } = await t.pairedDevice('C', 'waiter');
    const ali = t.seed.staff.waiter;
    const veli = t.seed.staff.never;
    t.log(`${ali.name} çevrimiçi girdi (cihazda çevrimdışı PIN kaydı oluşmalı)`);
    await waitOfflineReady(page);
    await lockScreen(page);

    await context.setOffline(true);
    await page.reload();
    await visible(page.getByText(TEXT.whoSells), 20_000, 'kesik yenilemede PIN ekranı (personel listesi)');
    assert.equal(await sel.errorScreen(page).count(), 0, 'hata ekranı görünmemeli');
    await visible(page.getByRole('list', { name: 'Personel' }).and(page.locator('[aria-busy="false"]')), 10_000, 'çevrimdışı personel kayıtları');
    const icon = page.locator('img[src="/icons/icon.svg"]');
    await icon.evaluate(img => img.decode(), undefined, { timeout: 5000 });
    assert.ok(await icon.evaluate(img => img.naturalWidth > 0), 'kesikken PIN simgesi yüklenmeli');
    t.log('kesikken PIN ekranı açıldı');
    assert.match((await sel.staffButton(page, ali.name).getAttribute('aria-label')) ?? '', new RegExp(TEXT.staffOfflineOk), `${ali.name} kartı "çevrimdışı girebilir" demeli`);
    assert.match((await sel.staffButton(page, veli.name).getAttribute('aria-label')) ?? '', new RegExp(TEXT.staffOfflineNo), `${veli.name} kartı "çevrimdışı giremez" demeli`);

    // Yanlış PIN
    await enterPin(page, ali.name, '0000', { expectOk: false });
    await visible(sel.alert(page), 15_000, 'yanlış PIN hatası');
    const wrong = await sel.alert(page).first().innerText();
    assert.match(wrong, TEXT.pinWrong, `yanlış PIN mesajı: "${wrong}"`);
    assert.equal(await sel.lockButton(page).count(), 0, 'yanlış PIN ile girilmemeli');
    t.log(`yanlış PIN: "${wrong}"`);

    // Doğru PIN (çevrimdışı)
    await sleep(300);
    await page.keyboard.type(ali.pin, { delay: 30 });
    await page.keyboard.press('Enter');
    await visible(sel.lockButton(page), 20_000, 'çevrimdışı doğru PIN ile satış ekranı');
    await waitConn(page, TEXT.offline, 6_000);
    t.log(`${ali.name} çevrimdışı girdi`);

    // Hiç girmemiş personel
    await lockScreen(page);
    await backToStaff(page);
    await enterPin(page, veli.name, veli.pin, { expectOk: false });
    await visible(sel.alert(page), 15_000, 'hiç girmemiş personel için mesaj');
    const never = await sel.alert(page).first().innerText();
    assert.match(never, TEXT.pinNeverHere, `hiç girmemiş personel mesajı açık olmalı: "${never}"`);
    assert.equal(await sel.lockButton(page).count(), 0, `${veli.name} kesikken girememeli`);
    t.log(`${veli.name}: "${never}"`);

    // Bağlantı gelince aynı kişi çevrimiçi girer.
    await context.setOffline(false);
    await sleep(500);
    await backToStaff(page);
    await enterPin(page, veli.name, veli.pin);
    t.log(`${veli.name} çevrimiçi girdi`);
  },
};
