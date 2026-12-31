/** #676: kapıdaki misafir karekodla sıraya girer, sırasını ve hazır masasını görür. EN=390|1366 DIL=ar SADE=1 */
import { sql } from '../lib/db.mjs'; import { ownerApi } from '../lib/http.mjs'; import { sleep } from '../lib/pos.mjs'; import { PASSWORD, seed } from '../lib/seed.mjs'; import { randomUUID } from 'node:crypto';
export default { name: 'zyx188', title: 'Misafir sırası', timeoutMs: 280_000, async run(t) {
  const EN = +(process.env.EN ?? 390), O = process.env.OUT; const { owner } = await seed(); const api = ownerApi(owner), B = owner.branchId; await api.put('/modules/RESERVATION', { enabled: true });
  const kok = `/pos/reservations/${B}`, W = `http://127.0.0.1:${process.env.E2E_WEB_PORT}`;
  await sql("INSERT INTO pos_customers(id,account_id,business_id,name,phone,updated_at) SELECT gen_random_uuid(),$1,$2,'x','x',now() WHERE false", [owner.accountId, owner.businessId]).catch((e) => t.log('müşteri tablosu ' + e.message.slice(0, 80)));
  // Ayar penceresi
  const { page: m } = await t.newDevice('Panel', { contextOptions: { viewport: { width: EN, height: 844 }, locale: 'tr-TR' } }); m.setDefaultTimeout(8000); m.on('pageerror', (e) => t.log('HATA ' + e.message));
  await m.goto('/giris'); await m.getByLabel(/E-posta/).fill(owner.email); await m.getByLabel(/^Parola/).fill(PASSWORD); await m.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(3500);
  await m.goto(`/panel/satis-ekrani/rezervasyonlar?sube=${B}`); await sleep(3000); for (let i = 0; i < 3; i++) { await m.keyboard.press('Escape'); await sleep(200); } await m.getByRole('button', { name: 'Sonra' }).click({ timeout: 1500 }).catch(() => {});
  await m.getByRole('button', { name: /İnternet|internet/ }).first().click(); await sleep(1200); const d = m.getByRole('dialog').last(); await d.getByLabel('Kapıdaki misafir sıraya karekodla girsin').click(); await sleep(400); await d.getByRole('img', { name: 'Sıra karekodu' }).scrollIntoViewIfNeeded(); await m.screenshot({ path: `${O}-zyx188-ayar-${EN}.png` });
  t.log('kaydetmeden karekod görünüyor ' + await d.getByRole('img', { name: 'Sıra karekodu' }).count()); await d.getByRole('button', { name: /Kaydet/ }).click(); await sleep(1500);
  const pg = await api.get(kok + '/page'); t.log('ayar ' + JSON.stringify({ enabled: pg.enabled, queue: pg.queue })); const token = pg.queueUrl.split('/').pop();
  // Eski müşteri: kayıtlı adı var
  await api.post(kok, { clientRequestId: randomUUID(), name: 'Eski Müşteri', phone: '0532 700 05 05', partySize: 2, status: 'WAITING' }).catch((e) => t.log('personel ekledi ' + e.message.slice(0, 200)));
  const gir = async (o) => { const r = await fetch(`${W}/api/public/rezervasyon/sira/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientRequestId: randomUUID(), partySize: 2, name: 'Kapı', phone: '05327000901', ...o }) }); const b = await r.json(); return { s: r.status, ...b }; };
  t.log('eski müşterinin telefonuyla başka ad ' + JSON.stringify(await gir({ phone: '+90 532 700 05 05', name: 'Yabancı' })));
  const { page: p } = await t.newDevice('Misafir', { contextOptions: { viewport: { width: EN, height: 844 }, locale: process.env.DIL ?? 'tr-TR' } }); p.setDefaultTimeout(7000); let n = 0; p.on('pageerror', (e) => t.log('HATA ' + e.message)); p.on('request', (q) => { if (q.method() === 'POST' && /\/sira\//.test(q.url())) n++; });
  const oku = async (ad) => t.log(ad + ': ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600)); const foto = (ad) => p.screenshot({ path: `${O}-zyx188-${ad}-${EN}${process.env.DIL ?? ''}.png`, fullPage: true });
  await p.goto(`/rezervasyon/sira/${token}`); await sleep(2000); await oku('sıra girişi'); await foto('giris'); const f = p.locator('input[autocomplete=name]'); await f.fill('Ece Misafir'); await p.locator('input[type=tel]').fill('0532 700 09 09'); await p.locator('button[type=submit]').dblclick(); await sleep(2500); t.log('gönderim ' + n); await oku('sırada'); await foto('sirada');
  const benim = p.url().split('/').pop(); const ref = decodeURIComponent(benim);
  t.log('aynı telefon, üç biçim, aynı anda ' + JSON.stringify((await Promise.all(['5327000808', '+905327000808', '0532 700 08 08', '0090 532 7000808'].map((phone) => gir({ phone })))).map((x) => x.s + (x.code ?? ''))));
  const bul = async (ad) => { const b = await api.get(kok); return [...(b.requests ?? []), ...b.items].find((x) => x.name === ad); };
  const e = await bul('Eski Müşteri'); await api.post(`${kok}/${e.id}/cancel`, { clientRequestId: randomUUID(), version: e.version }); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))); await sleep(1500); await oku('öndeki gitti');
  const masa = (await sql('SELECT id,name FROM pos_tables WHERE branch_id=$1 ORDER BY name', [B])); const x = await bul('Ece Misafir'); t.log('panelde ' + JSON.stringify({ q: x.queued, o: x.online, g: !!x.guestUrl }));
  await m.reload(); await sleep(3000); t.log('panel listesi: ' + (await m.locator('main').last().innerText()).replace(/\s+/g, ' ').slice(0, 900)); await m.screenshot({ path: `${O}-zyx188-panel-${EN}.png`, fullPage: true });
  await api.post(`${kok}/${x.id}/confirm`, { clientRequestId: randomUUID(), version: x.version, tableIds: [masa[0].id] }); await sleep(16000); await oku('masa verildi (kendiliğinden)'); await foto('hazir'); t.log('hazır sayfada telefon: aynı telefonla yeniden girme ' + JSON.stringify(await gir({ phone: '05327000909' })).slice(0, 200));
  // Masadan alınıp başka masa
  const y = await bul('Ece Misafir'); await api.post(`${kok}/${y.id}/no-show`, { clientRequestId: randomUUID(), version: y.version }).catch((q) => t.log('gelmedi ' + q.message.slice(0, 120))); await p.reload(); await sleep(1500); await oku('gelmedi');
  // Vazgeç, aynı kimlikle yeniden, yeni kimlikle yeniden
  const key = randomUUID(); const a = await gir({ phone: '05327000707', clientRequestId: key }); await fetch(`${W}/api/public/rezervasyon/istek/${a.ref}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); t.log('çıktıktan sonra aynı kimlik ' + (({ s, status }) => s + status)(await gir({ phone: '05327000707', clientRequestId: key })) + ', yeni kimlik ' + (({ s, status, queue }) => s + status + JSON.stringify(queue))(await gir({ phone: '05327000707' })));
  // Aynı Wi-Fi: 40 bekleyen, 15 sn'de bir
  const c = await gir({ phone: '05327000606' }); const kod = {}; for (let i = 0; i < 160; i++) { const r = await fetch(`${W}/api/public/rezervasyon/istek/${c.ref}`); kod[r.status] = (kod[r.status] ?? 0) + 1; } t.log('bir dakikada 40 misafirin isteği ' + JSON.stringify(kod)); t.log('o anda kapıdan giriş ' + JSON.stringify(await gir({ phone: '05327000505' })).slice(0, 220)); await p.goto(`/rezervasyon/sira/${token}`); await sleep(1500); await oku('o anda karekod okutan');
  t.log('taşma ' + await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
} };
