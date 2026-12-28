import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { enterPin, pair, sleep, visible } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zo', title: 'Teslimat bölgesi: bilinmeyen mahalle, adres düzeltme, geciken ücret, değişen ücret, çift tıklama', timeoutMs: 220_000, async run(t) {
  const s = await seed(); const { owner, staff, terminals: [terminal] } = s; const api = ownerApi(owner); const B = owner.branchId;
  await api.put('/modules/CHANNELS', { enabled: true }).catch((e) => t.log('modül ' + e.message));
  const z = async (name, mah, fee, minimum) => api.post(`/pos/delivery/${B}/zones`, { name, neighborhoods: mah, fee, minimum, taxRateBp: 2000 }).catch((e) => t.log('bölge ' + e.message));
  await z('Yakın', ['Uncubozköy'], 2500, 5000); await z('Uzak', ['Muradiye'], 6000, 12000);
  const { page: a } = await t.newDevice('A'); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const istek = []; a.on('request', (r) => { if (r.method() === 'POST' && /delivery\/(orders|quote)$/.test(r.url())) istek.push(r.url().split('/').pop()); });
  const pic = (n) => a.screenshot({ path: `${process.env.OUT}-zo-${n}.png` });
  await pair(a, terminal.code); await enterPin(a, staff.lead.name, staff.lead.pin); await a.getByRole('link', { name: /Paket servis/ }).first().click(); await sleep(1500);
  t.log('düğmeler ' + (await a.getByRole('button').allInnerTexts()).join(' | ').slice(0, 400)); await pic('ilk');
  await a.getByRole('button', { name: /Yeni telefon siparişi|Sipariş al/ }).first().click(); await sleep(1000); await pic('form');
  const form = a.locator("main, body").last();
  const ara = a.getByRole('searchbox', { name: 'Müşteri ara' }); await ara.fill('05551112233'); await sleep(900);
  t.log('form düğmeleri ' + (await form.getByRole('button').allInnerTexts()).join(' | ').slice(0, 500));
  await a.getByRole('button', { name: /Yeni müşteri|Müşteri ekle|Yeni/ }).first().click(); await sleep(600);
  const al = (n) => a.getByRole('textbox', { name: n, exact: true }).first();
  await al('Ad').fill('Deneme Müşteri'); await al('Adres').fill('5515 Sokak No 19'); await sleep(500); await pic('adres');
  t.log('mahalleler ' + JSON.stringify(await a.getByLabel('Mahalle').locator('option').allInnerTexts()));
  await a.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500);
  await a.getByRole('button', { name: 'Bu adrese gönder' }).first().click(); await sleep(1500); await pic('bilinmeyen');
  t.log('bilinmeyen mahalle uyarısı ' + JSON.stringify(await form.getByRole('alert').allInnerTexts()));
  const ekle = async (ad) => { await form.getByRole('button', { name: new RegExp(ad) }).first().click(); await sleep(250); };
  await ekle('Tost');
  // Uyarının söylediği yol: adrese mahalleyi yaz, yeniden seç
  await a.getByRole('button', { name: 'Müşteri değiştir' }).click(); await sleep(400);
  const ara2 = a.getByRole('searchbox', { name: 'Müşteri ara' }); if (!(await ara2.inputValue())) await ara2.fill('05551112233'); await sleep(900);
  await a.getByRole('button', { name: 'Düzenle' }).first().click(); await sleep(700); await a.getByLabel('Mahalle').selectOption('Uncubozköy'); await a.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500);
  await a.getByRole('button', { name: 'Bu adrese gönder' }).first().click(); await sleep(1800); await pic('duzeltilmis');
  const kalan = JSON.stringify(await form.getByRole('alert').allInnerTexts()); t.log('mahalle yazıldıktan sonra uyarı ' + kalan + ' · ' + JSON.stringify(istek));
  if (await a.getByRole('button', { name: 'Yeniden hesapla' }).count()) { await a.getByRole('button', { name: 'Yeniden hesapla' }).click(); await sleep(1200); }
  const gonder = a.locator('.order-entry__submit'); t.log('düğme ' + await gonder.innerText() + ' ' + await gonder.isEnabled());
  // Bölgeyi Uzak yap (aynı adres, başka mahalle)
  await a.getByRole('button', { name: 'Müşteri değiştir' }).click(); await sleep(400); if (!(await ara2.inputValue())) await ara2.fill('05551112233'); await sleep(900);
  await a.getByRole('button', { name: 'Düzenle' }).first().click(); await sleep(700); await a.getByLabel('Mahalle').selectOption('Muradiye'); await a.getByRole('button', { name: 'Kaydet' }).click(); await sleep(1500);
  await a.getByRole('button', { name: 'Bu adrese gönder' }).first().click(); await sleep(1800); await pic('uzak');
  t.log('Muradiye sonrası ' + JSON.stringify([await gonder.innerText(), await gonder.isEnabled(), (await form.innerText()).match(/Teslimat ücreti[^\n]*\n?[^\n]*/)?.[0], (await form.innerText()).match(/En az[^\n]*/)?.[0]]));
  await ekle('Tost'); await sleep(300); t.log('iki tost ' + await gonder.innerText() + ' ' + await gonder.isEnabled());
  // Online ödendi onayı varken panelde ücret değişir
  const zs = await api.get(`/pos/delivery/${B}/zones`); const uz = (zs.zones ?? zs).find((x) => x.name === 'Uzak');
  await a.locator('select, button').evaluateAll((x) => x.map((e) => e.tagName + ':' + (e.tagName === 'SELECT' ? [...e.options].map((o) => o.text).join(',') : e.textContent)).filter((v) => /nakit|online/i.test(v))).then((v) => t.log('ödeme denetimi ' + JSON.stringify(v)));
  const sec = a.locator('select').filter({ has: a.locator('option[value="ONLINE"]') }).first(); if (await sec.count()) await sec.selectOption('ONLINE'); else await a.getByRole('button', { name: /online/i }).first().click();
  await sleep(400); const k = a.getByRole('checkbox').last(); await k.check(); t.log('onaylı ' + await gonder.isEnabled()); const once = istek.length;
  await api.put(`/pos/delivery/${B}/zones/${uz.id}`, { name: 'Uzak', neighborhoods: ['Muradiye'], fee: 7500, minimum: 12000, taxRateBp: 2000 }); await gonder.click(); await sleep(2500); await pic('ucret-degisti');
  t.log('ücret değişince ' + JSON.stringify([istek.slice(once), await form.getByRole('alert').allInnerTexts(), await gonder.innerText(), await gonder.isEnabled(), await k.isChecked()])); if (!(await k.isChecked())) await k.check();
  const n = istek.length; if (await gonder.isEnabled()) await gonder.dblclick(); await sleep(3000); await pic('acildi'); await api.put(`/pos/delivery/${B}/zones/${uz.id}`, { name: 'Uzak', neighborhoods: ['Muradiye'], fee: 6000, minimum: 12000, taxRateBp: 2000 });
  t.log('çift tıklama ' + JSON.stringify(istek.slice(n))); t.log('sipariş ' + JSON.stringify(await sql('SELECT d.zone_name, d.delivery_fee, t.total FROM pos_deliveries d JOIN pos_tickets t ON t.id = d.ticket_id WHERE d.account_id = $1', [owner.accountId]).catch((e) => e.message)));
  t.log('ekran ' + (await a.locator('body').innerText()).slice(0, 700).replace(/\n/g, ' / '));
} };
