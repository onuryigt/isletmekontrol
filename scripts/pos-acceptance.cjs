// İzole yerel deneme sunucusu ve Playwright gerektirir. Her tur için ayrı restoran oluşturur.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  if (process.env.POS_DEMO !== 'local' || process.env.NODE_ENV === 'production') throw Error('POS_DEMO=local gerekli');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const origin = process.env.POS_MAC_DEMO === '1' ? 'http://127.0.0.1:34190' : 'http://127.0.0.1:3000';
    const account = JSON.parse(execFileSync(process.execPath, [join(__dirname, 'pos-demo.mjs')], { encoding: 'utf8' }));
    const page = await browser.newPage({ viewport: { width: 1366, height: 860 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
    page.setDefaultTimeout(15000);
    const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
    const label = text => page.getByText(text, { exact: true }).filter({ visible: true }).first();
    const click = name => button(name).click();
    async function snapshot(name) {
      if (process.env.POS_SCREENSHOTS) {
        await page.waitForTimeout(500);
        await page.screenshot({ path: join(process.env.POS_SCREENSHOTS, name + '.png') });
      }
    }
    await page.addInitScript(({ origin, token }) => {
      if (location.origin === origin) localStorage.setItem('ik.pos.terminal', token);
    }, {origin, token: account.deviceToken});
    // Exercise the compact banner without enabling any real marketplace.
    const watchLayout = process.env.POS_MAC_DEMO === '1' && !process.env.POS_SCREENSHOTS;
    if (watchLayout) {
      await page.route('**/pos/terminal/settings', async route => {
        const response = await route.fetch();
        const json = await response.json();
        json.settings.marketplaceWatch = true;
        await route.fulfill({ response, json });
      });
    }
    await page.goto(origin + '/satis');
    try {
      await label(account.fullName).waitFor();
      await snapshot('personel');
      await label(account.fullName).click();
      await snapshot('pin');
      for (const digit of account.pin) await click(digit);
      await label('Salon').click();
      await label('Salon 6').waitFor();
      await snapshot('salon');
      await click('Görünüm ve filtreler');
      await click(/^Dolu · 0$/);
      await label('Salon 6').waitFor({ state: 'hidden' });
      await click(/^Dolu · 0$/);
      await click('Görünüm ve filtreler');
      await label('Salon 2').click();
      await click('Masayı aç');
      await label('Latte').waitFor();
      await page.context().setOffline(true);
      await label('Latte').click();
      await label('San Sebastian').click();
      await label('₺275,00').waitFor();
      await page.getByLabel(/^Bağlantı: Çevrimdışı, kuyrukta [1-9]/).first().waitFor();
      await snapshot('kesinti');
      await page.context().setOffline(false);
      await page.getByLabel(/^Bağlantı: (Çevrimiçi|Bağlantı zayıf)[.]/).first().waitFor({ timeout: 30000 });
      await label('₺275,00').waitFor();
      console.log('İki ürün bağlantı kesikken kaydedildi ve kuyruk boşaldı');
      if (watchLayout) {
        // Simulate unresolved orders from a channel that is now disabled.
        await page.route('**/pos/terminal/delivery/inbox', route => route.fulfill({
          json: { calls: [], requests: [], tables: [], orderBellIds: [],
            marketplace: { channels: [], pending: 3, cancelled: 1 } },
        }));
        await label('Paket · 3 bekliyor · 1 iptal').waitFor();
      }
      await snapshot('sepet');
      if (process.env.POS_SCREENSHOTS) await page.waitForTimeout(7500);
      for (const width of [390, 1024, 1366]) {
        const height = width === 1024 ? 768 : 860;
        await page.setViewportSize({ width, height });
        await snapshot('kasa-' + width);
        if (watchLayout) {
          const banner = page.locator('.marketplace-watch');
          const fits = await banner.evaluate(el => {
            const box = el.nextElementSibling.getBoundingClientRect();
            return el.scrollWidth <= el.clientWidth && box.top >= el.getBoundingClientRect().bottom &&
              box.bottom <= innerHeight + 1;
          });
          assert(fits, 'Paket bildirimi satış alanını taşırdı (' + width + ')');
        }
        if (width >= 1024) {
          const bounds = await button('Nakit ile öde').boundingBox();
          assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height);
        }
      }
      await click('Nakit ile öde');
      await label('₺300').click();
      await label('₺25,00').waitFor();
      if (watchLayout) {
        await label('Paket · 3 bekliyor · 1 iptal').waitFor();
        console.log('Örnek paket bildirimi ile 390, 1024 ve 1366 px kasa düzeni ve para üstü doğrulandı');
      }
      await click(/Ödemeyi al/);
      await label('Ödeme alındı').waitFor();
      await label('₺25,00').waitFor();
      await click(/Yeni satış/);
      console.log('Nakit satış 275 TL, para üstü 25 TL');
      await label('Bahçe').click();
      await label('Bahçe 1').click();
      await click('Masayı aç');
      await label('Çay').click();
      await label('Çay').click();
      await label('₺70,00').waitFor();
      await click(/Ödeme (al|ekranı)/);
      await snapshot('odeme');
      await label('1/2').click();
      await click('Nakit ile öde');
      await click(/Ödemeyi al/);
      await label('₺35,00').waitFor();
      await click('Kredi kartı ile öde');
      await click(/Terminale gönder/);
      await label('Ödeme alındı').waitFor();
      await page.getByText(/₺70,00 · 2 ödeme/).first().waitFor();
      await snapshot('karma');
      await click('İade');
      await label('Kalem seç').click();
      await label('Ürün hatalı').click();
      await click('Çay iade adedi artır');
      await click(/İade et · ₺35/);
      await label('Bahçe 1').waitFor();
      console.log('Karma ödeme 70 TL, tek kalem iade 35 TL');
      await click('Diğer işlemler');
      await label('Gün sonu ve raporlar').click();
      await label('X raporu').click();
      await label('₺310,00').waitFor();
      await label('₺345,00').waitFor();
      await label('₺35,00').waitFor();
      await snapshot('x');
      console.log('X raporu 345 TL tahsilat, 35 TL iade, 310 TL net');
      await label('Gün sonu').click();
      await label('Küpür adediyle say').click();
      await page.getByLabel('Nakit (₺)', { exact: true }).fill('310');
      await click('Sayımı kaydet ve Z al');
      await page.getByRole('dialog', { name: 'İş günü kapatılsın mı?' }).waitFor();
      await click('Günü kapat');
      await button('PIN ekranına dön').waitFor();
      await snapshot('z');
      const text = await page.getByRole('dialog').last().innerText();
      console.log(text.slice(0, 580));
      assert(text.includes('Z alındı · Tutarlar eşleşti'));
      assert(text.includes('Toplam fark ₺0,00'));
      assert(text.includes('Net fiş toplamı ₺310,00'));
      if (process.env.FIELD_DISPOSABLE === '1' && process.env.POS_MAC_DEMO === '1') {
        // Test the bundled startup account separately from the Z report.
        const demo = require('../.kasa/deneme.json');
        assert.match(demo.email, /^pos-demo-[a-f0-9]+@example[.]invalid$/);
        const pos = await browser.newPage({ viewport: { width: 1366, height: 860 } });
        pos.setDefaultTimeout(10000);
        await pos.addInitScript(token => localStorage.setItem('ik.pos.terminal', token), demo.deviceToken);
        await pos.goto(origin + '/satis');
        await pos.getByText(demo.fullName, { exact: true }).first().click();
        const press = name => pos.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
        for (const digit of demo.pin) await press(digit);
        await pos.getByRole('link', { name: 'Paket servis' }).first().click();
        let demoTotal;
        for (const platform of ['YEMEKSEPETI', 'GETIR', 'MIGROS', 'TRENDYOL']) {
          await press('Platform siparişi dene');
          await pos.getByLabel(/^Kaynak/).selectOption(platform);
          await press('Gel-al');
          await pos.locator('.dispatch-products button').first().click();
          if (platform === 'GETIR') await pos.locator('.dispatch-payment select').first().selectOption('ONLINE');
          await pos.locator('input[name=external]').fill('DEMO-' + platform);
          const result = pos.waitForResponse(r => r.url().endsWith('/delivery/pull') && r.request().method() === 'POST');
          await press(/^Deneme siparişini al/);
          const response = await result;
          assert(response.ok(), platform + ' HTTP ' + response.status());
          const created = await response.json();
          assert.equal(created.duplicate, false);
          if (platform === 'GETIR') demoTotal = created.total;
          console.log(platform, 'yerel deneme siparişi alındı');
        }
        assert(Number.isSafeInteger(demoTotal));
        const login = await pos.request.post(origin + '/api/auth/login', {
          data: { email: demo.email, password: demo.password },
        });
        assert(login.ok(), 'Örnek işletme oturumu açılamadı');
        const token = (await login.json()).accessToken;
        assert(token);
        await pos.evaluate(([token, id]) => {
          localStorage.setItem('ik.token', token);
          localStorage.setItem('ik.account', id);
        }, [token, demo.accountId]);
        await pos.goto(origin + '/panel/satis-ekrani/paket/mutabakat?sube=' + demo.branchId);
        await pos.getByRole('combobox', { name: /Yemek platformu/ }).selectOption('GETIR').catch(async err => {
          console.error('Karşılaştırma', new URL(pos.url()).pathname, await pos.locator('h1,h2,[role=alert]').allTextContents());
          throw err;
        });
        const tl = (demoTotal / 100).toFixed(2).replace('.', ',');
        await pos.getByLabel('Platform raporu (CSV)').fill('Sipariş No;Tutar;Durum\nDEMO-GETIR;' + tl + ';Aktif\nDEMO-MISSING;10,15;Aktif');
        await press('Siparişleri karşılaştır');
        await pos.getByText('1 eşleşti', { exact: true }).waitFor();
        await pos.getByText('1 inceleme gerekli', { exact: true }).waitFor();
        for (const width of [390, 1024, 1366]) {
          await pos.setViewportSize({ width, height: 820 });
          await pos.waitForTimeout(300);
          assert(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Mutabakat sayfası taşıyor ' + width);
        }
        console.log('Sipariş karşılaştırma panelinde bir eşleşme ve bir eksik sipariş doğrulandı');
        await press('Hakediş kontrolü');
        await pos.getByLabel('Hakediş raporu (CSV)').fill('Sipariş No;Brüt;İade;Komisyon;Kesinti;Hakediş\nDEMO-GETIR;' + tl + ';1,00;0;0;' + tl);
        const compared = pos.waitForResponse(r => r.url().endsWith('/settlement/GETIR'));
        await press('Hakedişi karşılaştır');
        const settlement = await compared;
        assert(settlement.ok());
        const [entry] = (await settlement.json()).rows;
        assert.equal(entry.localGross, demoTotal);
        assert.equal(entry.calculatedNet, demoTotal - 100);
        assert(entry.issues.includes('REFUND') && entry.issues.includes('NET') && !entry.issues.includes('NOT_ONLINE'));
        await pos.getByText('1 kısmi iade', { exact: true }).waitFor();
        for (const width of [390, 1024, 1366]) {
          await pos.setViewportSize({ width, height: 820 });
          await pos.waitForTimeout(200);
          assert(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Hakediş raporu taşması ' + width);
        }
        console.log('Hakediş ekranı üç genişlikte açıldı, kısmi iade ve net farkı ayrı doğrulandı');
        // The desktop demo never contacts a bridge. Exercise the history UI
        // against a local fixture only after the real CSV round trip above.
        const root = origin + '/api/pos/delivery/' + demo.branchId;
        await pos.route(root, async route => {
          const response = await route.fetch();
          const json = await response.json();
          const channel = json.platforms.find(p => p.platform === 'GETIR');
          await route.fulfill({ response, json: { ...json, bridgeMode: true,
            platforms: [{ ...channel, driver: 'bridge', enabled: true }] } });
        });
        const day = '2025-02-01';
        let broken = false;
        await pos.route(root + '/history/GETIR', async route => {
          const { remoteBranch } = route.request().postDataJSON();
          await route.fulfill({ json: { day, remoteBranch, platform: 'GETIR', timezone: 'Europe/Istanbul',
            count: broken ? 2 : 1, localOnly: ['KASA-ORNEK-01'], rows: [
              { externalId: 'RAPOR-ORNEK-02', total: 12500, cancelled: false, localTotal: null, issues: ['MISSING'] }
            ] } });
        });
        await pos.reload();
        await press('Günlük rapor');
        await pos.locator('input[type=date]').fill(day);
        await press('Günü karşılaştır');
        await pos.getByText('KASA-ORNEK-01', { exact: true }).waitFor();
        for (const width of [390, 1024, 1366]) {
          await pos.setViewportSize({ width, height: 820 });
          await pos.waitForTimeout(200);
          assert(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Günlük rapor taşması ' + width);
        }
        broken = true;
        await press('Günü karşılaştır');
        await pos.getByText(/Günlük rapor doğrulanamadı/).waitFor();
        assert.equal(await pos.getByText('KASA-ORNEK-01', { exact: true }).count(), 0);
        console.log('Örnek günlük rapor üç genişlikte açıldı, eksik yanıtta eski sonuç temizlendi');
        await pos.route(root + '/refunds/GETIR', async route => {
          const { remoteBranch, externalId } = route.request().postDataJSON();
          await route.fulfill({ json: { remoteBranch, externalId, platform: 'GETIR',
            localTotal: 12500, localRefund: 0, succeeded: 3000, pending: 1000, difference: 3000,
            bankVerified: false, fiscalVerified: false, refunds: [
              { reference: 'IADE-KISMI-01', amount: 3000, state: 'SUCCEEDED' },
              { reference: 'IADE-BEKLEYEN-02', amount: 1000, state: 'PENDING' },
              { reference: 'IADE-RED-03', amount: 1000, state: 'FAILED' },
            ] } });
        });
        await press('İade kontrolü');
        await pos.getByLabel('Sipariş numarası', { exact: true }).fill('IADE-ORNEK');
        await press('İadeleri sorgula');
        await pos.getByText('İade karşılaştırması', { exact: true }).waitFor();
        for (const width of [390, 1024, 1366]) {
          await pos.setViewportSize({ width, height: 820 });
          await pos.waitForTimeout(200);
          assert(await pos.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'İade raporu taşması ' + width);
        }
        console.log('Örnek iade yanıtı telefon, tablet ve masaüstü genişliklerinde açıldı');
        await pos.close();
      }
    } catch (error) {
      await snapshot('hata');
      console.error((await page.locator('body').innerText()).slice(-520));
      throw error;
    }
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error.message.slice(0, 380)); process.exitCode = 1; });
