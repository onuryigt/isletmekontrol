// Açık deneme işletmesinde (127.0.0.1:34190) panelden üç yazıcı ekler, satış yapar.
// Fişlerin çıktığını çağıran denetler. Playwright gerekir.
//   HESAP=<deneme.json> [GORUNTU=<klasör>] node satis.cjs
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ADRES = 'http://127.0.0.1:34190';
const MASA = process.env.MASA ?? 'Bahçe 2';
const YAZICILAR = [['Kasa', 9100, null], ['Mutfak', 9101, 'Sıcak'], ['Bar', 9102, 'Bar']];

(async () => {
  const hesap = JSON.parse(readFileSync(process.env.HESAP, 'utf8'));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
  page.setDefaultTimeout(8_000);
  const cek = async (ad) => { if (process.env.GORUNTU) await page.screenshot({ path: join(process.env.GORUNTU, ad + '.png') }); };
  try {
    // Panel: yazıcılar, kullanıcının yapacağı gibi formdan eklenir.
    await page.goto(ADRES + '/deneme-panel');
    await page.waitForURL('**/panel/**');
    await page.goto(ADRES + '/panel/satis-ekrani/yazicilar');
    const sec = async (etiket, secenek) => {
      await page.getByRole('combobox', { name: new RegExp('^' + etiket) }).first().click();
      await page.getByRole('option', { name: secenek, exact: true }).click();
    };
    await page.getByRole('heading', { name: 'Cihazlar' }).waitFor();
    await page.waitForTimeout(1000);
    for (const [ad, kapi, istasyon] of YAZICILAR) {
      if (await page.locator('strong', { hasText: new RegExp(`^${ad}$`) }).count()) continue;
      await page.getByLabel('Cihaz adı').fill(ad);
      await sec('Bağlantı', 'Ethernet');
      await page.getByLabel('IP veya cihaz adı').fill('127.0.0.1');
      await page.getByLabel('Port', { exact: true }).fill(String(kapi));
      if (istasyon) await sec('Mutfak istasyonu', istasyon);
      else await page.getByRole('checkbox', { name: 'Varsayılan' }).check();
      await cek('panel-' + ad);
      await page.getByRole('button', { name: 'Oluştur', exact: true }).click();
      await page.getByRole('button', { name: 'Arşivle (0)' }).nth(YAZICILAR.findIndex((y) => y[0] === ad)).waitFor();
    }
    // Köprü yeni yazıcıları en geç 15 saniyede görür.
    if (!process.env.HIZLI) await page.waitForTimeout(18_000);
    await page.reload();
    await page.getByRole('button', { name: 'Deneme çıktısı' }).first().waitFor();
    if (await page.getByText('Köprü bağlı değil').count()) throw Error('Köprü yazıcıları görmedi.');
    await page.getByRole('button', { name: 'Deneme çıktısı' }).first().click();
    await cek('panel-yazicilar');

    // Kasa: iki ürünle satış.
    await page.goto(ADRES + '/deneme');
    const yazi = (t) => page.getByText(t, { exact: true }).filter({ visible: true }).first();
    const dugme = (n) => page.getByRole('button', { name: n, exact: typeof n === 'string' }).first();
    await yazi(hesap.fullName).click();
    for (const r of hesap.pin) await dugme(r).click();
    await yazi(MASA).click();
    await dugme('Masayı aç').click();
    await yazi('Latte').click();
    await yazi('Izgara köfte').click();
    await yazi('₺415,00').waitFor();
    await cek('kasa-sepet');
    await page.getByText('Gönder', { exact: true }).filter({ visible: true }).first().click();
    await page.waitForTimeout(3000);
    await cek('kasa-gonderildi');
    // Gönderince masa ekranına dönülürse masa yeniden açılır.
    const nakit = page.getByText('Nakit', { exact: true }).filter({ visible: true }).first();
    if (!await nakit.isVisible()) await yazi(MASA).click();
    // Hesap fişi, ödemeden önce sepet araçlarından basılır (kapanışta fiş basma ayarı varsayılan olarak kapalı).
    await dugme('Sepet araçları').click();
    await dugme('Hesap yazdır').click();
    await page.waitForTimeout(3000);
    await cek('kasa-hesap');
    if (!await nakit.isVisible()) await page.keyboard.press('Escape');
    await nakit.click();
    await page.waitForTimeout(500);
    await cek('kasa-nakit');
    await dugme(/Ödemeyi al/).click();
    await yazi('Ödeme alındı').waitFor();
    await cek('kasa-odendi');
    await page.waitForTimeout(3000);
    console.log('SATIS_TAMAM');
  } catch (e) {
    await cek('hata');
    throw e;
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
