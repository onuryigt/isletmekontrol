/** Kayıtta il ve ilçe, yanlış e-postayı düzeltme, duyuru bandı, şube kopyalama ve yardım ekranları. */
import { sql } from '../lib/db.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD } from '../lib/seed.mjs';
export default { name: 'zyl', title: 'Kayıt, duyuru bandı, yardım', timeoutMs: 280_000, async run(t) {
  const W = `http://127.0.0.1:${process.env.E2E_WEB_PORT}`; const oku = async (x) => (await x.innerText()).replace(/\s+/g, ' ');
  const { page: p } = await t.newDevice('Kayıt', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.setDefaultTimeout(6000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400) t.log(r.status() + ' ' + r.url().replace(W, '')); });
  const foto = (a) => p.screenshot({ path: `${process.env.OUT}-zyl-${a}.png` }); const d = () => p.getByRole('dialog').last();
  const adim = async (ad, f) => { try { await f(); t.log('TAMAM ' + ad); } catch (e) { await foto('hata-' + ad.replace(/\W+/g, '')); t.log('HATA ' + ad + ' ' + e.message.split('\n').slice(0, 3).join(' ').slice(0, 250)); } };
  const posta = `kayit${Date.now()}@ornek.test`; let kayit = 0; p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/auth/signup')) kayit++; });
  await adim('kayıt', async () => {
    await p.goto(W + '/kayit'); await sleep(1500);
    await p.getByLabel(/Ad soyad/).fill('Deneme Kişi'); await p.getByLabel(/^E-posta/).fill(posta); await p.getByLabel(/Cep telefonu/).fill('0555' + String(Date.now()).slice(-7)); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByLabel(/İşletme adı/).fill('Kayıt Kafe');
    await p.getByLabel(/^İl \(/).fill('iz'); await sleep(400); t.log('iller ' + (await p.getByRole('option').allInnerTexts()).join(',')); await p.getByRole('option', { name: 'İzmir' }).click(); await p.getByLabel(/^İlçe/).fill('Bornova');
    for (const c of await p.getByRole('checkbox').all()) await c.check(); await foto('kayit'); await sleep(6000); await p.locator('button[type=submit]').dblclick(); await p.waitForURL(/panel/, { timeout: 15000 }); await sleep(3000);
    t.log('kayıt isteği ' + kayit + ' ' + JSON.stringify(await sql('SELECT city, district FROM businesses WHERE name=$1 ORDER BY created_at DESC LIMIT 1', ['Kayıt Kafe']).catch(async () => sql('SELECT city, district FROM branches ORDER BY created_at DESC LIMIT 1'))));
  });
  await foto('ilk'); t.log('ilk ekran ' + (await oku(p.locator('body'))).slice(0, 500));
  await sql("INSERT INTO release_notes (id, slug, title, summary, body, kind, published_at, banner, banner_until, updated_at) VALUES (gen_random_uuid(), 'bakim-'||floor(random()*1e9), 'Bu gece bakım var', '03.00 ile 03.10 arasında açılmayabilir.', 'Ayrıntı', 'NEW', now(), 'WARNING', now()+interval '1 day', now())");
  const git = async (y) => { await p.goto(W + y); await sleep(2500); await p.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 800 }).catch(() => {}); await p.keyboard.press('Escape'); await sleep(300); };
  await adim('bant', async () => { await git('/panel'); await foto('bant'); await p.setViewportSize({ width: 360, height: 780 }); await sleep(700); await foto('bant-360'); t.log('360 taşma ' + await p.evaluate(() => document.documentElement.scrollWidth)); await p.setViewportSize({ width: 1366, height: 900 }); const x = p.getByRole('button', { name: 'Duyuruyu kapat' }); const n = await x.count(); await x.first().click(); await sleep(1200); t.log('bant ' + n + ' > ' + await x.count()); await p.reload(); await sleep(2500); t.log('yenileyince ' + await x.count()); });
  await adim('e-posta değiştir', async () => { await git('/panel'); await p.getByText('Kodu gir').first().click(); await sleep(1500); t.log('kod ' + (await oku(d())).slice(0, 300)); await p.getByRole('button', { name: /Adres yanlış mı/ }).first().click(); await sleep(900); await foto('eposta'); t.log('pencere ' + (await oku(d())).slice(0, 300)); const y = 'yeni' + posta; await d().getByRole('textbox').first().fill(y); await d().locator('input[type=password]').fill(PASSWORD); await d().locator('button[type=submit]').click(); await sleep(1500); await foto('eposta-sonra'); t.log('sonra ' + /onay bağlantısı gönderdik/.test(await oku(p.locator('body')))); });
  for (const y of ['/panel/yardim', '/panel/rehberler', '/panel/subeler', '/panel/bildirimler']) await adim(y, async () => { await git(y); await foto(y.replace(/\W+/g, '-')); t.log('[' + y + '] ' + (await oku(p.locator('main').last())).slice(0, 500)); });
  await sql("DELETE FROM release_notes WHERE title='Bu gece bakım var'");
} };
