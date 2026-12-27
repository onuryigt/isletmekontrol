/** E15 · jsdom ölçü vermez. Gerçek yerleşimde yatay taşma ve dokunma hedefleri. */
import assert from 'node:assert/strict';
import { addItem, goQuickSale, sel, shownQty, TEXT, until, visible, waitBackOnline, waitConn } from '../lib/pos.mjs';

async function checkBar(page, width) {
  const overflow = await page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('Sayfa sağa taşıyor');
    for (const el of document.querySelectorAll('header button, header a, nav[aria-label="Terminal"] button, nav[aria-label="El terminali"] button')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.height < 44 || r.width < 44)) {
        out.push([el.ariaLabel || el.textContent, r.toJSON()]);
      }
    }
    return out;
  });
  assert.deepEqual(overflow, [], width + ' px ekran sınırı ve 44 px dokunma hedefi');
  await sel.lockButton(page).click({ trial: true });
  await sel.connButton(page).click({ trial: true });
}

export default {
  name: 'h-settings-e15',
  title: 'Şube ve terminal · kilit, bekleyenler, kısayol ve kesinti',
  timeoutMs: 120_000,
  async run(t) {
    const { page, context } = await t.pairedDevice('E15', 'lead');
    await goQuickSale(page);
    let expectedQty = 0;
    for (const [width, height] of [[360, 740], [768, 1024], [1366, 900]]) {
      await page.setViewportSize({ width, height });
      await checkBar(page, width);
      await page.keyboard.press('F2');
      await until(() => page.evaluate(() => document.activeElement?.tagName === 'INPUT'), { message: 'F2 arama alanına gitmedi' });
      await page.getByLabel('Diğer işlemler').click();
      await page.getByText('Klavye kısayolları').click();
      await visible(page.getByRole('dialog', { name: 'Klavye kısayolları' }));
      await page.keyboard.press('Escape');
      await addItem(page, 'Çay');
      const ticket = page.getByRole('navigation', { name: 'El terminali' });
      if (await ticket.isVisible()) await ticket.getByRole('button', { name: /^Adisyon/ }).click();
      expectedQty++;
      await until(async () => (await shownQty(page, 'Çay')) === expectedQty, {
        message: width + ' px ürün kartının ortasına dokunmak adedi bir artırmalı',
      });
      await sel.qtyPlus(page, 'Çay').first().click({ trial: true });
      assert.equal(await sel.lines(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
        [...el.querySelectorAll('[data-line-controls]')].every(row => row.scrollWidth <= row.clientWidth + 1)), true,
        width + ' px adisyon satırı yatay taşmamalı');
      await page.getByRole('button', { name: 'Ödeme ekranı' }).click({ trial: true });
      if (await ticket.isVisible()) await ticket.getByRole('button', { name: 'Ürünler' }).click();
      await waitBackOnline(page);
      try {
        await context.setOffline(true);
        await waitConn(page, TEXT.offline);
        await visible(page.getByText(/Ağ bağlantısı yok|Sunucuya ulaşılamıyor/));
        await checkBar(page, width);
        assert.equal(await page.getByRole('button', { name: 'Paket servis (İnternet gerekli)' }).isDisabled(), true);
      } finally {
        await context.setOffline(false);
      }
      await waitBackOnline(page);
      t.log(width + ' px · ürün 1, yardım 2, bağlantı 1 dokunuş');
    }
  },
};
