'use strict';
/* Bütün sayfaları gerçek tarayıcıda, gerçek Caddy arkasında gezer: taşma, betik hatası, dış istek, klavye, menü, örnek kasa, hizmet çalışanı.
   CADDY=/yol/caddy WEB_DIST=apps/web/dist node apps/site/test/tarayici.cjs [resim klasörü] */
const { chromium } = require('playwright'), fs = require('fs'), yol = require('path'), { kur, ac } = require('./sunucu.cjs');
const RESIM = process.argv[2]; let hata = 0; const ok = (ad, v, ek = '') => { if (!v) hata++; console.log(v ? 'tamam' : 'HATA ', ad, v ? '' : ek); };
(async () => {
  const t = kur(), srv = process.env.WEB_DIST && yol.resolve(process.env.WEB_DIST), adlar = fs.readdirSync(t + '/site/acik').filter(f => f.endsWith('.html')).map(f => f.slice(0, -5));
  const b = await chromium.launch({ args: ['--host-resolver-rules=MAP *.roofpos.com 127.0.0.1,MAP roofpos.com 127.0.0.1'] });
  try {
    for (const [hal, ayar, sec] of [['açık', {}, {}], ['kayıt kapalı', { MARKETING_SITE: '', MARKETING_SIGNUP: 'kapali' }, { deneme: true }]]) {
      const s = await ac(t, { MARKETING_SITE: 'acik', ...ayar }, { ...(srv && { srv }), ...sec }), U = `http://roofpos.com:${s.port}`;
      for (const w of [1440, 390]) {
        const c = await b.newContext({ viewport: { width: w, height: w > 500 ? 900 : 844 }, hasTouch: w < 500 }), p = await c.newPage(), kusur = [], istek = new Set();
        p.on('pageerror', e => kusur.push(p.url() + ' ' + e)); p.on('console', m => { if (m.type() === 'error' && !(/404/.test(m.text()) && p.url().endsWith('/olmayan'))) kusur.push(p.url() + ' ' + m.text()); });
        p.on('request', r => { if (/\/api\//.test(r.url())) kusur.push('API isteği ' + r.url()); if (/^http/.test(r.url()) && !r.url().startsWith(U)) istek.add(r.url()); }); p.on('requestfailed', r => { if (!/ABORTED/.test(r.failure()?.errorText)) kusur.push('yüklenmedi ' + r.url()); });
        const tasma = [], odaksiz = [], bozuk = [];
        for (const a of adlar) {
          await p.goto(`${U}/${a === 'index' ? '' : a === '404' ? 'olmayan' : a}`); await p.evaluate(() => document.fonts.ready);
          await p.evaluate(async () => { for (const i of document.images) i.loading = 'eager'; await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
          const r = await p.evaluate(() => ({ t: document.documentElement.scrollWidth - innerWidth, b: [...document.images].filter(i => !i.naturalWidth).map(i => i.src) })); if (r.t > 0) tasma.push(`${a} ${r.t}`); bozuk.push(...r.b);
          for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); const g = await p.evaluate(() => { const e = document.activeElement, g = getComputedStyle(e); return e === document.body || (g.outlineStyle !== 'none' && parseFloat(g.outlineWidth) > 0) || g.boxShadow !== 'none' ? '' : e.outerHTML.slice(0, 80); }); if (g) odaksiz.push(a + ' ' + g); }
          if (RESIM) { await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); await p.screenshot({ path: `${RESIM}/${hal === 'açık' ? 'acik' : 'kapali'}-${w}-${a}.png`, fullPage: ['kullanim-kosullari', '404', 'index'].includes(a) }); }
        }
        const ad = `${hal}, ${w} px, ${adlar.length} sayfa:`; ok(`${ad} yana taşma yok`, !tasma.length, tasma.join(', ')); ok(`${ad} betik ve konsol hatası yok`, !kusur.length, kusur.join('\n')); ok(`${ad} dış istek yok`, !istek.size, [...istek].join(' '));
        ok(`${ad} klavyede odak görünür`, !odaksiz.length, odaksiz.join('\n')); ok(`${ad} bozuk resim yok`, !bozuk.length, bozuk.join(' '));

        // Menü yalnız klavyeyle
        await p.goto(U + '/kafe'); const oda = f => p.evaluate(f);
        if (w > 1160) {
          await p.locator('#menu summary').first().focus(); await p.keyboard.press('Enter'); ok('Ürünler Enter ile açılır', await oda(() => document.querySelector('#menu details').open));
          await p.keyboard.press('Tab'); ok('Tab ilk ürüne gider', await oda(() => document.activeElement.getAttribute('href') === '/satis-ekrani')); if (RESIM) await p.screenshot({ path: RESIM + '/menu.png' });
          await p.keyboard.press('Escape'); ok('Escape kapatır, odak düğmede', await oda(() => !document.querySelector('#menu details').open && document.activeElement.tagName === 'SUMMARY'));
        } else {
          await p.locator('.menu-ac').focus(); await p.keyboard.press('Enter'); ok('telefon menüsü Enter ile açılır, arkası kapanır', await oda(() => document.querySelector('main').inert && document.activeElement.className === 'menu-kapat')); if (RESIM) await p.screenshot({ path: RESIM + '/menu-tel.png' });
          await p.keyboard.press('Escape'); ok('Escape telefon menüsünü kapatır', await oda(() => document.activeElement.className === 'menu-ac'));
        }
        // Örnek kasa pencerede açılır (X-Frame-Options altında)
        await p.locator('main [data-ornek]').first().click(); const kasa = p.frameLocator('#ornek iframe');
        ok('örnek kasa pencerede açılır', await kasa.locator('#menu button').first().waitFor({ timeout: 8000 }).then(() => true, () => false)); if (RESIM) await p.screenshot({ path: `${RESIM}/ornek-${w}.png` });
        await p.keyboard.press('Escape');
        // Fiyat gizli: hesaplayıcı yok, düğme e-posta açar. Yardım araması
        await p.goto(U + '/fiyatlar'); const d = p.locator('.ozet .dug'); ok('fiyat sayfasında "Bize yazın" görünür, hesaplayıcı yoktur', await d.isVisible() && (await d.getAttribute('href')).startsWith('mailto:destek@roofpos.com') && await p.locator('main input, main button').count() === 0 && !/₺/.test(await p.locator('main').innerText()));
        ok('sitede çerez ve kalıcı kayıt oluşmaz', !(await c.cookies()).length && await oda(() => localStorage.length) === 0);
        await p.goto(U + '/destek'); await p.locator('#soru').fill('yazıcı'); const ilk = p.locator('#sonuc a').first(); const hedef = await ilk.getAttribute('href'); await ilk.click(); await p.waitForURL('**' + hedef); ok('yardım araması yazıya götürür', /^\/yardim-/.test(hedef), hedef);
        ok('gezinti sırasında konsol hatası yok', !kusur.length, kusur.join('\n')); await c.close();
      }
      if (srv) {
        // Uygulamanın ekranları ana adreste açılır; tanıtım sayfasına dönünce yeni site gelir.
        const c = await b.newContext(), p = await c.newPage();
        for (const u of ['/giris', '/davet?token=x', '/sifre-yenile?token=x', '/menu/kiyi-kahve', '/uye']) { await p.goto(U + u); ok('uygulama açılır ' + u, await p.locator('#root > *').first().waitFor({ timeout: 15000 }).then(() => !p.url().endsWith(':' + s.port + '/'), () => false), p.url()); }
        await p.goto(U + '/menu/kiyi-kahve'); await p.evaluate(() => { history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate')); }); ok('uygulamadan ana sayfaya dönünce yeni site gelir', await p.locator('#ust.ust').waitFor({ timeout: 15000 }).then(() => true, () => false));
        await p.goto(U + '/fiyatlar'); ok('uygulamadan sonra fiyatlar yeni sayfadır', await p.locator('#ust.ust').count() === 1); await c.close();
      }
      await s.kapat();
    }
    // fiyatGoster açılınca hesaplayıcı eskisi gibi çalışır
    const f = kur({ fiyatli: true });
    for (const [hal, ayar] of [['açık', { MARKETING_SITE: 'acik' }], ['kayıt kapalı', { MARKETING_SIGNUP: 'kapali' }]]) {
      const s = await ac(f, ayar), p = await b.newPage(); await p.goto(`http://roofpos.com:${s.port}/fiyatlar`); await p.locator('[data-sube="1"]').click(); const h = await p.locator('[data-kayit]').getAttribute('href');
      ok(`fiyatlı site, ${hal}: hesap ve düğme doğru`, await p.locator('#top').textContent() === '₺3.140' && (hal === 'açık' ? h === 'https://app.roofpos.com/kayit?sube=2&donem=aylik' : h.startsWith('mailto:destek@roofpos.com')), h); await p.close(); await s.kapat();
    }
    fs.rmSync(f, { recursive: true });
    if (srv) {
      const s = await ac(t, {}, { srv }), p = await b.newPage();
      for (const u of ['/', '/fiyatlar', '/sss']) { await p.goto(`http://roofpos.com:${s.port}${u}`); ok('anahtar kapalı, eski sayfa ' + u, await p.locator('#root header').first().waitFor({ timeout: 15000 }).then(() => new URL(p.url()).pathname === u, () => false), p.url()); }
      await s.kapat();
    }
  } finally { await b.close(); fs.rmSync(t, { recursive: true }); }
  console.log(hata ? hata + ' hata' : 'Hepsi tamam'); process.exitCode = hata ? 1 : 0;
})();
