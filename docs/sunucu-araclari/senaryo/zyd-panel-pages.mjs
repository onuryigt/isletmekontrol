/** Panel: uygulama içeriği ve bildirimi, müşteri türü ve kartı, olay bildirimi adresi, API anahtarı yenileme, tedarikçi karnesi, QR raporu, çekmece kaydı. Kayıtlar gerçek sunucuya yazılır. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyd', title: 'Panel sayfaları', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { owner } = s; const api = ownerApi(owner); for (const m of ['LOYALTY', 'API_ACCESS', 'CHANNELS', 'QR', 'STOCK']) await api.put('/modules/' + m, { enabled: true }).catch((e) => t.log('modül ' + m + ' ' + String(e.message).slice(0, 120)));
  await api.put('/loyalty/program', { businessId: owner.businessId, type: 'POINTS', active: true, name: 'Kulüp', stampThreshold: 10 }).catch((e) => t.log('program ' + String(e.message).slice(0, 200)));
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) t.log('YANIT ' + r.status() + ' ' + r.url().split('/api')[1].slice(0, 110)); });
  const oku = async (x = p.locator('main').last()) => (await x.innerText()).replace(/\s+/g, ' ');
  const git = async (yol, ad) => { await p.goto(`http://127.0.0.1:${process.env.E2E_WEB_PORT}${yol}`); await sleep(2200); await p.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 800 }).catch(() => {}); await p.keyboard.press('Escape'); await sleep(200); if (ad) await foto(ad); };
  const foto = (n) => p.screenshot({ path: `${process.env.OUT}-zyd-${n}.png` });
  await p.goto(`http://127.0.0.1:${process.env.E2E_WEB_PORT}/giris`); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
  await git('/panel/sadakat/mobil-uygulama');
  const sek = p.getByRole('tablist', { name: /Uygulama bölümle/ }).getByRole('tab');
  const adlar = await sek.allInnerTexts(); t.log('uygulama sekmeleri ' + adlar.join(' | '));
  for (const [i, a] of adlar.entries()) { await sek.nth(i).click(); await sleep(1300); await foto('uyg-' + i); t.log('[' + a + '] ' + (await oku()).slice(-520)); }
  for (const y of ['/panel/ayarlar/api', '/panel/ayarlar/api?sekme=bildirimler', '/panel/stok/satin-alma?sekme=tedarikciler', '/panel/satis-ekrani/paket/musteriler', '/panel/satis-ekrani/yazicilar/cekmece']) { await git(y, y.replace(/\W+/g, '-').slice(7, 40)); t.log('[' + y + '] ' + p.url().split('/panel')[1] + ' ' + (await oku()).slice(0, 600)); }
  t.log('menü ' + (await p.locator('nav a').evaluateAll((l) => l.map((a) => a.getAttribute('href')))).join(' ').slice(0, 3000));
} };
