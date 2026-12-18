import assert from 'node:assert/strict';
import { sel } from '../lib/pos.mjs';

export default {
  name: 'i-touch-pin',
  title: 'Telefonu çevirince personel PIN tuşlarının tamamı kaydırmadan kullanılabilir',
  timeoutMs: 90_000,
  async run(t) {
    const { page } = await t.pairedDevice('A', null, {
      contextOptions: { hasTouch: true, viewport: { width: 568, height: 320 } },
    });
    await sel.staffButton(page, t.seed.staff.waiter.name).tap();
    const pad = sel.pinPad(page);
    await pad.waitFor();
    for (const [width, height] of [[568, 320], [844, 390], [390, 844], [768, 1024], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      const keys = await pad.getByRole('button').evaluateAll(buttons => buttons.map(button => {
        const { left, top, right, bottom, width, height } = button.getBoundingClientRect();
        return width >= 44 && height >= 44 && left >= 0 && top >= 0
          && right <= innerWidth && bottom <= innerHeight;
      }));
      assert.equal(keys.length, 12);
      assert.ok(keys.every(Boolean), `${width}×${height} PIN tuşu küçük veya ekran dışında`);
      await pad.getByRole('button', { name: '0', exact: true }).tap();
      await pad.getByRole('button', { name: 'Son haneyi sil' }).tap();
    }
  },
};
