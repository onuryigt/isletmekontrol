/** Telefonda tablo düğmeleri görünür mü (#634): sayfaları gez, son hücresi düğmeli tabloları ölç. */
import { sleep } from '../lib/pos.mjs';
import { ownerApi } from '../lib/http.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx127', title: 'Telefonda tablo düğmeleri', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; await api.put('/modules/STOCK', { enabled: true }).catch(() => {});
  const { page: p } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: process.env.KOYU ? 'dark' : 'light' } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await p.goto('/giris'); await p.getByLabel(/E-posta/).fill(s.owner.email); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3000);
  await api.put('/modules/FINANCE', { enabled: true }).catch(() => {}); await api.put('/modules/LOYALTY', { enabled: true }).catch(() => {});
  for (const y of (process.env.YOL ?? '/panel/satis-ekrani/katalog,/panel/satis-ekrani/odeme-yontemleri,/panel/satis-ekrani/terminaller,/panel/satis-ekrani/kasa,/panel/personel,/panel/roller,/panel/stok/urunler,/panel/stok/birimler,/panel/subeler,/panel/ayarlar/api,/panel/finans/cariler,/panel/satis-ekrani/yazdirma-ayarlari,/panel/satis-ekrani/ayarlar').split(',')) {
    await p.goto(y); await sleep(1300); const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); 
    const r = await p.evaluate(() => ({ tasma: document.documentElement.scrollWidth - innerWidth, tablo: [...document.querySelectorAll('.MuiTableContainer-root')].map((c) => { const h = [...c.querySelectorAll('tbody tr:first-of-type > td:last-child')][0]; const b = h?.querySelector('button,a.MuiButton-root'); if (!b) return 'düğmesiz'; const k = b.getBoundingClientRect(), w = h.getBoundingClientRect(); return [c.scrollWidth > c.clientWidth ? 'kayar' : 'sığar', getComputedStyle(h).position, 'düğme ' + Math.round(k.left) + '–' + Math.round(k.right), 'hücre ' + Math.round(w.width)].join(' '); }) }));
    if (r.tasma > 0 || r.tablo.some((x) => /kayar/.test(x))) t.log(y + ' ' + JSON.stringify(r)); if (r.tablo.some((x) => /kayar sticky/.test(x))) await p.screenshot({ path: `${O}-zyx127-${y.split('/').pop()}.png` });
  }
} };
