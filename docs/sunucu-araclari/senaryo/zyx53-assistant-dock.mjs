/** Asistan yanda açık: sürükleme, çift tık, sayfa değişimi, yenileme, sohbetin kalması, dar ekran. */
import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx53', title: 'Asistan yanda', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); await api.put('/modules/AI', { enabled: true }); const q = (await api.get('/ai')).presets.find((x) => x.key === 'sales_by_category').question;
  const { page: g } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1600, height: 900 } } }); g.setDefaultTimeout(9000); g.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await g.goto('/giris'); await g.getByLabel(/E-posta/).fill(s.owner.email); await g.getByLabel(/^Parola/).first().fill(PASSWORD); await g.getByRole('button', { name: 'Giriş yap' }).click(); await g.waitForURL(/\/panel/); await sleep(2000); await g.keyboard.press('Escape'); await g.goto('/panel/satislar'); await sleep(2000); const sonra = () => g.getByRole('button', { name: 'Sonra', exact: true }).first().click({ timeout: 1200 }).catch(() => {}); await sonra();
  await g.getByRole('button', { name: /[Aa]sistan/ }).first().click(); await sleep(1000); await g.getByRole('button', { name: 'Yanda açık tut' }).click(); await sleep(800); const d = g.getByRole('complementary', { name: 'Asistan' });
  const ol = async (e) => { const k = await d.boundingBox().catch(() => null); const m = await g.locator('main').first().boundingBox().catch(() => null); t.log(`${e}: panel ${k ? Math.round(k.width) : 'yok'}, sayfa sağ kenarı ${m ? Math.round(m.x + m.width) : '?'}, taşma ${await g.evaluate(() => document.documentElement.scrollWidth - innerWidth)}, sohbet ${await d.getByText(q, { exact: true }).count().catch(() => 0)}`); }; await ol('açıldı');
  const kenar = g.getByRole('separator', { name: 'Asistan genişliği' }); const cek = async (dx) => { const b = await kenar.boundingBox(); await g.mouse.move(b.x + 4, 400); await g.mouse.down(); await g.mouse.move(b.x + 4 + dx, 400, { steps: 8 }); await g.mouse.up(); await sleep(400); };
  await cek(-150); await ol('150 sola çekildi'); await cek(-900); await ol('çok sola'); await kenar.dblclick(); await sleep(300); await ol('çift tık'); await cek(-100); await ol('100 sola');
  const kutu = d.getByRole('textbox').last(); await kutu.fill(q); await kutu.press('Enter'); await sleep(3500); await ol('soru soruldu'); await g.screenshot({ path: `${process.env.OUT}-zyx53.png` });
  await g.getByRole('link', { name: 'Bildirimler', exact: true }).first().click(); await sleep(2000); await ol('sayfa değişti ' + new URL(g.url()).pathname); await g.reload(); await sleep(3000); await ol('yenilendi');
  await g.setViewportSize({ width: 1366, height: 900 }); await sleep(800); await ol('1366 genişlik'); await g.setViewportSize({ width: 1600, height: 900 }); await sleep(800); await ol('1600 geri');
} };
