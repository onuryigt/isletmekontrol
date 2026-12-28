import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
/** Ürün listesinde süzgeç ve sütun, TL ile toplu fiyat, yanda açık asistan. */
export default { name: 'zy8', title: 'Katalog süzgeci, toplu fiyat, yanda asistan', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner } = s; const biz = owner.businessId; const api = ownerApi(owner);
  await api.put('/modules/AI', { enabled: true });
  await api.post('/pos/menu/items', { businessId: biz, name: 'Kaşar peyniri', price: 60000, taxRateBp: 100, saleUnit: 'KG' });
  const fiyat = async () => (await sql('SELECT name, price FROM pos_menu_items WHERE business_id=$1 ORDER BY name', [biz])).map((r) => `${r.name} ${r.price}`).join(', ');
  const { page: p, context: c } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1680, height: 900 } } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('console', (m) => m.type() === 'error' && t.log('KONSOL ' + m.text().slice(0, 200)));
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/panel/); await sleep(1500);
  const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zy8-${n}.png` }); const tasma = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.goto('/panel/satis-ekrani/katalog'); await sleep(2500); const son = p.getByRole('button', { name: 'Sonra', exact: true }); if (await son.count()) await son.first().click();
  const satirlar = async () => (await p.getByRole('row').allInnerTexts()).slice(1).map((x) => x.split('\n')[0].trim()).join('|');
  t.log('baş ' + await satirlar()); await p.getByRole('button', { name: /^Süzgeçler( |$)/ }).click();
  const sec = async (l, v) => { await p.getByRole('combobox', { name: l }).click(); await p.getByRole('option', { name: v, exact: true }).click(); await sleep(500); };
  await sec('Ürün türü', 'Kilogramla satılan'); t.log('kg ' + await satirlar() + ' ' + p.url().split('?')[1]); await sec('KDV oranı', '%1'); await sec('Reçete', 'Reçetesi var'); t.log('reçeteli kg: ' + await satirlar() + ' / ' + (await p.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(-260)); await foto('bos');
  await p.reload(); await sleep(2000); t.log('yenileyince ' + (await p.getByRole('button', { name: /^Süzgeçler( |$)/ }).innerText())); await p.getByRole('button', { name: 'Süzgeçleri temizle' }).click(); await sleep(500);
  await p.getByRole('button', { name: 'Sütunlar' }).click(); for (const x of ['Kısa kod', 'Barkod', 'Hazırlama', 'Son değişiklik']) await p.getByRole('menuitemcheckbox', { name: x }).click(); await p.keyboard.press('Escape'); await sleep(400); t.log('başlıklar ' + (await p.getByRole('columnheader').allInnerTexts()).join('|') + ' taşma ' + await tasma()); await foto('sutun');
  await p.goto('/panel/satis-ekrani/katalog?gorunum=toplu'); await sleep(2500); await p.getByRole('button', { name: /^Listelenen/ }).click(); await sec('Değişiklik türü', 'Tutar (TL)');
  await p.getByRole('textbox', { name: 'Tutar', exact: true }).fill('-15'); await p.getByRole('group', { name: /Seçili ürünlerin/ }).getByRole('button', { name: 'Uygula', exact: true }).click(); await sleep(500); const g = p.getByRole('group', { name: /Seçili ürünlerin/ }); t.log('−15: ' + (await g.innerText()).replace(/\s+/g, ' ')); await foto('toplu');
  const deger = () => p.evaluate(() => [...document.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('input')].filter((i) => i.type !== 'checkbox').map((i) => i.value).join('/')).join(' | '));
  t.log('satırlar ' + await deger()); await p.getByRole('textbox', { name: 'Tutar', exact: true }).fill('1.250,00'); await p.getByRole('group', { name: /Seçili ürünlerin/ }).getByRole('button', { name: 'Uygula', exact: true }).click(); await sleep(300); t.log('binlik: ' + (await g.innerText()).replace(/\s+/g, ' ').slice(-90));
  await p.getByRole('textbox', { name: 'Tutar', exact: true }).fill('5'); await p.getByRole('group', { name: /Seçili ürünlerin/ }).getByRole('button', { name: 'Uygula', exact: true }).dblclick(); await sleep(400); t.log('+5 çift basış ' + await deger()); t.log('önce ' + await fiyat());
  // Asistan
  await p.goto('/panel/satis-ekrani/katalog'); await sleep(2000); await p.getByRole('button', { name: /^Asistanı aç/ }).click(); await sleep(1200); await p.getByRole('button', { name: 'Yanda açık tut' }).click(); await sleep(800); await foto('yan'); t.log('yan taşma ' + await tasma());
  const ayrac = p.getByRole('separator', { name: 'Asistan genişliği' }); await ayrac.focus(); for (let i = 0; i < 12; i++) await p.keyboard.press('ArrowLeft'); await sleep(300); t.log('genişlik ' + await ayrac.getAttribute('aria-valuenow') + ' en çok ' + await ayrac.getAttribute('aria-valuemax') + ' taşma ' + await tasma()); await foto('yan-genis');
  await p.getByRole('row').nth(1).getByRole('link').first().click().catch(() => t.log('satır bağlantısı yok')); await sleep(2000); t.log('başka sayfa ' + p.url().split('/').slice(-3).join('/') + ' açık ' + await ayrac.count()); await foto('yan-urun');
  await p.reload(); await sleep(2500); t.log('yenileyince açık ' + await ayrac.count()); await p.setViewportSize({ width: 1200, height: 800 }); await sleep(600); t.log('1200 açık ' + await ayrac.count() + ' taşma ' + await tasma()); await foto('dar');
  await p.setViewportSize({ width: 1680, height: 900 }); await sleep(600); await p.getByRole('button', { name: 'Yandan ayır' }).click(); await sleep(600); t.log('ayrılınca çekmece ' + await p.getByRole('dialog', { name: 'Asistan' }).count() + ' yer ' + await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--assistant-dock') || 'yok'));
  await p.setViewportSize({ width: 360, height: 740 }); await p.goto('/panel/satis-ekrani/katalog?tur=kg'); await sleep(2000); t.log('360 taşma ' + await tasma()); await foto('360'); await p.goto('/panel/satis-ekrani/katalog?gorunum=toplu'); await sleep(2000); t.log('360 toplu taşma ' + await tasma()); await foto('360-toplu'); await c.close();
} };
