/** #670: QR'da "Payımı hesapla" (indirim, ikram, servis, ortak ürün, kısmi ödeme) ve "Alerjim var" (kodlu, kodsuz, öneri, sepet). EN=390 DIL=ar|de YALNIZ=pay|alerji */
import { randomUUID } from 'node:crypto';
import { sleep, pair, enterPin, deviceToken } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
import { addMudur } from '../lib/mudur.mjs';
export default { name: 'zyx184', title: '#670 payım ve alerji', timeoutMs: 280_000, async run(t) {
  const O = process.env.OUT, EN = Number(process.env.EN ?? 390), Y = process.env.YALNIZ; const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner;
  const nakit = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods.find((m) => m.kind === 'CASH');
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false } }); await api.put('/modules/QR', { enabled: true }); await api.put('/modules/CHANNELS', { enabled: true });
  const id = (x) => s.items[x].id ?? s.items[x];
  const yaz = async (ad, body) => api.patch('/pos/menu/items/' + id(ad), body).catch((e) => t.log('ürün ' + ad + ' ' + e.message.slice(0, 200)));
  await yaz('Tost', { allergens: ['MILK', 'GLUTEN'], suggestedItemIds: [id('Simit'), id('Çay')] }); await yaz('Kahve', { allergens: ['MILK'] }); await yaz('Simit', { allergens: ['GLUTEN', 'SESAME'] });
  await api.post('/pos/menu/publish', { businessId }).catch(() => {});
  const { page: p } = await t.newDevice('K'); await pair(p, s.terminals[0].code).catch(() => {}); await enterPin(p, 'Selin Sorumlu', s.staff.lead.pin); await sleep(1200);
  const dev = await deviceToken(p); const k = terminalApi(dev, await terminalApi(dev).login(await addMudur(api, branchId), '8642')); await k.ensureDrawer();
  const d = await api.get(`/pos/delivery/${branchId}`); const { qr } = d.settings ?? d; await api.post(`/pos/delivery/${branchId}/menu`, { ...(qr ?? d.qr), published: true, orders: true, calls: true, showBill: true });
  const masa = (await sql(`select id from pos_tables where branch_id='${branchId}' order by name`))[2]; const url = (await api.get(`/pos/delivery/${branchId}`)).links.find((l) => JSON.stringify(l).includes(masa.id)).url;
  const A = (await k.post('/pos/tickets', { tableId: masa.id, clientOpId: randomUUID() })).ticket; const c = (b) => k.cmd(A.id, b).catch((e) => t.log(b.type + ' ' + e.message.slice(0, 200)));
  await c({ type: 'ADD_ITEM', menuItemId: id('Çay'), quantity: 3 }); await c({ type: 'ADD_ITEM', menuItemId: id('Tost'), quantity: 1 }); await c({ type: 'ADD_ITEM', menuItemId: id('Kahve'), quantity: 1 }); await c({ type: 'ADD_ITEM', menuItemId: id('Simit'), quantity: 1 });
  const { page: m } = await t.newDevice('M', { contextOptions: { viewport: { width: EN, height: 844 } } }); m.setDefaultTimeout(6000); m.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); let son; m.on('response', async (r) => { if (/qr\/bill$/.test(r.url())) son = await r.json().catch(() => null); });
  await m.goto('/menu#' + url.split('#')[1]); await sleep(2500); const metin = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const B = (n) => m.getByRole('button', { name: n });
  if (process.env.DIL) { const sel = m.locator('select').first(); t.log('dil seçici ' + await sel.count() + ' ' + (await sel.innerText().catch(() => '')).replace(/\s+/g, ' ')); await sel.selectOption(process.env.DIL).catch((e) => t.log(e.message.slice(0, 150))); await sleep(800); await m.screenshot({ path: `${O}-zyx184-${process.env.DIL}.png`, fullPage: true }); t.log((await metin(m.locator('main').last())).slice(0, 900)); await m.locator('details summary').last().click().catch(() => {}); await sleep(300); await m.locator('details input[type=checkbox]').first().click().catch((e) => t.log(e.message.slice(0, 90))); await m.locator('button[aria-expanded]').first().click(); await sleep(1500); await m.screenshot({ path: `${O}-zyx184-${process.env.DIL}-2.png`, fullPage: true }); const box = m.locator('section.card.stack').first(); await box.locator('button[aria-expanded]').first().click(); await sleep(400); await m.screenshot({ path: `${O}-zyx184-${process.env.DIL}-3.png`, fullPage: true }); t.log(await metin(box)); t.log('taşma ' + await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)); return; }
  if (Y !== 'alerji') {
    await B('Hesabım').click(); await sleep(1500); const kutu = m.getByRole('region', { name: 'Hesabım' });
    const oku = async (ad) => { const top = son?.lines?.reduce((a, l) => a + l.due, 0); t.log(`${ad}: satırlar ${JSON.stringify(son?.lines?.map((l) => [l.name, l.quantity, l.total, l.due]))} toplam ${son?.total} due ${top} ${top === son?.total ? 'TUTTU' : 'TUTMADI'} kalan ${son?.remaining}`); };
    await oku('ham'); await kutu.getByRole('button', { name: 'Payımı hesapla' }).click(); const pay = async () => (await metin(kutu.locator('[role=status]').filter({ hasText: 'Payınız' })));
    const art = (n) => kutu.getByRole('button', { name: 'Artır: ' + n, exact: true }); await art('Çay').click(); t.log('1 çay ' + await pay()); await kutu.getByRole('button', { name: 'Ortak: Tost' }).click(); t.log('ortak tost (2 kişi olur) ' + await pay() + ' kişi ' + await metin(kutu.locator('.row').filter({ hasText: /^Kişi sayısı/ }).first()));
    await kutu.getByRole('button', { name: 'Kişi sayısını artır' }).click(); t.log('3 kişi ' + await pay()); await m.screenshot({ path: `${O}-zyx184-pay.png`, fullPage: true });
    t.log('taşma ' + await m.evaluate(() => document.documentElement.scrollWidth - innerWidth) + ' küçük düğme ' + JSON.stringify(await kutu.locator('button').evaluateAll((x) => x.map((e) => { const r = e.getBoundingClientRect(); return [e.innerText, Math.round(r.width), Math.round(r.height)]; }).filter((r) => r[1] < 40 || r[2] < 40))));
    const [satir] = await sql('select id from pos_ticket_lines where ticket_id=$1 and name=$2', [A.id, 'Simit']); await c({ type: 'TREAT', lineId: satir?.id, quantity: 1, reason: 'Sadık müşteri' });
    await api.put('/pos/ops/policy', { businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, tipDistribution: 'TAKER' }).catch((e) => t.log('policy ' + e.message.slice(0, 200))); await c({ type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' });
    await c({ type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 777, reason: 'Sadık müşteri' }); await kutu.getByRole('button', { name: /^Yenile/ }).click(); await sleep(1500); await oku('ikram+servis+indirim'); t.log('seçim korundu mu ' + await pay()); await m.screenshot({ path: `${O}-zyx184-pay2.png`, fullPage: true });
    await c({ type: 'PAY', paymentMethodId: nakit.id, mode: 'AMOUNT', amount: 15000, tendered: 15000 }); await kutu.getByRole('button', { name: /^Yenile/ }).click(); await sleep(1500); await oku('150 TL ödendi'); for (const n of ['Çay', 'Çay', 'Kahve']) await art(n).click(); t.log('hepsi seçili ' + await pay());
    await B('Hesabım').click();
  }
  if (Y !== 'pay') {
    const menu = m.locator('main').last(); await m.getByText(/^Alerjim var/).click(); const g = m.getByRole('group', { name: 'Alerjim var' }); t.log('sorulan alerjenler: ' + await metin(g)); await m.screenshot({ path: `${O}-zyx184-alerji0.png`, fullPage: true });
    await g.getByRole('checkbox', { name: /Susam/ }).click(); await sleep(400); const kartlar = async () => m.locator('article').evaluateAll((x) => x.map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 150))); t.log('susam: ' + JSON.stringify(await kartlar(), null, 1)); await m.screenshot({ path: `${O}-zyx184-alerji1.png`, fullPage: true });
    const sepete = async (n) => { await B(n + ' · Sepete ekle').first().click(); await sleep(1500); }; if (process.env.SADE) return; await sepete('Tost'); const oner = m.getByRole('region', { name: /Yanına/ }); t.log('öneri: ' + (await oner.count() ? await metin(oner) : 'yok')); if (await oner.count()) { await oner.getByRole('button').first().click(); await sleep(1500); } const sepet = m.locator('section.basket'); t.log('sepet: ' + (await metin(sepet)).slice(0, 500)); await m.screenshot({ path: `${O}-zyx184-alerji2.png`, fullPage: true });
    await m.getByRole('checkbox', { name: /Süt/ }).click(); await sleep(400); t.log('süt de seçilince uyarı: ' + (await m.locator('[role=alert]').allInnerTexts()).join(' | '));
    await m.reload(); await sleep(2500); t.log('yenileyince seçim: ' + (await metin(menu.locator('details').last().locator('summary'))));
  }
} };
