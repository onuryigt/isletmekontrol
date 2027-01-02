/** #711 ikinci tur: iade edilmiş uyarısı, geri dönünce seçim, hızlı ikinci dokunuş, çıkan garson, aynı ad. EN=1366|390 */
import { randomUUID as id } from 'node:crypto'; import { pair, deviceToken, sleep, enterPin } from '../lib/pos.mjs'; import { ownerApi, terminalApi } from '../lib/http.mjs'; import { seed } from '../lib/seed.mjs'; import { addMudur } from '../lib/mudur.mjs'; import { sql } from '../lib/db.mjs';
export default { name: 'zyx261', title: '#711 ikinci tur', timeoutMs: 290_000, async run(t) {
  const EN = +(process.env.EN || 1366), J = JSON.stringify; const s = await seed(), { owner } = s, api = ownerApi(owner), B = owner.branchId, biz = owner.businessId; await api.put('/pos/settings', { businessId: biz, settings: { askGuestCount: false, tableSales: true, multiTicket: true, looseRefund: true } });
  const mud = await addMudur(api, B); const { page: k } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: EN, height: EN > 800 ? 768 : 844 } } }); k.setDefaultTimeout(6000); k.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); k.on('response', (r) => { if (r.status() >= 400 && r.status() !== 401) t.log(`İSTEK ${r.status()} ${new URL(r.url()).pathname}`); });
  await pair(k, s.terminals[0].code); const dev = await deviceToken(k); const ta = terminalApi(dev, await terminalApi(dev).login(mud, '8642')); await ta.ensureDrawer();
  const yol = (await api.get(`/pos/payment-methods?businessId=${biz}`)).methods, nakit = yol.find((m) => m.kind === 'CASH').id, it = (n) => s.items[n].id ?? s.items[n];
  const sat = async (l) => { let x = (await ta.post('/pos/tickets', { clientOpId: id() })).ticket; for (const [n, q] of l) await ta.cmd(x.id, { type: 'ADD_ITEM', menuItemId: it(n), quantity: q }); await ta.cmd(x.id, { type: 'PAY', paymentMethodId: nakit, mode: 'FULL' }); return x.id; };
  const T1 = await sat([['Tost', 1]]), T2 = await sat([['Tost', 2]]), T3 = await sat([['Tost', 1]]), T4 = await sat([['Tost', 3]]);
  const ln = (await ta.get('/pos/tickets/' + T1)).lines[0].id; await ta.cmd(T1, { type: 'REFUND', lines: [{ lineId: ln, quantity: 1 }], reason: 'Ürün hatalı' });
  // açık adisyonlar: çıkan garson (2) ve isimli
  const tb = terminalApi(dev, await terminalApi(dev).login(s.staff.waiter.membershipId ?? s.staff.waiter.id, s.staff.waiter.pin)); const acik = [];
  for (const ad of ['Ahmet Yılmaz', 'Ayşe']) { const x = (await tb.post('/pos/tickets', { clientOpId: id() })).ticket; await tb.cmd(x.id, { type: 'ADD_ITEM', menuItemId: it('Çay'), quantity: 2 }); await tb.cmd(x.id, { type: 'SET_INFO', customerName: ad }).catch((e) => t.log('ad ' + e.message.slice(0, 150))); acik.push(x.id); }
  const w = s.staff.waiter.membershipId ?? s.staff.waiter.id;
  for (const x of acik) await sql(`UPDATE pos_tickets SET waiter_membership_id=$2, waiter_name='Ali Garson', opened_at=now()-interval '3 hours', last_order_at=now()-interval '3 hours', lock_membership_id=NULL, lock_expires_at=NULL WHERE id=$1`, [x, w]); await sql(`UPDATE pos_ticket_lines SET created_at=now()-interval '3 hours' WHERE ticket_id = ANY($1)`, [acik]); await ta.cmd(acik[1], { type: 'ADD_ITEM', menuItemId: it('Su'), quantity: 1 }).then(() => t.log('müdür garsonun adisyonuna ekledi'), (e) => t.log('ekleme ' + e.message.slice(0, 150))); await sql(`UPDATE pos_tickets SET lock_membership_id=NULL, lock_expires_at=NULL WHERE id = ANY($1)`, [acik]);
  await sql(`INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '5 hours', now() - interval '1 hour', now())`, [owner.accountId, B, w]);
  await k.reload(); await sleep(3000); await enterPin(k, 'Mine Müdür', '8642'); await sleep(2500);
  const duz = (x) => x.replace(/\s+/g, ' '), D = k.getByRole('dialog').last(), foto = (a) => k.screenshot({ path: `/tmp/p711b-${a}-${EN}.png` });
  const dene = async (ad, f) => { try { await f(); } catch (e) { t.log('!! ' + ad + ': ' + e.message.slice(0, 300)); await foto('hata-' + ad); await k.keyboard.press('Escape'); await sleep(400); } };
  const ac = async () => { await k.getByRole('button', { name: 'Diğer işlemler' }).click(); await sleep(500); await k.getByText('Fişsiz iade', { exact: true }).click(); await sleep(1500); };
  const grup = D.getByRole('group', { name: 'Bu ürünlerin satıldığı adisyonlar' });
  await foto('acilis'); t.log('açılış ' + duz(await k.locator('body').innerText()).slice(0, 500));
  await dene('iade', async () => {
    await ac(); const kutu = await D.getByText('Tost', { exact: true }).last().boundingBox(); t.log('Tost karo ' + J(kutu));
    await D.getByText('Tost', { exact: true }).last().click(); await D.getByRole('button', { name: /^Ekle/ }).click({ timeout: 1200 }).catch(() => t.log('Ekle penceresi yok')); await sleep(1500);
    t.log('grup ' + duz(await grup.innerText())); t.log('grup kutusu ' + J(await grup.boundingBox()) + ' kaydırma ' + await grup.evaluate((e) => e.scrollHeight + '/' + e.clientHeight)); await foto('uyari');
    await k.mouse.click(kutu.x + kutu.width / 2, kutu.y + kutu.height / 2); await sleep(1500); t.log('aynı yere ikinci dokunuş → ' + duz(await D.innerText()).slice(0, 160));
  });
  await dene('donus', async () => {
    if (!(await grup.count())) { await k.keyboard.press('Escape'); await sleep(800); if (!(await k.getByRole('dialog').count())) await ac(); t.log('geri gelince ' + duz(await D.innerText()).slice(0, 260)); }
    await D.getByLabel(/İade tutarı/).first().click().catch(() => {}); await k.keyboard.type('90').catch(() => {}); await sleep(500);
    await grup.getByRole('button').first().click(); await sleep(1500); await D.getByRole('button', { name: 'İade al' }).click(); await sleep(1000); await D.getByText('Ürün hatalı', { exact: true }).click(); await D.getByRole('button', { name: /^İade et/ }).click(); await sleep(2500); t.log('iadeden sonra ' + duz(await ((await k.getByRole('dialog').count()) ? D : k.locator('body')).innerText()).slice(0, 300)); await foto('iade-bitti');
    for (let i = 0; i < 4 && await k.getByRole('dialog').count(); i++) { await k.keyboard.press('Escape'); await sleep(600); }
    const geri = k.getByRole('button', { name: /^(Geri|Kapat|Satışa dön)/ }).first(); if (await geri.count()) { await geri.click().catch(() => {}); await sleep(800); }
    await ac(); t.log('iade bitince yeni pencere ' + duz(await D.innerText()).slice(0, 260)); await k.keyboard.press('Escape'); await sleep(600);
  });
  await dene('garson', async () => {
    const u = k.getByRole('button', { name: /çıkış yaptı/ }).first(); if (!(await u.count())) { const m = k.getByRole('button', { name: /^Masalar/ }).or(k.getByRole('link', { name: /^Masalar/ })).first(); await m.click(); await sleep(1500); }
    await foto('garson'); t.log('uyarı ' + duz(await u.innerText()) + ' ' + J(await u.boundingBox())); await u.dblclick(); await sleep(900); t.log('devir ' + duz(await D.innerText())); await foto('devir');
    await D.getByRole('checkbox').first().click(); await D.getByLabel(/Devralan/).click(); await sleep(400); t.log('devralanlar ' + J(await k.getByRole('option').allInnerTexts())); await k.getByRole('option', { name: /Selin/ }).click(); await sleep(400); t.log('seçim ' + duz(await D.innerText()).slice(-120)); await D.getByRole('button', { name: /^Devret/ }).click(); await sleep(2500); t.log('sonuç ' + duz(await D.innerText())); await foto('devir-sonuc'); await k.keyboard.press('Escape'); await sleep(1500);
    t.log('kalan uyarı ' + J(await k.getByRole('button', { name: /çıkış yaptı/ }).allInnerTexts())); t.log('sahipler ' + J(await sql(`SELECT customer_name, waiter_name FROM pos_tickets WHERE id = ANY($1)`, [acik])));
  });
  await dene('ad', async () => {
    await k.getByRole('button', { name: /^Hızlı satış/ }).first().click(); await sleep(1500); if (EN < 800) await k.getByRole('button', { name: /Adisyon/ }).first().click().catch(() => {}); t.log('satış düğmeleri ' + J((await k.getByRole('button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label') || b.innerText))).filter((x) => /isim|ad|misafir/i.test(x))).slice(0, 500)); await foto('satis');
    const b = k.getByRole('button', { name: /İsim|isme|Adisyon adı|Ad ver/i }).first(); await b.click(); await sleep(700); t.log('ad penceresi ' + duz(await D.innerText())); const g = D.getByRole('textbox').first(); const tus = D.getByRole('button').last(); const once = await tus.boundingBox(); await g.fill('ahmet'); await sleep(500); t.log('yazınca ' + duz(await D.innerText()) + ' düğme ' + J(once) + ' → ' + J(await tus.boundingBox())); await foto('ad'); await D.getByRole('group', { name: 'Bu adla açık adisyon var' }).getByRole('button').click(); await sleep(1800); t.log('açılan ' + duz(await k.locator('body').innerText()).slice(0, 600)); await foto('ad-acildi');
  });
  t.log('taşma ' + await k.evaluate(() => document.documentElement.scrollWidth - innerWidth));
} };
