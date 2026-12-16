// Yerel deneme kasası çalışırken: POS_DEMO=local node scripts/pos-keyboard-acceptance.cjs
// Gerçek satış oluşturmaz. Mobil klavye davranışını fiziksel cihazda ayrıca doğrulayın.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { join } = require('node:path');

const agents = {
  pc: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  tablet: 'Mozilla/5.0 (Linux; Android 14; Tablet)',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Version/17.1 Safari/605.1.15',
  phone: 'Mozilla/5.0 (Linux; Android 14) Mobile',
};
async function exercise(browser, device) {
  const page = await browser.newPage({
    hasTouch: true, viewport: { width: 1024, height: 600 }, locale: 'tr-TR',
    userAgent: agents[device],
  });
  if (device === 'ipad') await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', {value:'MacIntel'});
    Object.defineProperty(navigator, 'maxTouchPoints', {value:5});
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
    if (device === 'ipad' || device === 'tablet') {
      const search = page.getByLabel('Ürün ara',{exact:true}).first();
      const keys = page.locator('[data-osk-panel]');
      assert.equal(await keys.count(), 0);
      await search.tap();
      await keys.waitFor();
      assert.equal(await search.getAttribute('inputmode'), 'none');
      for (const name of ['ç','a','y']) await keys.getByRole('button',{name,exact:true}).tap();
      assert.equal(await search.inputValue(), 'çay');
      await keys.getByRole('button',{name:'Tamam',exact:true}).tap();
      await keys.waitFor({state:'hidden'});
      await search.fill('');
    }
    const note = page.getByLabel('Teslim notu', { exact: true }).and(page.locator('input'));
    const manual = button('Teslim notu · Ekran klavyesi');
    await note.focus();
    await page.waitForTimeout(700);
    assert(!await keyboard.isVisible(), 'Yalnız odaklanmayla klavye açıldı');
    if (device === 'pc') await note.click();
    await note.fill('Az ');
    await page.waitForTimeout(750);
    assert(!await keyboard.isVisible(), 'Fare kullanımı klavyeyi açtı');
    await note.blur();
    await note.tap();
    await page.waitForTimeout(900);
    if (device === 'phone') {
      assert(!await keyboard.isVisible() && !await manual.count(), 'Telefonda kasa klavyesi etkin');
      assert.notEqual(await note.getAttribute('inputmode'), 'none');
      await note.fill('Az şekerli');
      assert.equal(await note.inputValue(), 'Az şekerli');
      assert.deepEqual(errors, []);
      console.log('Telefon cihaz klavyesi geçti');
      return;
    }
    if (device !== 'pc') assert.equal(await note.getAttribute('inputmode'), 'none');
    assert.equal(await page.locator('[data-osk-panel]').count(), 0);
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
        path: join(process.env.POS_SCREENSHOTS, (device + '-') + width + '.png'),
      });
    }
    await page.keyboard.press('Escape');
    await keyboard.waitFor({ state: 'hidden' });
    assert.equal(await note.inputValue(), 'Az şekerli');
    assert.deepEqual(errors, []);
    console.log(device + ' kasa klavyesi ve dokunma kontrolü geçti');
  } finally {
    await page.context().close();
  }
}

async function run() {
  if (process.env.POS_DEMO !== 'local' || process.env.NODE_ENV === 'production') throw Error('Yerel test ortamı gerekli');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    for (const device of Object.keys(agents)) await exercise(browser, device);
  } finally { await browser.close(); }
}

run().catch(error => { console.error(error.message.slice(0, 200)); process.exitCode = 1; });
