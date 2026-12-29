/** Adisyon indirimi eşleşmesi: rastgele adisyonlarda ekranın hesabı sunucunun yanıtıyla aynı mı? (adet, seçenek, ikram, kalem indirimi, kampanya, servis, üst sınır, kısmi ödeme) */
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { deviceToken, enterPin, pair } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx47', title: 'İndirim eşleşmesi, rastgele', timeoutMs: 280_000, async run(t) {
  const { ticketDiscountMatches: tek, categoryTicketMatches: kat, serviceChangeMatches: servis, inconsistentService: bozuk } = await import(process.env.TDC); let x = Number(process.env.TOHUM ?? 7); const r = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); const uye = await addMudur(api, branchId); const id = (n) => s.items[n].id ?? s.items[n];
  await api.get(`/pos/payment-methods?businessId=${businessId}`); const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [businessId]))[0].id;
  const politika = (tur, deger, oto) => api.put('/pos/ops/policy', { businessId, serviceChargeType: tur, serviceChargeValue: deger, serviceChargeAuto: oto, serviceChargeOrderTypes: ['DINE_IN', 'TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
  for (const [name, type, value, maxAmount] of [['Yüzde 7,5', 'PERCENT', 750], ['Yüzde 33', 'PERCENT', 3333], ['Tavanlı', 'PERCENT', 5000, 2550], ['Sabit', 'AMOUNT', 1725], ['Büyük sabit', 'AMOUNT', 90000], ['Hepsi', 'PERCENT', 10000]]) await api.post('/pos/ops/discounts', { businessId, name, type, value, scope: 'ANY', ...(maxAmount ? { maxAmount } : {}) });
  await api.post('/pos/ops/promotions', { businessId, name: 'Kahve kampanyası', effectType: 'PERCENT', effectValue: 1500, scope: 'LINE', itemIds: [id('Kahve')], stackable: true, active: true }).catch((e) => t.log('promo ' + e.message.slice(0, 400)));
  await api.post('/pos/ops/promotions', { businessId, name: 'Büyük sepet', effectType: 'AMOUNT', effectValue: 1111, scope: 'TICKET', minSubtotal: 20000, stackable: true, active: true }).catch((e) => t.log('promo2 ' + e.message.slice(0, 400)));
  const kid = async (ad) => (await sql('SELECT id FROM pos_menu_categories WHERE business_id=$1 AND name=$2', [businessId, ad]))[0].id;
  await api.post('/pos/ops/discounts', { businessId, name: 'İçecek 35', type: 'PERCENT', value: 0, scope: 'ANY', categoryRates: [{ categoryId: await kid('İçecekler'), value: 3500 }] });
  await api.post('/pos/ops/discounts', { businessId, name: 'Karma', type: 'PERCENT', value: 1000, scope: 'ANY', categoryRates: [{ categoryId: await kid('Yiyecekler'), value: 2750 }] });
  const { page } = await t.newDevice('A'); await page.goto('/kasa'); await pair(page, s.terminals[0].code).catch(() => {}); await enterPin(page, 'Mine Müdür', '8642'); const dev = await deviceToken(page); await page.close(); const k = terminalApi(dev, await terminalApi(dev).login(uye, '8642')); await k.ensureDrawer();
  const ops = await k.get('/pos/terminal/ops'); const inds = ops.discounts; const sebep = [ops.reasons?.DISCOUNT ?? []].flat().map((y) => y.name ?? y.label ?? y)[0]; t.log('sebep ' + sebep + ' ' + JSON.stringify(ops.reasons ?? null).slice(0, 200)); const menu = await k.get('/pos/menu/terminal'); const uyar = (v, d, once) => d.categoryRates?.length ? kat(menu, v, d, once) : tek(v, d, once); t.log('indirim ' + inds.map((d) => d.name).join(', ')); const urun = ['Çay', 'Kahve', 'Su', 'Tost', 'Simit']; let n = 0, kotu = 0, bakilan = 0, engel = 0; const say = {};
  for (let i = 0; i < Number(process.env.ADET ?? 120); i++) {
    if (i % 30 === 0) await politika(...[['PERCENT', 1000, true], ['NONE', 0, false], ['FIXED', 1500, true], ['PERCENT', 1250, false], ['PER_GUEST', 700, true]][(i / 30) % 5]).catch((e) => t.log('politika ' + e.message.slice(0, 200)));
    const { ticket } = await k.post('/pos/tickets', { clientOpId: crypto.randomUUID() }); let v = ticket; const iz = [];
    const cmd = async (b) => { try { const y = await k.cmd(v.id, { version: v.version, ...b }); v = y.ticket ?? v; iz.push(b.type); bakilan++; if (bozuk(v)) { engel++; if (engel < 6) t.log('BÜTÜN ÖDEMEYİ DURDURUR ' + iz + ' ' + JSON.stringify([v.total, v.subtotal, v.treatTotal, v.discountTotal, v.promoTotal, v.serviceCharge, v.serviceChargeTotal, v.guestCount, v.serviceChargeRemoved])); } return true; } catch (e) { say[b.type + ' ' + (e.message.match(/message[^:]*:\s*"([^"]*)/)?.[1] ?? e.message.slice(-90))] = (say[b.type + ' ' + (e.message.match(/message[^:]*:\s*"([^"]*)/)?.[1] ?? e.message.slice(-90))] ?? 0) + 1; return false; } };
    for (let j = 0; j <= r(4); j++) await cmd({ type: 'ADD_ITEM', menuItemId: id(urun[r(5)]), quantity: 1 + r(4), options: [] });
    if (r(3) === 0 && v.lines.length > 1) await cmd({ type: 'TREAT', lineId: v.lines[0].id, quantity: 1, reason: 'Sadık müşteri' });
    if (r(3) === 0) { const l = v.lines.find((y) => !y.treat); if (l) await cmd({ type: 'DISCOUNT', lineId: l.id, discountId: inds[r(5)].id }); }
    if (r(4) === 0) await cmd({ type: 'PAY', paymentMethodId: nakit, amount: 500, tendered: 500, mode: 'AMOUNT' });
    if (r(2)) await cmd({ type: 'SET_INFO', guestCount: 1 + r(5) });
    const sv = async (serviceCharge, ek = {}) => { const o = v; if (!(await cmd({ type: 'SERVICE_CHARGE', serviceCharge, ...ek }))) return; const u = servis(o, v, serviceCharge === 'REMOVE'); say['servis ' + serviceCharge + ' ' + u] = (say['servis ' + serviceCharge + ' ' + u] ?? 0) + 1; if (!u) { kotu++; if (kotu < 6) t.log('SERVİS UYUŞMADI ' + iz + JSON.stringify({ o: [o.total, o.serviceCharge, o.guestCount, o.paidTotal], v: [v.total, v.serviceCharge, v.serviceChargeTotal, v.guestCount, v.paidTotal] })); } };
    if (r(process.env.SERVIS ? 1 : 4) === 0) await sv('APPLY'); if (r(process.env.SERVIS ? 2 : 5) === 0) await sv('REMOVE', { reason: sebep });
    if (r(6) === 0) await politika('PERCENT', 500 + r(1000), true);
    const d = inds[r(inds.length)]; const once = v; if (!(await cmd({ type: 'DISCOUNT', discountId: d.id, ...(d.noteRequired ? { reasonNote: 'x' } : {}) }))) continue; n++; say['ok ' + d.name] = (say['ok ' + d.name] ?? 0) + 1;
    if (!uyar(v, d, once) || !uyar(v, d)) { kotu++; if (kotu < 6) t.log('UYUŞMADI ' + d.name + ' ' + iz + ' ' + JSON.stringify({ kisi: v.guestCount, eksik: v.needsGuestCount, servis: v.serviceCharge, once: once.serviceCharge,  total: v.total, sc: v.serviceChargeTotal, promo: v.promoTotal, treat: v.treatTotal, discount: v.discount, lines: v.lines.slice(0, 2).map((l) => [l.name, l.quantity, l.displayTotal, l.netTotal, l.promo?.amount, !!l.treat, l.discount?.name, l.discount?.amount, l.paidQuantity]) })); }
    if (inds.some((o) => o.id !== d.id && uyar(v, o))) t.log('YANLIŞ EŞLEŞME ' + d.name);
    // İndirimden sonra ikram, iptal ve yeni ürün: görünüm yine tutarlı kalmalı (indirimli satırın ikramı dahil).
    if (r(3) === 0) { const l = v.lines.filter((y) => !y.treat); if (l.length > 1) await cmd({ type: 'TREAT', lineId: l[r(l.length)].id, quantity: 1, reason: 'Sadık müşteri' }); }
    if (r(3) === 0 && v.lines.length > 1) await cmd({ type: 'VOID_LINE', lineId: v.lines[0].id, quantity: 1, reason: 'Yanlış giriş' });
    if (r(3) === 0) await cmd({ type: 'ADD_ITEM', menuItemId: id(urun[r(5)]), quantity: 1, options: [] });
  }
  t.log(`görünüm ${bakilan}, ödemeyi durduran ${engel}`); t.log(`denenen ${n}, uyuşmayan ${kotu}, redler ${JSON.stringify(say)}`); if (kotu) throw new Error('uyuşmayan ' + kotu);
} };
