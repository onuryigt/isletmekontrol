import { ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
/** En küçük izinli ekranda (1440) asistan yandayken her gün açılan sayfalar: kesilen yazı var mı. */
export default { name: 'zy9', title: 'Yanda asistanla sayfa düzeni', timeoutMs: 280_000, async run(t) {
  const { owner } = await seed(); await ownerApi(owner).put('/modules/AI', { enabled: true }); const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1440, height: 900 } } });
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/panel/); await sleep(1500);
  await p.goto('/panel/satis-ekrani/katalog'); await sleep(1500); const son = p.getByRole('button', { name: 'Sonra', exact: true }); if (await son.count()) await son.first().click();
  const yollar = ['/panel', '/panel/satis-ekrani/katalog', '/panel/satis-raporlari', '/panel/stok/urunler', '/panel/kisiler', '/panel/finans/faturalar', '/panel/vardiya', '/panel/satis-ekrani/ayarlar', '/panel/finans/hediye-kartlari'];
  for (const yan of [false, true]) { if (yan) { await p.getByRole('button', { name: /^Asistanı aç/ }).click(); await sleep(900); await p.getByRole('button', { name: 'Yanda açık tut' }).click(); await sleep(500); }
    for (const y of yollar) { await p.goto(y); await sleep(1800);
      const kesik = await p.evaluate(() => { const m = document.querySelector('main'); const out = []; for (const e of m.querySelectorAll('*')) { if (e.childElementCount || !e.textContent.trim()) continue; const r = e.getBoundingClientRect(); if (!r.width && !r.height) continue; let c = e.parentElement; while (c && c !== m) { const o = getComputedStyle(c).overflowX; if (o === 'auto' || o === 'scroll') break; const q = c.getBoundingClientRect(); if (o === 'hidden' && r.right > q.right + 2) { out.push(e.textContent.trim().slice(0, 24)); break; } c = c.parentElement; } if (r.width < 3 && e.textContent.trim().length > 2 && getComputedStyle(e).position !== 'absolute') out.push('SIKIŞIK ' + e.textContent.trim().slice(0, 24)); } return [...new Set(out)].slice(0, 12); });
      t.log((yan ? 'YAN ' : 'düz ') + y + ' taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) + ' ' + JSON.stringify(kesik)); if (yan) await p.screenshot({ path: `${process.env.OUT}-zy9-${yollar.indexOf(y)}.png` }); } }
} };
