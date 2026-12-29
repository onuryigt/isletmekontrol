/**
 * Davetten gün sonuna bir gün, YALNIZ ekrandan: API ya da veritabanı kullanılmaz.
 * Ürün adı ve fiyatı bilinmez, ekrandan okunur; açık kasa ve önceki satışlar olabilir.
 * Beklenen tutarlar burada ayrıca toplanır, X raporu ve gün sonuyla karşılaştırılır.
 */
import assert from 'node:assert/strict';
import { goFloor, noPendingLines, sleep, until, visible, waitBackOnline, waitConn, waitOfflineReady, waitQueueDrained } from './pos.mjs';
import { sel } from './selectors.mjs';

export const kurus = (s) => { const m = String(s).match(/₺\s?([\d.]+),(\d{2})/); return m ? Number(m[1].replace(/\./g, '')) * 100 + Number(m[2]) : null; };
export const tl = (k) => `₺${Math.floor(k / 100).toString().replace(/\B(?=(\d{3})+$)/g, '.')},${String(k % 100).padStart(2, '0')}`;
const TABAN = process.env.GUN_TABAN ?? '';
const KUPUR = [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5];

export async function davetiKabulEt(page, link, { ad, parola }) {
  await page.goto(link);
  await page.getByLabel('Ad soyad').fill(ad);
  await page.getByLabel('Parola belirleyin').fill(parola);
  for (const kutu of await page.getByRole('checkbox').all()) {
    const zorunlu = await kutu.evaluate((e) => !/isteğe bağlı/i.test(e.closest('label')?.innerText ?? ''));
    if (zorunlu && !(await kutu.isChecked())) await kutu.check();
  }
  await page.getByRole('button', { name: 'Katıl', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/davet'), { timeout: 30_000 });
}

export async function pinBelirle(page, pin) {
  await page.goto('/panel/satis-ekrani/pinim');
  await page.getByRole('button', { name: /^PIN belirle$|^PIN'imi değiştir$/ }).click();
  await page.getByLabel('Yeni PIN').fill(pin);
  await page.getByLabel("PIN'i tekrar yazın").fill(pin);
  await page.getByRole('dialog').getByRole('button', { name: /Kaydet|belirle|değiştir/i }).last().click();
  await visible(page.getByText(/PIN'iniz kaydedildi/), 15_000);
}

export async function terminalYap(page, ad) {
  await page.goto('/panel/satis-ekrani/terminaller');
  await page.getByRole('button', { name: 'Bu cihazı terminal yap' }).click();
  await page.getByLabel(/^Terminal adı/).fill(ad);
  await page.getByRole('dialog').locator('button[type="submit"]').click();
  await visible(page.getByText('Kim satış yapıyor?'), 30_000, 'eşlemeden sonra PIN ekranı');
}

/** `onceNakit`: açılışla birlikte çekmecede bilinen nakit; verilirse önceki satış olsa da gün kapatılır. `onceKart`: önceki kart satışı. */
export async function gunuYasa(page, { log, kisi, pin, onceNakit, onceKart = 0 }) {
  const dialog = page.getByRole('dialog').last();
  const menu = async (ad) => { await page.getByRole('button', { name: 'Diğer işlemler' }).click(); await page.getByRole('menuitem', { name: ad }).click(); };
  const kapat = () => dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
  const gitti = () => until(() => noPendingLines(page), { message: 'kalemler gönderilmedi' });
  const sayfa = { satis: 0, nakit: 0, kart: 0, iade: 0, cikis: 0, adet: 0 };

  await page.goto(`${TABAN}/satis`);
  await visible(page.getByText('Kim satış yapıyor?').or(sel.lockButton(page)).first(), 30_000, 'PIN ekranı');
  if (!(await sel.lockButton(page).isVisible())) {
  await sel.staffButton(page, kisi).first().click();
  await visible(sel.pinPad(page));
  await page.keyboard.type(pin, { delay: 40 });
  if (pin.length < 6) await page.keyboard.press('Enter');
  }
  await visible(sel.lockButton(page), 20_000, 'satış ekranı');

  // Kasa: kapalıysa ₺500 ile açılır
  let yeniKasa = false;
  await menu('Kasa ve vardiya');
  const acilis = dialog.getByRole('textbox', { name: /Açılış tutarı/ });
  await visible(acilis.or(dialog.getByRole('tab', { name: 'X raporu' })), 15_000, 'kasa penceresi');
  if (await acilis.isVisible()) {
    await acilis.fill('500');
    await dialog.getByRole('button', { name: 'Kasayı aç' }).click();
    await visible(page.getByText('Kasa açıldı. Nakit ödeme alabilirsiniz.'));
    yeniKasa = true;
    log('kasa ₺500 ile açıldı');
  } else log('kasa zaten açıktı');
  const xOku = async () => {
    await dialog.getByRole('tab', { name: 'X raporu' }).click();
    return until(async () => {
      const m = await dialog.innerText(); const al = (re) => kurus(m.match(re)?.[1] ?? '');
      const x = { ciro: al(/Toplam ciro\s+(₺[\d.]+,\d{2})/), urun: al(/Ürün tutarı\s+(₺[\d.]+,\d{2})/), iade: al(/İptal ve iade tutarı\s+-?(₺[\d.]+,\d{2})/) };
      return x.ciro !== null && x.urun !== null ? { ...x, iade: x.iade ?? 0 } : null;
    }, { message: 'X raporu okunamadı' });
  };
  const once = { nakit: onceNakit ?? 50000, x: await xOku() };
  log(`başlangıç cirosu ${tl(once.x.ciro)}`);
  await kapat();

  const bosMasa = async () => {
    await goFloor(page);
    const b = page.getByRole('button', { name: /, (boş|Boş)/ }).first();
    await visible(b, 15_000, 'boş masa');
    await b.click();
    const ac = page.getByRole('dialog').getByRole('button', { name: 'Masayı aç' });
    await visible(ac.or(sel.products(page)).first(), 15_000, 'kişi sayısı ya da ürün listesi');
    if (await ac.isVisible()) { await page.getByRole('dialog').getByText('2', { exact: true }).click(); await sleep(400); if (await ac.isVisible()) await ac.click(); }
    await visible(sel.products(page), 15_000, 'ürün listesi');
  };
  // Seçim istemeyen, tam liralık ürünler
  let urunler = [];
  const ekle = async (kac) => {
    let toplam = 0; const adlar = [];
    if (!urunler.length) {
      for (const b of await sel.products(page).getByRole('button').all()) {
        const etiket = (await b.getAttribute('aria-label')) ?? ''; const f = kurus(etiket);
        if (f && f % 100 === 0 && !/tüken|bitti|kapalı/i.test(etiket)) urunler.push({ ad: etiket.split(',')[0], f });
      }
      assert.ok(urunler.length, 'satılabilir ürün bulunamadı');
    }
    for (const u of [...urunler]) {
      if (adlar.length === kac) break;
      await sel.product(page, u.ad).first().click();
      await sleep(500);
      if (await page.getByRole('dialog').isVisible().catch(() => false)) { await page.keyboard.press('Escape'); await sleep(300); urunler = urunler.filter((x) => x !== u); continue; }
      toplam += u.f; adlar.push(u.ad);
    }
    assert.equal(adlar.length, kac, 'yeterli ürün yok');
    return { toplam, adlar };
  };
  // Kampanya ve servis ücreti olabilir: kalemlerin neti ekrandan toplanır, toplam ya buna ya da %10 servisli haline eşit olmalı.
  const tutar = async (s) => {
    const oku = async () => { const v = await sel.lines(page).innerText(); const net = v.split('\n').map((x) => x.trim()); const sayilar = []; for (let i = 0; i < net.length; i++) if (/^[\d.]+,\d{2}$/.test(net[i]) ) sayilar.push([i, kurus('₺' + net[i])]); return { v, sayilar }; };
    const { v, sayilar } = await oku();
    const indirim = [...v.matchAll(/−(₺[\d.]+,\d{2})/g)].reduce((t, m) => t + kurus(m[1]), 0);
    const net = s.toplam - indirim;
    const govde = await page.locator('body').innerText(); const top = kurus(govde.match(/\nToplam\s+(₺[\d.]+,\d{2})/)?.[1] ?? '');
    assert.ok(top === net || top === Math.round(net * 1.1), `sepet toplamı ${top}, kalemlerin neti ${net}`);
    assert.ok(sayilar.length > 0);
    log(`sepet: ${s.adlar.join(' + ')} liste ${tl(s.toplam)}, indirim ${tl(indirim)}, servis ${tl(top - net)}, toplam ${tl(top)}`);
    return { ...s, liste: s.toplam, toplam: top, oran: top / s.toplam };
  };
  const odendi = async (yazi) => {
    await visible(sel.paidDialog(page), 20_000, 'Ödeme alındı');
    if (yazi) await visible(sel.paidDialog(page).getByText(yazi), 5_000, String(yazi));
    await sel.paidDialog(page).getByRole('button', { name: /^Yeni satış/ }).click();
    await sel.paidDialog(page).waitFor({ state: 'hidden' });
  };
  const nakitAl = () => sel.cashDialog(page).getByRole('button', { name: /^Ödemeyi al/ }).click();
  // Cihaz bağlıysa "Terminale gönder", değilse kasiyerin "Cihazda onaylandı" kaydı; doğrudan alan yöntem de olabilir.
  const kartOnay = async () => {
    const b = page.getByRole('button', { name: /^Terminale gönder|^Cihazda onaylandı/ });
    await b.or(sel.paidDialog(page)).first().waitFor({ timeout: 10_000 });
    if (await b.isVisible()) await b.click();
  };
  const yaz = (t, y) => { sayfa.satis += t; sayfa[y] += t; };

  await bosMasa();
  const bir0 = await ekle(2); await gitti(); await sleep(800); const bir = await tutar(bir0);
  await sel.payCash(page).click();
  const verilen = bir.toplam + 5000;
  await sel.cashDialog(page).getByRole('textbox', { name: 'Alınan nakit' }).first().fill(String(verilen / 100).replace('.', ','));
  await visible(sel.cashDialog(page).getByText('₺50,00').first(), 5_000, 'para üstü ₺50,00');
  await nakitAl(); await odendi('₺50,00'); yaz(bir.toplam, 'nakit'); sayfa.adet++;
  log(`masa: ${bir.adlar.join(' + ')} = ${tl(bir.toplam)} nakit, para üstü ₺50`);

  await bosMasa();
  const iki0 = await ekle(2); await gitti(); await sleep(800); const iki = await tutar(iki0);
  await page.getByRole('button', { name: 'Ödeme ekranı' }).click();
  await page.getByRole('button', { name: /^Yarıya böl/ }).click();
  await sel.payCash(page).last().click();
  const pay = kurus(await sel.cashDialog(page).innerText());
  await nakitAl();
  await visible(page.getByRole('button', { name: 'Bölmeyi bitir' }), 15_000, 'ikinci pay');
  const kart = page.getByRole('button', { name: /^(Kredi kartı|Kart|Banka kartı)[^,]* ile öde/ });
  await kart.last().click();
  await kartOnay();
  await odendi(); yaz(pay, 'nakit'); yaz(iki.toplam - pay, 'kart'); sayfa.adet++;
  log(`masa: ${tl(iki.toplam)} = ${tl(pay)} nakit + ${tl(iki.toplam - pay)} kart`);

  await sel.quickSale(page).click();
  const uc0 = await ekle(1); await gitti(); await sleep(800); const uc = await tutar(uc0);
  await kart.first().click(); await kartOnay(); await odendi(); yaz(uc.toplam, 'kart'); sayfa.adet++;
  log(`hızlı satış: ${tl(uc.toplam)} kart`);

  // İlk masadan bir ürün iade
  await page.getByRole('button', { name: 'Son satışlar' }).click();
  const iadeler = page.getByRole('button', { name: /^Adisyon #\d+ iade$/ });
  await visible(iadeler, 15_000, 'son satışlar');
  const nolar = await iadeler.evaluateAll((l) => l.map((e) => Number((e.getAttribute('aria-label') ?? e.textContent).match(/#(\d+)/)[1])));
  const ilk = Math.max(...nolar) - 2;
  await page.getByRole('button', { name: `Adisyon #${ilk} iade` }).click();
  await dialog.getByRole('button', { name: 'Kalem seç' }).click();
  await dialog.getByRole('button', { name: `${bir.adlar[0]} iade adedi artır` }).click();
  await dialog.getByText('Hatalı tahsilat').click();
  await sleep(500);
  const iadeTutar = kurus(await dialog.getByRole('button', { name: /^İade et · / }).innerText());
  assert.equal(iadeTutar, Math.round(urunler.find((u) => u.ad === bir.adlar[0]).f * bir.oran), 'iade payı');
  await dialog.getByRole('button', { name: new RegExp(`^İade et · ${tl(iadeTutar).replace(/\./g, '\\.')}`) }).click();
  const onay = page.getByRole('dialog', { name: 'Yönetici onayı' });
  if (await onay.waitFor({ timeout: 4000 }).then(() => true, () => false)) { log('iade ikinci kişinin onayını istedi'); throw new Error('iade için ikinci yetkili PIN\'i gerekiyor'); }
  sayfa.iade += iadeTutar;
  await sleep(1500);
  log(`iade: ${bir.adlar[0]} ${tl(iadeTutar)} nakit`);

  await page.goto(`${TABAN}/satis`);
  await waitOfflineReady(page);
  await page.context().setOffline(true);
  await waitConn(page, 'Çevrimdışı', 40_000);
  await bosMasa();
  const dort0 = await ekle(1); await sleep(800); const dort = await tutar(dort0);
  await sel.payCash(page).click(); await nakitAl(); await odendi(/Kapandı \(kuyrukta\)/);
  await page.context().setOffline(false);
  await waitBackOnline(page, 60_000); await waitQueueDrained(page, 60_000);
  yaz(dort.toplam, 'nakit'); sayfa.adet++;
  log(`kesintide ${tl(dort.toplam)} nakit, bağlantı dönünce aktarıldı`);

  await menu('Kasa ve vardiya');
  await dialog.getByRole('button', { name: 'Para çıkışı' }).click();
  await dialog.getByRole('textbox', { name: /Tutar/ }).fill('30');
  await dialog.getByRole('textbox', { name: /Neden/ }).fill('Buz');
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await visible(page.getByText('Kasa hareketi kaydedildi.'));
  await until(() => dialog.getByRole('button', { name: 'Yenile' }).isEnabled(), { message: 'kasa ekranı meşgul' });
  sayfa.cikis = 3000;

  const bekle = once.nakit + sayfa.nakit - sayfa.iade - sayfa.cikis;
  const x = await xOku();
  log(`X: ${JSON.stringify(x)}`);
  assert.deepEqual({ ciro: x.ciro - once.x.ciro, iade: x.iade - once.x.iade }, { ciro: sayfa.satis - sayfa.iade, iade: sayfa.iade }, 'X raporu farkı');
  log(`X raporu tuttu: satış ${tl(sayfa.satis)}, iade ${tl(sayfa.iade)}`);
  await page.screenshot({ path: `${process.env.GUN_RESIM ?? '/tmp/gun'}-x.png` });

  // Sayım kapalıdır: önceki nakit bilinmiyorsa uydurma sayım girilmez.
  if (onceNakit === undefined && (!yeniKasa || once.x.ciro !== 0)) { log('gün önceden başlamış, kapatılmadı'); return { ...sayfa, kapandi: false }; }
  await dialog.getByRole('tab', { name: 'Gün sonu' }).click();
  let kalan = bekle;
  for (const k of KUPUR) {
    const alan = dialog.getByLabel(`${tl(k)} × adet`);
    const n = Math.floor(kalan / k);
    if (n && await alan.count()) { await alan.fill(String(n)); kalan -= n * k; }
  }
  assert.equal(kalan, 0, 'banknotla tam sayılamadı');
  await dialog.getByLabel('Kart (₺)').fill(String((sayfa.kart + onceKart) / 100).replace('.', ','));
  await dialog.getByLabel('Kasada bırakılan (₺)').fill('0');
  await page.screenshot({ path: `${process.env.GUN_RESIM ?? '/tmp/gun'}-sayim.png` });
  await dialog.getByRole('button', { name: 'Sayımı kaydet ve Z al' }).click();
  await page.getByRole('button', { name: 'Günü kapat' }).click();
  await visible(page.getByText('Toplam fark ₺0,00'), 30_000, 'kapanış özeti, fark 0');
  await page.screenshot({ path: `${process.env.GUN_RESIM ?? '/tmp/gun'}-kapanis.png` });
  log(`gün kapandı: sayılan ${tl(bekle)}, fark ₺0`);
  return { ...sayfa, kapandi: true };
}

export async function panelRaporu(page, beklenen, log) {
  await page.goto(`${TABAN}/panel/satis-raporlari`);
  await page.getByRole('link', { name: /Gün defteri/ }).first().click();
  const net = tl(beklenen.satis - beklenen.iade);
  await visible(page.getByRole('main').getByText(net).first(), 30_000, `panel raporunda net ${net}`);
  await page.screenshot({ path: `${process.env.GUN_RESIM ?? '/tmp/gun'}-panel.png` });
  log(`panel satış raporu aynı neti gösteriyor: ${net}`);
}
