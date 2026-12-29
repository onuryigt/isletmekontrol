/** #582: girişten sonra aynı sayfa, hazır destek talebi, menü turu, otuz Wi-Fi ağı, duyuru izinleri. */
import assert from 'node:assert/strict';
import { call, ownerApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx67', title: 'Küçük sunucu işleri', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); const O = process.env.OUT; const Q = `?isletme=${businessId}&sube=${branchId}`;
  const roller = await api.get('/roles'); t.log('roller ' + JSON.stringify(roller.map((r) => [r.name, r.canEdit])));
  const rol = await api.post('/roles', { name: 'Duyuru hazırlayan', permissions: [{ permission: 'ANNOUNCEMENT_MANAGE', scope: 'BRANCH' }, { permission: 'BRANCH_VIEW', scope: 'BRANCH' }] });
  const eposta = `e2e-duyuru.${Date.now()}@ornek.test`; const inv = await api.post('/invitations', { email: eposta, roleId: rol.id, units: [{ branchId }] }); await call('POST', '/invitations/accept', { body: { token: inv.token, fullName: 'Deniz Hazırlar', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true }, expect: 200 });
  const giris = async (p, e) => { await p.getByLabel(/E-posta/).fill(e); await p.getByLabel(/^Parola/).first().fill(PASSWORD); await p.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(4000); };
  const yer = (p) => new URL(p.url()).pathname + new URL(p.url()).search; const sonra = async (p) => { const so = p.getByRole('button', { name: 'Sonra', exact: true }); if (await so.count()) await so.first().click().catch(() => {}); };
  const { page: p } = await t.newDevice('panel'); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); p.setDefaultTimeout(12000);
  await p.goto('/panel/duyurular'); await sleep(1500); t.log('oturumsuz: ' + yer(p)); await giris(p, s.owner.email); t.log('girişten sonra: ' + yer(p)); assert.equal(new URL(p.url()).pathname, '/panel/duyurular');
  // Çıkış yapınca sonraki kişi aynı sayfaya düşmez.
  await p.keyboard.press('Escape'); await sonra(p); await p.getByRole('button', { name: 'Kullanıcı menüsü' }).click(); await p.getByRole('menuitem', { name: 'Çıkış yap' }).click(); await sleep(1500); await giris(p, eposta); t.log('çıkıp başka kişi: ' + yer(p)); assert.notEqual(new URL(p.url()).pathname, '/panel/duyurular');
  await p.goto('/panel/duyurular'); await sleep(2500); await p.keyboard.press('Escape'); await sonra(p); await p.getByRole('button', { name: 'Yeni duyuru' }).click(); await sleep(1200); let D = p.getByRole('dialog').last(); t.log('hazırlayan formu: ' + (await D.innerText()).replace(/\s+/g, ' ').slice(-330)); await p.screenshot({ path: `${O}-zyx67-duyuru.png` });
  await D.getByLabel(/^Başlık/).fill('Menü değişti'); await D.getByLabel(/^(Metin|Duyuru metni|Mesaj)/).first().fill('Yeni menü yarın başlıyor.'); await D.getByRole('button', { name: 'Taslak olarak kaydet' }).click(); await sleep(2000);
  await p.goto('/panel/duyurular?sekme=taslaklar'); await sleep(2000); await p.getByText('Menü değişti').first().click(); await sleep(1500); t.log('kendi taslağı: ' + JSON.stringify(await p.getByRole('button').allInnerTexts()).slice(-300));
  // Sahip: destek bağlantısı, tur, Wi-Fi
  const { page: o } = await t.newDevice('sahip'); o.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); o.setDefaultTimeout(12000); await o.goto('/giris'); await giris(o, s.owner.email); await o.keyboard.press('Escape');
  await o.goto('/panel/destek?yeni=1&tur=training&konu=' + encodeURIComponent('Eğitim istiyorum') + '&aciklama=' + encodeURIComponent('Yeni ekip için')); await sleep(2500); D = o.getByRole('dialog').last(); t.log('destek: ' + JSON.stringify([await D.getByLabel(/^Konu/).inputValue(), await D.getByLabel(/^Açıklama/).inputValue(), await D.getByRole('combobox').first().innerText()])); await D.getByRole('button', { name: 'Vazgeç' }).click(); await sleep(500); t.log('kapanınca: ' + yer(o));
  for (let i = 0, v = (await api.get(`/pos/branch-info/${branchId}/wifi`)).version; i < 1; i++) { const ag = Array.from({ length: 31 }, (_, n) => ({ ssid: 'Ağ ' + (n + 1), password: 'sifre' + 1000 * (n + 1), label: null })); const r = await call('PUT', `/pos/branch-info/${branchId}/wifi`, { token: s.owner.token, accountId: s.owner.accountId, body: { version: v, wifi: ag } }).catch((e) => ({ hata: e.message.slice(0, 160) })); t.log('31 ağ: ' + JSON.stringify(r).slice(0, 200)); await api.put(`/pos/branch-info/${branchId}/wifi`, { version: v, wifi: ag.slice(0, 30) }); }
  await o.goto('/panel/satis-ekrani/wifi' + Q); await sleep(2500); await sonra(o); t.log('Wi-Fi: ' + (await o.locator('main').first().innerText()).replace(/\s+/g, ' ').slice(0, 420)); await o.screenshot({ path: `${O}-zyx67-wifi.png` });
  // Panel turu: geniş ekranda menü durakları, telefonda yok.
  for (const [ad, w, h] of [['genis', 1366, 768], ['telefon', 390, 844]]) {
    await o.setViewportSize({ width: w, height: h }); await o.goto('/panel'); await sleep(3000); await o.keyboard.press('Escape'); await sleep(800); await o.evaluate(() => window.dispatchEvent(new CustomEvent('ik:tour', { detail: { key: 'kabuk', step: 0 } })));
    for (let i = 0; i < 20; i++) { await sleep(500); const d = o.getByRole('dialog').last(); if (!await d.count()) break; t.log(`${ad} durak ${i + 1}: ` + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 170)); if (i === 3) await o.screenshot({ path: `${O}-zyx67-tur-${ad}.png` }); const n = d.getByRole('button', { name: /^(Sonraki|İleri|Devam)/ }).first(); if (!await n.count()) break; await n.click(); }
  }
} };
