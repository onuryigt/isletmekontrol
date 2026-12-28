import { writeFileSync } from 'node:fs';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
/** Hediye kartı paneli: gerçek çift tıklama, geciken yanıt, kayıp yanıt, dosyadan ekleme. */
export default { name: 'zy7', title: 'Hediye kartı paneli', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner } = s; await ownerApi(owner).put('/modules/FINANCE', { enabled: true }); const biz = owner.businessId; const say = async (q) => (await sql(q, [biz]))[0];
  const KART = 'SELECT count(*)::int n, coalesce(sum(c.balance),0)::int b FROM pos_gift_cards c JOIN pos_gift_card_groups g ON g.id = c.group_id WHERE g.business_id = $1';
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1280, height: 800 } } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const istek = []; p.on('request', (r) => { if (r.method() !== 'GET' && /gift-cards/.test(r.url())) istek.push(r.method() + ' ' + r.url().split('/').slice(-2).join('/')); });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/panel/); await sleep(1500);
  await p.goto('/panel/finans/hediye-kartlari'); await sleep(3000); t.log('adres ' + p.url()); const son = p.getByRole('button', { name: 'Sonra', exact: true }); if (await son.count()) await son.first().click();
  if (!(await p.getByRole('heading', { name: 'Hediye kartları' }).count())) { t.log((await p.locator('main').first().innerText()).slice(0, 300)); throw new Error('sayfa yok'); }
  const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zy7-${n}.png` }); const d = () => p.getByRole('dialog').last();
  await p.getByRole('button', { name: 'Kart grubu ekle' }).first().click(); await d().getByLabel(/Grup adı/).fill('Yılbaşı'); await d().getByRole('button', { name: 'Kaydet' }).dblclick(); await sleep(1500);
  t.log('grup ' + JSON.stringify(await say('SELECT count(*)::int n FROM pos_gift_card_groups WHERE business_id = $1')) + ' ' + istek.splice(0));
  // Kayıp yanıt: ilk istek sunucuya varır, yanıt gelmez; aynı içerik yeniden denenir.
  let kes = true; await p.route(/cards\/generate/, async (r) => { const res = await r.fetch(); if (kes) { kes = false; return r.abort(); } return r.fulfill({ response: res }); });
  await p.getByRole('button', { name: 'Kart üret' }).click(); await d().getByLabel(/Kart sayısı/).fill('5'); await d().getByLabel(/bedelsiz bakiye/).fill('50'); await d().getByRole('button', { name: 'Üret' }).dblclick(); await sleep(2000);
  t.log('kayıp yanıt: ' + (await d().innerText()).replace(/\s+/g, ' ').slice(0, 260)); await d().getByRole('button', { name: 'Üret' }).dblclick(); await sleep(2000);
  t.log('üretim ' + JSON.stringify(await say(KART)) + ' ' + istek.splice(0) + ' | ' + (await d().innerText()).replace(/\s+/g, ' ').slice(0, 200)); await foto('uretildi'); await d().getByRole('button', { name: 'Kapat' }).click();
  await p.route(/cards\/(grant|import)/, async (r) => { await sleep(1200); await r.continue(); });
  await p.getByRole('button', { name: 'Bakiye ver' }).click(); await d().getByLabel(/Kart başına tutar/).fill('10'); await d().getByLabel(/Neden/).fill('Bayram'); await d().getByRole('button', { name: 'Bakiye ver' }).dblclick(); await sleep(3500);
  t.log('bakiye ' + JSON.stringify(await say(KART)) + ' ' + istek.splice(0)); await d().getByRole('button', { name: 'Kapat' }).click();
  const no = (await sql('SELECT c.number FROM pos_gift_cards c JOIN pos_gift_card_groups g ON g.id = c.group_id WHERE g.business_id = $1 LIMIT 1', [biz]))[0].number;
  const dosya = async (satirlar) => { const f = `${process.env.OUT}-kart.csv`; writeFileSync(f, '\ufeffKart No;Ad Soyad;Telefon;Bakiye\n' + satirlar.join('\n')); await d().getByLabel('Kart dosyası').setInputFiles(f); await sleep(1200); };
  await p.getByRole('button', { name: 'Dosyadan ekle' }).click();
  await dosya(['AAAA1111;Ayşe Işık;05321112233;25,50', 'AAAA1111;İkinci;;', 'x;Kısa;;abc']); t.log('hatalı dosya: ' + (await d().innerText()).replace(/\s+/g, ' ').slice(300, 1100));
  await dosya(['AAAA1111;Ayşe Işık;05321112233;25,50', `${no};Var olan;;`]); await d().getByRole('button', { name: /kartı ekle/ }).click(); await sleep(3000); t.log('kayıtlı numara: ' + (await d().innerText()).replace(/\s+/g, ' ').slice(-520) + JSON.stringify(await say(KART)));
  await dosya(['AAAA1111;Ayşe Işık;05321112233;25,50', 'AAAA2222;Ömer;;1.250,00']); istek.splice(0); await d().getByRole('button', { name: /kartı ekle/ }).dblclick(); await sleep(3500); t.log('ekleme ' + JSON.stringify(await say(KART)) + ' ' + istek.splice(0)); await foto('eklendi'); await d().getByRole('button', { name: 'Kapat' }).click();
  await p.getByRole('tab', { name: 'Kartlar' }).click(); await p.getByLabel('Kart ara').fill('ışık'); await sleep(1500); t.log('arama ışık ' + (await p.getByRole('button', { name: /numaralı kartı aç/ }).count()));
  await p.getByRole('button', { name: /numaralı kartı aç/ }).first().click(); await d().getByRole('button', { name: /Kayıp kart/ }).click(); await d().getByLabel(/Yeni kartın numarası/).fill('BBBB-9999'); await d().getByRole('button', { name: 'Numarayı değiştir' }).dblclick(); await sleep(1500);
  await d().getByRole('button', { name: 'Kartı kapat' }).click(); await d().getByLabel('Neden').fill('Kayıp'); await d().getByRole('button', { name: 'Kartı kapat' }).dblclick(); await sleep(1500); await foto('kart'); t.log('kart ' + istek.splice(0) + ' | ' + (await d().innerText()).replace(/\s+/g, ' ').slice(0, 300)); await d().getByRole('button', { name: 'Kapat', exact: true }).last().click();
  await p.getByLabel('Kart ara').fill(''); await p.getByRole('tab', { name: 'Hareketler' }).click(); await sleep(1500); await foto('hareket'); t.log('hareketler ' + (await p.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(300, 900));
  await p.setViewportSize({ width: 360, height: 740 }); for (const x of ['Gruplar', 'Kartlar', 'Hareketler']) { await p.getByRole('tab', { name: x }).click(); await sleep(900); t.log(x + ' 360 taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await foto('dar-' + x); }
} };
