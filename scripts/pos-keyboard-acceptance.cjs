// Yerel deneme kasası çalışırken: POS_DEMO=local node scripts/pos-keyboard-acceptance.cjs
// Gerçek satış oluşturmaz. Mobil klavye davranışını fiziksel cihazda ayrıca doğrulayın.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { join } = require('node:path');

async function exercise(browser, mobile) {
  const page = await browser.newPage({
    hasTouch: true, viewport: { width: 1024, height: 600 }, locale: 'tr-TR',
    userAgent: mobile ? 'Mozilla/5.0 (Linux; Android 14; Tablet)' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  });
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const keyboard = page.getByRole('group', { name: 'Not klavyesi' });
  const press = name => keyboard.getByRole('button', { name, exact: true }).tap();
  const account = require('../.kasa/deneme.json');
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  try {
    await page.goto('http://127.0.0.1:34190/');
    await page.getByText(account.fullName, { exact: true }).first().click();
    for (const digit of account.pin) await button(digit).click();
    await page.getByRole('link', { name: 'Paket servis' }).first().click();
    await button(/telefon siparişi/i).click();
    const note = page.getByLabel('Teslim notu', { exact: true });
    const manual = button('Teslim notu · Ekran klavyesi');
    await note.click();
    await note.fill('Az ');
    await page.waitForTimeout(750);
    assert(!await keyboard.isVisible(), 'Fare kullanımı klavyeyi açtı');
    await note.blur();
    await note.tap();
    await page.waitForTimeout(900);
    if (mobile) {
      assert(!await keyboard.isVisible(), 'Cihaz klavyesine öncelik verilmedi');
      await manual.tap();
    }
    await keyboard.waitFor();
    const editor = page.getByLabel('Not metni', { exact: true });
    await editor.evaluate(el => el.setSelectionRange(el.value.length, el.value.length));
    for (const letter of 'şekerli') await press(letter);
    await button('Tamam').tap();
    assert.equal(await note.inputValue(), 'Az şekerli');
    await manual.tap();
    await editor.evaluate(el => el.setSelectionRange(0, 2));
    for (const key of ['Büyük harf', 'Ç', 'o', 'k']) await press(key);
    assert.equal(await editor.inputValue(), 'Çok şekerli');
    for (const [width, height] of [[1024, 600], [390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(275);
      const rect = await keyboard.boundingBox();
      assert(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1);
      if (process.env.POS_SCREENSHOTS) await page.screenshot({
        path: join(process.env.POS_SCREENSHOTS, (mobile ? 'tablet-' : 'pc-') + width + '.png'),
      });
    }
    await page.keyboard.press('Escape');
    await keyboard.waitFor({ state: 'hidden' });
    assert.equal(await note.inputValue(), 'Az şekerli');
    assert.deepEqual(errors, []);
    console.log(mobile ? 'Mobil önceliği ve elle açma geçti' : 'Dokunmatik PC ve fare ayrımı geçti');
  } finally {
    await page.context().close();
  }
}

async function run() {
  if (process.env.POS_DEMO !== 'local' || process.env.NODE_ENV === 'production') throw Error('Yerel test ortamı gerekli');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    await exercise(browser, false);
    await exercise(browser, true);
  } finally { await browser.close(); }
}

run().catch(error => { console.error(error.message.slice(0, 200)); process.exitCode = 1; });
