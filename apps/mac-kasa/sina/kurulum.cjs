// Boş işletmede (127.0.0.1:34193) yeni müşterinin yolu: kayıt, e-posta kodu, kurulum asistanı,
// menü taslağı, masa, PIN, bu cihazı terminal yapma ve ilk satış. Playwright gerekir.
//   [GORUNTU=<klasör>] node kurulum.cjs
const { chromium } = require('playwright');
const { join } = require('node:path');

const ADRES = 'http://127.0.0.1:34193';
const PIN = '4826';

// Kalabalık menü: aynı ad ayrı kategorilerde, aynı kategoride iki fiyatlı bir ad ve fiyatı okunamayan bir satır.
const kategoriler = ['Pideler', 'Pizzalar', 'Crispy Locale - French Fries', 'Salatalar', 'Makarnalar', 'Kahvaltı', 'Tatlılar', 'Sıcak içecekler', 'Soğuk içecekler', 'Çocuk menüsü'];
const MENU = kategoriler.flatMap((category, k) => Array.from({ length: 16 }, (_, i) => ({
  category, name: i < 4 ? ['Cheddar & Parmesan', 'BBQ Beef', 'Mozzarella', 'Enginarlı'][i] : `${category} çeşidi ${i}`, description: 'Taze soğan, fesleğen', price: 10000 + k * 1000 + i * 100,
})));
MENU.unshift({ category: 'Pideler', name: 'Örnek kaşarlı pide', description: '', price: 18500 });
MENU.push({ category: 'Tatlılar', name: 'Tatlılar çeşidi 5', description: 'Büyük', price: 99900 }, { category: 'Tatlılar', name: 'Fiyatsız tatlı', description: '', price: null });

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 }, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
  page.setDefaultTimeout(10_000);
  let sira = 0;
  const cek = async (ad) => { if (process.env.GORUNTU) await page.screenshot({ path: join(process.env.GORUNTU, `kurulum-${++sira}-${ad}.png`) }); };
  const dugme = (n) => page.getByRole('button', { name: n, exact: typeof n === 'string' }).filter({ visible: true }).last();
  const pencere = () => page.getByRole('dialog').last();
  try {
    await page.goto(ADRES + '/kurulum-panel');
    await page.waitForURL('**/kayit');
    await page.getByLabel('Ad soyad').fill('Deneme Sahibi');
    await page.getByLabel('E-posta').first().fill('sahip@example.invalid');
    await page.getByLabel('Cep telefonu').fill('05321234567');
    await page.getByLabel('Parola', { exact: true }).first().fill('Deneme-12345');
    await page.getByLabel('İşletme adı').fill('Kıyı Kahve');
    for (const k of await page.getByRole('checkbox').all()) await k.check();
    // Kayıt formu, insandan hızlı doldurulursa robot sayar.
    await page.waitForTimeout(5000);
    await page.locator('button[type=submit]').click();

    // Kurulum sihirbazı kendiliğinden açılır; satış yeni hesapta açıktır, yapay zekâ burada sorulur.
    await dugme('Yapay zekâyı aç').click();
    await dugme('İşletmemi asistana anlat').click();
    await page.getByLabel('İşletmenizi kısaca anlatın').fill('Kıyı Kahve bir kafe. Masaya servis yapıyoruz.');
    await pencere().getByRole('checkbox').first().check();
    await dugme('Öneri al').click();
    await dugme('Formu doldur ve kontrol et').waitFor();
    await cek('asistan');
    await dugme('Kaydet ve devam et').click();
    // Ekip daveti e-posta kodu ister; kod uygulamanın gelen kutusunda.
    await page.getByLabel('Doğrulama kodu').waitFor();
    const kod = /kodunuz: (\d{6})/.exec(await (await fetch(ADRES + '/gelen-kutusu')).text())?.[1];
    if (!kod) throw Error('Doğrulama kodu gelen kutusunda yok.');
    await page.getByLabel('Doğrulama kodu').fill(kod);
    await dugme('Doğrula').click();
    await dugme('Davet et').waitFor();
    await dugme('Bu adımı atla').click();
    await page.getByRole('button', { name: 'Menü asistanı' }).or(page.getByRole('link', { name: 'Menü asistanı' })).first().click();
    await pencere().getByRole('checkbox').first().check();
    // Yalnız sağlayıcının yanıtı yerine geçilir; sonraki adımların hepsi gerçek sunucuyla yürür.
    await page.route('**/ai/extract', (r) => r.fulfill({ json: { items: MENU, warnings: [] } }));
    await dugme('Taslak oluştur').click();
    await pencere().getByRole('combobox', { name: /Tüm satırlara KDV/ }).click();
    await page.getByRole('option', { name: '%10', exact: true }).click();
    await cek('menu');
    // Bütün ürünler sayfa sayfa gezilir.
    const n = MENU.length;
    await pencere().getByText(`1-25 / ${n} ürün`).first().waitFor();
    for (let i = 25; i < n; i += 25) {
      await dugme('Sonraki').click();
      await pencere().getByText(`${i + 1}-${Math.min(n, i + 25)} / ${n} ürün`).first().waitFor();
    }
    await cek('menu-son-sayfa');
    // Kaydet, eksik satırlara sırayla götürür: yinelenen ad ve fiyatsız ürün.
    await dugme(`${n} ürünü kaydet`).click();
    const eksik = () => page.evaluate(() => { const e = document.activeElement; return e?.getAttribute('aria-invalid') === 'true' ? e.value : null; });
    const olsun = async (v) => { for (let i = 0; i < 50; i++) { if (await eksik() === v) return; await page.waitForTimeout(100); } throw Error(`Eksik alana gidilmedi: ${v}, odak: ${await eksik()}`); };
    await olsun('Tatlılar çeşidi 5');
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('Tatlılar çeşidi 5 büyük');
    await dugme(`${n} ürünü kaydet`).click();
    await olsun('');
    await page.keyboard.type('150');
    await cek('menu-duzeldi');
    await pencere().getByRole('checkbox').last().check();
    await dugme(`${n} ürünü kaydet`).click();
    await pencere().getByText('Fotoğrafları düzenle').first().waitFor();
    await cek('fotograf');
    await dugme('Kuruluma devam et').click();
    await pencere().getByText('Kasayı hazırla').first().waitFor();
    await cek('kasa-hazirla');

    await page.goto(ADRES + '/panel/satis-ekrani/salon');
    await dugme('Bölüm ekle').click();
    await page.getByLabel('Bölüm adı').fill('Salon');
    await dugme('Bölümü ekle').click();
    await dugme('Toplu masa ekle').click();
    await cek('masa');
    await pencere().getByRole('button').last().click();
    await page.getByText('Masalar (6)').waitFor();

    await page.goto(ADRES + '/panel/satis-ekrani/terminaller');
    await page.getByRole('button', { name: /için PIN belirle/ }).click();
    await page.getByLabel('Yeni PIN').fill(PIN);
    await page.getByLabel("PIN'i tekrar yazın").fill(PIN);
    await dugme("PIN'i kaydet").click();
    await pencere().waitFor({ state: 'detached' });
    await dugme('Bu cihazı terminal yap').click();
    await page.getByLabel('Terminal adı').fill('Kasa');
    await dugme('Terminal yap ve satış ekranını aç').click();
    await page.waitForURL('**/satis');

    // İlk satış, kişinin kendi PIN'iyle.
    const yazi = (t) => page.getByText(t, { exact: true }).filter({ visible: true }).first();
    await page.getByText('PIN ile giriş').waitFor();
    for (const r of PIN) await dugme(r).click();
    await dugme(/^Masa 1/).click();
    await dugme('Masayı aç').click();
    await yazi('Örnek kaşarlı pide').click();
    await yazi('₺185,00').waitFor();
    await yazi('Gönder').click();
    await page.waitForTimeout(2000);
    await cek('gonderildi');
    // Gönderince masa ekranına dönülürse masa yeniden açılır.
    const nakit = page.getByText('Nakit', { exact: true }).filter({ visible: true }).first();
    if (!await nakit.isVisible()) await yazi('Masa 1').click();
    await nakit.click();
    // Gün başında kasa açılmadan ödeme alınmaz.
    await page.getByLabel(/Açılış tutarı/).first().fill('500');
    await dugme('Kasayı aç').click();
    await page.waitForTimeout(1500);
    await cek('kasa-acildi');
    if (await dugme('Kapat').isVisible().catch(() => false)) await dugme('Kapat').click();
    if (!await dugme(/Ödemeyi al/).isVisible().catch(() => false)) await nakit.click();
    await dugme(/Ödemeyi al/).click();
    await yazi('Ödeme alındı').waitFor();
    await cek('odendi');
    if (process.env.ANAHTAR) require('node:fs').writeFileSync(process.env.ANAHTAR, await page.evaluate(() => localStorage.getItem('ik.pos.terminal')), { mode: 0o600 });
    console.log('KURULUM_TAMAM');
  } catch (e) {
    await cek('hata').catch(() => {});
    console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 1500));
    console.error(String(e.message ?? e).slice(0, 800));
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
