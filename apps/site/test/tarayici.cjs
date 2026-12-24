'use strict';
/* Bütün sayfaları gerçek tarayıcıda, gerçek Caddy arkasında gezer: taşma, betik hatası, dış istek, klavye, menü, hizmet çalışanı.
   CADDY=/yol/caddy WEB_DIST=apps/web/dist node apps/site/test/tarayici.cjs [resim klasörü] */
const { chromium } = require('playwright'), fs = require('fs'), yol = require('path'), { kur, ac } = require('./sunucu.cjs');
const RESIM = process.argv[2]; let hata = 0; const ok = (ad, v, ek = '') => { if (!v) hata++; console.log(v ? 'tamam' : 'HATA ', ad, v ? '' : ek); };
/* Sayfada görünen her yazının zeminine karşıtlığı: WCAG AA, büyük yazıda 3, ötekilerde 4,5. Fotoğraf üstündeki yazı ölçülmez. */
const karsitlik = () => {
  const renk = s => { const m = s.match(/[\d.]+/g).map(Number); if (/^color\(/.test(s)) return [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1]; return [m[0], m[1], m[2], m[3] ?? 1]; };
  const isik = c => { const [r, g, b] = c.map(x => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; }, oran = (a, b) => { const [x, y] = [isik(a), isik(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  const ust = (o, a) => o.slice(0, 3).map((x, i) => x * o[3] + a[i] * (1 - o[3])), zemin = e => { const l = []; for (let x = e; x; x = x.parentElement) { const c = renk(getComputedStyle(x).backgroundColor); if (c[3]) l.push(c); if (c[3] === 1) break; } return l.reverse().reduce((a, c) => ust(c, a), [255, 255, 255]); };
  const kotu = new Set(), bak = (e, yazi, c) => { if (e.closest('.basla,:disabled')) return; const g = getComputedStyle(e), z = zemin(e), o = oran(ust(renk(c || g.color), z), z), b = parseFloat(g.fontSize), sinir = b >= 24 || (b >= 18.66 && g.fontWeight >= 700) ? 3 : 4.5; if (o < sinir) kotu.add(`${o.toFixed(2)} ${e.tagName}.${e.className} "${yazi.trim().slice(0, 30)}"`); };
  const y = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (y.nextNode()) { const e = y.currentNode.parentElement; if (y.currentNode.data.trim() && !/^(SCRIPT|STYLE)$/.test(e.tagName) && e.checkVisibility()) bak(e, y.currentNode.data); }
  for (const e of document.querySelectorAll('input:not([type=radio]):not([type=checkbox]),select')) if (e.checkVisibility()) { bak(e, e.value || 'alan'); const g = getComputedStyle(e); if (e.closest('.alan,.ara,.malz') && Math.min(oran(renk(g.borderTopColor), zemin(e.parentElement)), oran(renk(g.borderTopColor), renk(g.backgroundColor))) < 3) kotu.add('kenarlık ' + e.id); }
  return [...kotu];
};
async function tema(b, U, adlar) {
  const git = (p, a) => p.goto(`${U}/${a === 'index' ? '' : a === '404' ? 'olmayan' : a}`, { timeout: 90000 }), zemin = p => p.evaluate(() => getComputedStyle(document.body).backgroundColor), ACIK = 'rgb(255, 255, 255)', KOYU = 'rgb(16, 25, 29)', cubuk = p => p.evaluate(() => [...document.querySelectorAll('meta[name=theme-color]')].find(m => matchMedia(m.media).matches).content);
  for (const colorScheme of ['dark', 'light']) for (const w of [1440, 390]) {
    const c = await b.newContext({ colorScheme, viewport: { width: w, height: 900 } }), p = await c.newPage(), kotu = [], logo = [];
    for (const a of adlar) {
      await git(p, a); await p.evaluate(() => document.querySelectorAll('details:not(#menu details):not(.gorunum)').forEach(d => { d.open = true; }));
      kotu.push(...(await p.evaluate(karsitlik)).map(x => a + ' ' + x)); if (await zemin(p) !== (colorScheme === 'dark' ? KOYU : ACIK)) kotu.push(a + ' zemin sistem ayarına uymuyor');
      logo.push(...await p.evaluate(k => [...document.querySelectorAll('.logo')].flatMap(l => { const g = [...l.children].filter(i => i.checkVisibility()); return g.length === 1 && g[0].src.includes('beyaz') === k ? [] : [document.title]; }), colorScheme === 'dark'));
      if (RESIM) { await p.evaluate(async () => { document.querySelectorAll('details:not(#menu details):not(.gorunum)').forEach((d, i) => { d.open = false; }); for (const i of document.images) if (i.checkVisibility()) i.loading = 'eager'; await Promise.all([...document.images].filter(i => i.checkVisibility()).map(i => i.decode().catch(() => {}))); }); await p.screenshot({ path: `${RESIM}/tema-${colorScheme}-${w}-${a}.png`, fullPage: true }); }
    }
    ok(`${colorScheme}, ${w} px, ${adlar.length} sayfa: karşıtlık AA`, !kotu.length, kotu.join('\n')); ok(`${colorScheme}, ${w} px: logo doğru`, !logo.length, logo.join(', ')); await c.close();
  }
  for (const w of [1440, 390]) {
    const c = await b.newContext({ colorScheme: 'light', viewport: { width: w, height: 844 } }), p = await c.newPage(), p2 = await c.newPage(); await git(p, 'index'); await git(p2, 'kafe');
    const ac = async s => { if (w > 1160) { await s.locator('.gorunum>summary').focus(); await s.keyboard.press('Enter'); } else { await s.locator('.menu-ac').click(); } return s.locator(w > 1160 ? 'details.gorunum' : '.menu-gorunum'); }, ad = `${w} px:`;
    let k = await ac(p); ok(`${ad} ilk seçim Sistem`, await k.getByLabel('Sistem').isChecked() && await k.getByLabel('Koyu').isVisible());
    if (w > 1160) { await p.waitForFunction(() => document.activeElement.value === 'sistem'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); } else await k.getByLabel('Koyu').check();
    ok(`${ad} Koyu seçilince sayfa ve çubuk koyu`, await k.getByLabel('Koyu').isChecked() && await zemin(p) === KOYU && await cubuk(p) === '#10191d'); if (RESIM) await p.screenshot({ path: `${RESIM}/gorunum-${w}.png` });
    await p2.waitForTimeout(300); ok(`${ad} öteki sekme de değişti`, await zemin(p2) === KOYU && await p2.locator('[data-gorunum][value=koyu]').first().isChecked());
    if (w > 1160) { await p.keyboard.press('Escape'); ok('Escape seçimi kapatır, odak düğmede', await p.evaluate(() => !document.querySelector('details.gorunum').open && document.activeElement.tagName === 'SUMMARY')); }
    // Açılışta parlama: ilk boyamadan önce tema bellidir.
    await p.addInitScript(() => { new PerformanceObserver(() => { window.ILK ??= getComputedStyle(document.body).backgroundColor; }).observe({ type: 'paint', buffered: true }); new MutationObserver((_, g) => { if (document.body) { window.GOVDE = document.documentElement.dataset.tema; g.disconnect(); } }).observe(document, { childList: true, subtree: true }); });
    await git(p, 'fiyatlar'); await p.waitForFunction(() => window.ILK); ok(`${ad} sayfa değişince sürer, parlamaz`, await p.evaluate(() => window.GOVDE) === 'koyu' && await p.evaluate(() => window.ILK) === KOYU);
    ok(`${ad} yalnız seçim saklanır, çerez yok`, JSON.stringify(await p.evaluate(() => ({ ...localStorage }))) === '{"roofpos-site-gorunum":"koyu"}' && !(await c.cookies()).length);
    k = await ac(p); await k.getByLabel('Açık').check(); await p.emulateMedia({ colorScheme: 'dark' }); ok(`${ad} Açık, koyu sistemde de açık kalır`, await zemin(p) === ACIK && await cubuk(p) === '#ffffff' && await p.locator('.logo .acikta').first().isVisible());
    await k.getByLabel('Sistem').check(); ok(`${ad} Sistem seçilince kayıt silinir, sistem ayarına döner`, await zemin(p) === KOYU && await p.evaluate(() => localStorage.length) === 0); await c.close();
  }
  for (const [colorScheme, secim] of [['light', 'koyu'], ['dark', null]]) { // Yazdırma: koyu görünümde kâğıda soluk yazı ve beyaz logo çıkmaz
    const c = await b.newContext({ colorScheme }), p = await c.newPage(); if (secim) await p.addInitScript(v => localStorage.setItem('roofpos-site-gorunum', v), secim); await git(p, 'satis-ekrani'); const once = await zemin(p);
    await p.emulateMedia({ media: 'print', colorScheme }); ok(`yazdırma, ${secim ? 'Koyu seçili' : 'koyu sistem'}: açık renkler, koyu yazılı logo`, once === KOYU && await zemin(p) === ACIK && !(await p.evaluate(karsitlik)).length && await p.locator('.logo .acikta').first().isVisible() && !await p.locator('.logo .koyuda').first().isVisible()); await c.close();
  }
  { // Betik kapalı: sistem ayarı çalışır, işe yaramayan seçim görünmez
    const c = await b.newContext({ colorScheme: 'dark', javaScriptEnabled: false }), p = await c.newPage(); await git(p, 'index'); const r = await p.screenshot({ ...(RESIM && { path: RESIM + '/betiksiz-koyu.png' }), clip: { x: 2, y: 2, width: 1, height: 1 } });
    ok('betik kapalı: koyu sistemde koyu, seçim görünmez', r.length > 0 && !await p.locator('.gorunum').first().isVisible() && await p.locator('.logo .koyuda').first().isVisible() && !await p.locator('.logo .acikta').first().isVisible()); await c.close();
  }
}
/* Koyu sürümü olan ekranın yalnız görüneni iner: deponun kopyasına iki koyu dosya konarak denenir. */
async function koyuEkran(b) {
  const t = kur({ dosya: (k, kopya) => { for (const w of [1000, 2000]) kopya(`${k}/ekran/masalar-kesit-${w}.webp`, `${k}/ekran/masalar-kesit-koyu-${w}.webp`); kopya(`${k}/ekran/tel-masalar-780.webp`, `${k}/ekran/tel-masalar-koyu-780.webp`); } }), s = await ac(t, { MARKETING_SITE: 'acik' });
  for (const colorScheme of ['dark', 'light']) for (const [a, ad] of [['satis-ekrani', 'masalar-kesit'], ['garson-telefonu', 'tel-masalar']]) {
    const c = await b.newContext({ colorScheme, viewport: { width: 1440, height: 900 } }), p = await c.newPage(), inen = []; p.on('request', r => { if (r.url().includes(`/ekran/${ad}-`)) inen.push(r.url().split('/').pop()); });
    await p.goto(`http://roofpos.com:${s.port}/${a}`); await p.locator(`main .${colorScheme === 'dark' ? 'koyuda' : 'acikta'}`).first().scrollIntoViewIfNeeded(); for (let i = 0; !inen.length && i < 50; i++) await p.waitForTimeout(100); await p.waitForTimeout(500);
    ok(`${colorScheme}: ${ad} yalnız görünen sürüm iner`, inen.length > 0 && inen.every(u => u.includes('-koyu-') === (colorScheme === 'dark')), inen.join(' ') || 'hiç inmedi'); await c.close();
  }
  await s.kapat(); fs.rmSync(t, { recursive: true });
}
(async () => {
  const t = kur(), srv = process.env.WEB_DIST && yol.resolve(process.env.WEB_DIST), adlar = fs.readdirSync(t + '/site/acik').filter(f => f.endsWith('.html')).map(f => f.slice(0, -5));
  const b = await chromium.launch({ args: ['--host-resolver-rules=MAP *.roofpos.com 127.0.0.1,MAP roofpos.com 127.0.0.1'] });
  // Yoğun makinede sayfa ve görüntü 30 saniyede bitmeyebilir; süre ölçülmez, yalnız beklenir.
  const yeni = b.newContext.bind(b); b.newContext = async o => { const c = await yeni(o); c.setDefaultTimeout(120000); return c; };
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
        // Fiyat gizli: hesaplayıcı yok, düğme e-posta açar. Yardım araması
        await p.goto(U + '/fiyatlar'); const d = p.locator('.ozet .dug'); ok('fiyat sayfasında "Bize yazın" görünür, hesaplayıcı yoktur', await d.isVisible() && (await d.getAttribute('href')).startsWith('mailto:destek@roofpos.com') && await p.locator('main input, main button').count() === 0 && !/₺/.test(await p.locator('main').innerText()));
        ok('görünüm seçilmedikçe çerez ve kalıcı kayıt oluşmaz', !(await c.cookies()).length && await oda(() => localStorage.length) === 0);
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
      if (hal === 'açık') await tema(b, U, adlar);
      await s.kapat();
    }
    await koyuEkran(b);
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
