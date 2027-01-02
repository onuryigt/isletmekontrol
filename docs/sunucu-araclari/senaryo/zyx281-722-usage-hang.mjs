/** #722: kullanım yanıtı hiç gelmezse ya da hata dönerse ödeme yöntemleri sayfası açılıyor mu. EN, YOL=asili|hata */
import { sleep } from '../lib/pos.mjs'; import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx281', title: 'Kullanım yanıtı gelmiyor', timeoutMs: 200_000, async run(t) {
  const s = await seed(), EN = +(process.env.EN ?? 390), duz = (x) => x.replace(/\s+/g, ' '); const { page: p } = await t.newDevice('panel', { contextOptions: { viewport: { width: EN, height: 844 } } }); p.setDefaultTimeout(8000); const D = (n) => p.getByRole('button', { name: n });
  await p.route(/payment-methods\/usage/, (r) => process.env.YOL === 'hata' ? r.fulfill({ status: 500, body: '{}' }) : undefined);
  try { await p.goto(`http://127.0.0.1:${process.env.E2E_WEB_PORT}/panel/satis-ekrani/odeme-yontemleri`); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await D('Giriş yap').click(); await sleep(3500); for (let i = 0; i < 2; i++) { await p.keyboard.press('Escape'); await sleep(300); } if (await D('Bir daha gösterme').count()) await D('Bir daha gösterme').first().click();
    for (const sn of [3, 30, 60]) { await sleep(sn === 3 ? 3000 : 30000); t.log(`${sn} sn: arşivle düğmesi ${await D(/Arşivle/).count()} taşma ${await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)}`); if (await D(/Arşivle/).count()) break; } await p.screenshot({ path: `${process.env.OUT}-zyx281-${EN}.png` }); t.log(duz(await p.locator('main').innerText()).slice(-250));
  } catch (e) { t.log('!! ' + duz(e.message).slice(0, 300)); } finally { await p.unrouteAll({ behavior: 'ignoreErrors' }); }
} };
