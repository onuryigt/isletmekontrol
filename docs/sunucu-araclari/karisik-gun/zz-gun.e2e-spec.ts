import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { istDay, Pos5, pos5Setup } from './pos5-kit';
jest.setTimeout(900_000);
const SEED = Number(process.env.TOHUM ?? 1);
let x = SEED * 2654435761 >>> 0;
const rnd = () => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(a: T[]) => a[int(0, a.length - 1)];
describe('karışık gün', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Karışık Gün', ['FINANCE', 'SALES', 'STOCK']); });
  afterAll(() => k?.close());
  it('üretir ve raporları döker', async () => {
    const api = () => k.kit.api(k.A); const b = { businessId: k.A.businessId };
    const post = (u: string, body: object) => api().post(u).send({ ...b, ...body }).expect(201).then((r) => r.body);
    const extra = (await post('/pos/option-groups', { name: 'Ek', minSelect: 0, maxSelect: 2, options: [{ name: 'Peynir', priceDelta: 1_533 }, { name: 'Sos', priceDelta: 0 }, { name: 'Acı', priceDelta: 777 }] }));
    const g = (await api().get('/pos/option-groups').query(b).expect(200)).body.groups.find((q: any) => q.id === extra.id);
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [g.id] }).expect(200);
    const bira = (await post('/pos/menu/items', { name: 'Yirmilik', price: 7_777, taxRateBp: 2000 })).id;
    const birli = (await post('/pos/menu/items', { name: 'Birlik', price: 3_333, taxRateBp: 100 })).id;
    const slot = (await post('/pos/set-slots', { name: 'Ana', minSelect: 1, maxSelect: 1, items: [{ menuItemId: k.items.kebap }, { menuItemId: bira }] })).id;
    const slot2 = (await post('/pos/set-slots', { name: 'İçecek', minSelect: 1, maxSelect: 1, items: [{ menuItemId: k.items.cay }, { menuItemId: birli }] })).id;
    const menu = (await post('/pos/menu/items', { name: 'Karma menü', price: 33_333, taxRateBp: 1000, kind: 'SET' })).id;
    await api().put(`/pos/menu/items/${menu}/set-slots`).send({ slots: [{ slotId: slot }, { slotId: slot2 }] }).expect(200);
    
    const till = (await api().post(`/pos-admin/drawers/${k.A.branchId}/tills`).send({ name: 'Bahçe kasası' }).expect(201)).body;
    const dev = await k.kit.pairedTerminal(k.A, k.A.branchId, 'Bahçe'); await api().patch('/pos/terminals/' + dev.id).send({ drawerId: till.id }).expect(200);
    const G = k.kit.terminal(dev.deviceToken, await k.kit.login(dev.deviceToken, k.manager.membershipId, '8642')); const main = k.M(); let cur = main;
    const M = () => cur; const drawers = { main: (await main.get('/pos/day-end').expect(200)).body.id, side: till.id };
    const side = (await G.post(`/pos/drawers/${till.id}/open`).send({ opening: 0 }).expect(200)).body;
    await k.putSettings({ tipsEnabled: true, customItems: true });
    await api().put('/pos-admin/currency-rates').send({ ...b, rates: [{ code: 'EUR', rate: 44 }, { code: 'USD', rate: 40.5 }] }).expect(200);
    await api().put('/pos/ops/policy').send({ ...b, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN', 'TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const account = (await post('/pos/payment-methods', { kind: 'ACCOUNT', name: 'Cari' })).id;
    const parties: string[] = [];
    for (const name of ['Bir', 'İki']) { const id = (await M().post('/pos/accounts').send({ name }).expect(200)).body.id; parties.push(id); await k.db.query('UPDATE ledger_parties SET allow_negative=true WHERE id=$1', [id]); }
    const collected: any[] = [];
    await api().put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    const points = (await post('/pos/payment-methods', { kind: 'LOYALTY', name: 'Sadakat' })).id;
    await api().put('/loyalty/program').send({ ...b, type: 'POINTS', name: 'Puan', active: true, earnRateBp: 700 }).expect(200);
    const members = ['05321112233', '05321112244'];
    for (const phone of members) { const m = await post('/loyalty/members', { name: 'Üye ' + phone.slice(-2), phone, consent: true }); await api().post(`/loyalty/members/${m.id}/adjust`).send({ points: 40_000, note: 'açılış' }).expect(201); }
    const grp = (await api().post('/finance/gift-cards/groups').send({ ...b, name: 'Hediye' }).expect(201)).body; const gift = grp.paymentMethod.id;
    const { batchId } = (await api().post('/finance/gift-cards/cards/generate').send({ requestId: randomUUID(), groupId: grp.id, count: 3, amount: 150_000 }).expect(201)).body;
    const cards = (await api().get('/finance/gift-cards/cards').query({ ...b, batchId }).expect(200)).body.items as any[]; const loads: any[] = [];
    const root = '/pos/terminal/delivery'; const packets: any[] = [];
    await M().post(root + '/customer').send({ name: 'Paket Müşteri', kind: 'Bireysel', phone: '05000000000', address: 'Örnek adres' }).expect(201);
    const [who] = (await M().post(root + '/customers').send({ query: '05000000000' }).expect(201)).body;
    const log: any[] = []; const red: Record<string, number> = {};
    const cmd = async (t: any, body: any) => {
      const r = await M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
      if (r.status !== 200) { const key = `${body.type} ${r.body.code ?? r.body.message}`; red[key] = (red[key] ?? 0) + 1; return t; }
      log.push({ t: t.id, ...body });
      if (body.type === 'REFUND') refunds.push({ t: t.id, body: r.body });
      return r.body.ticket ?? t;
    };
    const refunds: any[] = []; const restored: any[] = [];
    const ids: string[] = [];
    for (let n = 0; n < Number(process.env.ADET ?? 40); n++) {
      cur = rnd() < 0.35 ? G : main;
      if (rnd() < 0.2) {
        const kind = pick(['TAKEAWAY', 'DELIVERY']); const paymentChannel = pick(['CASH', 'CASH', 'CARD']);
        const items = Array.from({ length: int(1, 3) }, () => ({ menuItemId: pick([k.items.cay, k.items.tatli, bira, birli]), quantity: int(1, 3) }));
        const r = await M().post(root + '/orders').send({ clientOpId: randomUUID(), items, orderType: kind, paymentChannel, ...(kind === 'DELIVERY' ? { customerId: who.id, addressId: who.addresses[0].id } : {}) });
        if (r.status !== 201) { red[`PAKET ${paymentChannel} ${r.body.code ?? r.body.message}`] = 1; continue; }
        const row: any = { kind, paymentChannel, steps: [] }; packets.push(row); row.ticketId = r.body.ticketId; ids.push(row.ticketId);
        for (const action of rnd() < 0.15 ? ['approve', 'cancel'] : kind === 'TAKEAWAY' ? ['approve', 'prepared', 'deliver'] : ['approve', 'prepared', 'handover', 'deliver']) { const a = await M().post(`${root}/orders/${r.body.id}`).send({ action, ...(action === 'cancel' ? { reason: 'Müşteri vazgeçti' } : {}) }); row.steps.push([action, a.status, a.body.code ?? a.body.message]); }
        continue;
      }
      let t = (await M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket; ids.push(t.id);
      for (let i = int(1, 5); i > 0; i--) {
        const m = pick([k.items.cay, k.items.kebap, k.items.kebap, k.items.tatli, bira, birli, menu, menu]);
        const options = m === k.items.kebap ? g.options.filter(() => rnd() < 0.4).slice(0, 2).map((o: any) => ({ optionId: o.id })) : undefined;
        t = await cmd(t, { type: 'ADD_ITEM', menuItemId: m, quantity: int(1, 4), ...(options ? { options } : {}), ...(m === menu ? { components: [rnd() < 0.5 ? { slotId: slot, menuItemId: k.items.kebap, options: g.options.filter(() => rnd() < 0.4).slice(0, 2).map((o: any) => ({ optionId: o.id })) } : { slotId: slot, menuItemId: bira }, { slotId: slot2, menuItemId: pick([k.items.cay, birli]) }] } : {}) });
      }
      if (rnd() < 0.2) t = await cmd(t, { type: 'ADD_ITEM', customItem: { name: pick(['Özel tabak', 'Pasta kesim']), price: int(100, 20_000), taxRateBp: pick([100, 1000, 2000]) }, quantity: int(1, 2) });
      if (rnd() < 0.5) t = (await M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
      const live = () => t.lines.filter((l: any) => !l.removed && !l.removedAt && !l.treat);
      if (rnd() < 0.3) t = await cmd(t, { type: 'DISCOUNT', lineId: pick(live() as any[]).id, discountType: 'PERCENT', discountValue: pick([333, 1000, 5000]), reason: 'Sadık müşteri' });
      if (rnd() < 0.3) t = await cmd(t, { type: 'DISCOUNT', ...pick([{ discountType: 'PERCENT', discountValue: 1250 }, { discountType: 'AMOUNT', discountValue: 1_111 }]), reason: 'Sadık müşteri' });
      if (rnd() < 0.25 && live().length > 1) t = await cmd(t, { type: 'TREAT', lineId: pick(live() as any[]).id, quantity: 1, reason: 'Sadık müşteri' });
      if (rnd() < 0.2 && live().length > 1) t = await cmd(t, { type: 'WASTE_LINE', lineId: pick(live() as any[]).id, reason: 'Kırılma ya da dökülme' });
      if (rnd() < 0.2 && live().length > 1) t = await cmd(t, { type: 'VOID_LINE', lineId: pick(live() as any[]).id, quantity: 1, reason: 'Yanlış giriş' });
      const member = rnd() < 0.4; if (member) t = await cmd(t, { type: 'SET_CUSTOMER', customer: pick(members) });
      if (rnd() < 0.3) t = await cmd(t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' });
      if (rnd() < 0.2) { const c: any = { amount: int(500, 9_000), method: pick(['EFT', 'PAID_TO_ACCOUNT', 'OTHER']) }; const pid = pick(parties); const r = await api().post(`/pos-admin/branches/${k.A.branchId}/accounts/${pid}/collect`).send({ clientRequestId: randomUUID(), ...c }); if (r.status === 200 || r.status === 201) { collected.push({ ...c, panel: true, entry: r.body }); if (rnd() < 0.3) { const e = r.body.entry?.id ?? r.body.entryId ?? r.body.id; const v = await api().post(`/pos-admin/branches/${k.A.branchId}/accounts/${pid}/collections/${e}/reverse`).send({ reason: 'deneme' }); if (v.status < 300) collected[collected.length - 1].reversed = true; else red[`PANELREV ${v.status} ${v.body.code ?? JSON.stringify(v.body.message)}`] = 1; } } else red[`PANELCOL ${r.status} ${r.body.code ?? JSON.stringify(r.body.message)}`] = 1; }
      if (rnd() < 0.15) { const c = { amount: int(500, 9_000), method: pick(['CASH', 'CASH', 'EFT']) }; const r = await M().post(`/pos/accounts/${pick(parties)}/collect`).send({ clientRequestId: randomUUID(), ...c }); if (r.status === 200) collected.push(c); else red[`COLLECT ${r.body.code ?? r.body.message}`] = 1; }
      if (rnd() < 0.3) { const c = { clientRequestId: randomUUID(), amount: int(500, 20_000), method: pick(['CASH', 'CASH', 'CARD']) }; const one = pick(cards); const r = await M().post(`/pos/gift-cards/${one.id}/load`).send(c);
        if (r.status !== 200 && r.status !== 201) red[`LOAD ${r.body.code ?? r.body.message}`] = 1; else { const again = await M().post(`/pos/gift-cards/${cards.find((q: any) => q.id !== one.id).id}/load`).send(c); if (again.status < 300) red['LOAD tekrar başka kartta kabul'] = 1; const back = rnd() < 0.25 ? await M().post(`/pos/gift-cards/loads/${c.clientRequestId}/reverse`).send({ reason: 'Yanlış tutar' }) : null; if (back && back.status >= 300) red[`LOADREV ${back.body.code ?? back.body.message}`] = 1; const undone = !!back && back.status < 300; loads.push({ ...c, undone }); if (!undone) collected.push(c); } }
      if (rnd() < 0.05) { t = await cmd(t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }); continue; }
      const card = (id: string) => (id === k.methods.meal.id ? { externalCardConfirmed: true } : id === account ? { partyId: pick(parties) } : id === gift ? { giftCardNumber: pick(cards).number } : {});
      const methods = [k.methods.cash.id, k.methods.cash.id, k.methods.card.id, k.methods.meal.id, account, gift, gift, ...(member ? [points, points] : [])];
      const pay = async () => {
        if (rnd() < 0.2) { t = (await M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket; cur = cur === G ? main : G; }
        if (rnd() < 0.2 && t.status === 'OPEN') { const [code, rate] = pick([['EUR', 44], ['USD', 40.5]] as [string, number][]); t = await cmd(t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'FULL', foreign: { code, amount: int(1, 12) * 500, rate } }); }
        if (rnd() < 0.35 && t.remaining > 2_000) { const m = pick(methods); t = await cmd(t, { type: 'PAY', paymentMethodId: m, ...card(m), mode: 'AMOUNT', amount: int(500, t.remaining - 500) }); }
        if (rnd() < 0.35 && t.status === 'OPEN' && t.payments?.length) t = await cmd(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış tutar' });
        if (rnd() < 0.5 && t.status === 'OPEN') { const gone = (t.payments ?? []).find((p: any) => p.voidedAt || p.status === 'VOIDED'); if (gone) { const before = t.remaining; const v = t.version; t = await cmd(t, { type: 'PAYMENT_RESTORE', paymentId: gone.id }); if (t.version !== v) restored.push({ kind: gone.kind, amount: gone.amount, before, after: t.remaining, foreign: gone.foreign ?? null }); } }
        if (t.status === 'OPEN') { const m = pick(methods); t = await cmd(t, { type: 'PAY', ...(rnd() < 0.08 && !t.paidTotal ? { paymentMethodId: k.methods.unpaid.id, reason: 'Personel yemeği' } : { paymentMethodId: m, ...card(m), ...(m === k.methods.meal.id ? { amount: t.remaining } : {}), ...(m === k.methods.card.id && rnd() < 0.4 ? { tip: 555 } : {}) }) }); }
      };
      await pay();
      if (t.status === 'OPEN') t = await cmd(t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'FULL' });
      if (t.status !== 'OPEN' && rnd() < 0.12) { const r = await cmd(t, { type: 'REOPEN', reason: 'Ürün eklenecek' }); if (r !== t) { t = r; t = await cmd(t, { type: 'ADD_ITEM', menuItemId: k.items.tatli, quantity: 1 }); await pay(); if (t.status === 'OPEN') t = await cmd(t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'FULL' }); } }
      if (t.status !== 'OPEN' && rnd() < 0.3) {
        const lines = live() as any[];
        const body = rnd() < 0.3 ? {} : { lines: [pick(lines)].map((l) => ({ lineId: l.id, quantity: 1 })) };
        await cmd(t, { type: 'REFUND', reason: 'Ürün hatalı', ...body });
        if (rnd() < 0.4) await cmd((await M().get(`/pos/tickets/${t.id}`).expect(200)).body, { type: 'REFUND', reason: 'Ürün hatalı' });
      }
    }
    const tickets = await Promise.all([]); const T: any[] = [];
    for (const id of ids) T.push((await M().get(`/pos/tickets/${id}`).expect(200)).body);
    const day = istDay(0); const q = { ...b, from: day, to: day, branchId: k.A.branchId };
    const out: any = { seed: SEED, red, log, T, refunds, api: {} };
    for (const [n, u, qq] of [
      ['x', '/pos/reports/x?scope=branch', {}], ['summary', '/sales/summary', q], ['breakdown', '/sales/breakdown', { ...q, by: 'payment' }], ['daily', '/finance/reports/daily', q], ['dailyDay', '/finance/reports/daily/day', { ...q, date: day }], ['vat', '/finance/vat-report', q], ['profit', '/finance/reports/profit', q], ['form', '/finance/closings/form', { ...q, date: day }],
      ['branches', '/sales-reports/branches', q], ['items', '/sales-reports/items', q], ['sell', '/sales-reports/sell-counts', q], ['matrix', '/sales-reports/matrix', q], ['channels', '/sales-reports/channels', q], ['treats', '/sales-reports/treats', q], ['ledger', '/sales-reports/ledger', q], ['ledgerDay', '/sales-reports/ledger-day', { ...q, date: day }], ['options', '/sales-reports/option-sales', q], ['daysSide', '/sales-reports/days-side', q], ['opts', '/sales-reports/options', q],
    ] as [string, string, object][]) {
      const r = u.startsWith('/pos/reports') ? await M().get(u) : await api().get(u).query(qq);
      out.api[n] = { s: r.status, b: r.body };
    }
    out.restored = restored; out.loads = loads; out.gift = (await k.db.query(`SELECT c.id, c.balance, (SELECT COALESCE(SUM(amount),0)::int FROM pos_gift_card_entries e WHERE e.card_id = c.id) AS entries FROM pos_gift_cards c`)).rows;
    out.giftEntries = (await k.db.query('SELECT kind, amount FROM pos_gift_card_entries')).rows; out.giftParty = (await k.db.query('SELECT COALESCE(SUM(amount),0)::int AS s FROM pos_account_entries a JOIN pos_gift_card_groups g ON g.party_id = a.party_id WHERE a.reversed_at IS NULL')).rows[0].s; out.giftMethod = gift; out.packets = packets; out.points = (await k.db.query('SELECT t.kind, t.points, t.reversed_at, t.member_id, t.sale_id, s.type, s.total FROM loyalty_transactions t LEFT JOIN sales s ON s.id = t.sale_id')).rows; out.members = (await k.db.query('SELECT * FROM loyalty_members')).rows;
    out.collected = collected; out.day = (await M().get('/pos/day-end').expect(200)).body;
    out.balances = (await k.db.query('SELECT party_id, sum(amount)::int AS b FROM pos_account_entries WHERE reversed_at IS NULL GROUP BY 1')).rows; out.parties = (await k.db.query('SELECT id, name FROM ledger_parties WHERE id = ANY($1)', [parties])).rows;
    out.sales = (await k.db.query('SELECT * FROM sales WHERE branch_id = $1', [k.A.branchId])).rows;
    out.items = (await k.db.query('SELECT i.* FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.branch_id = $1', [k.A.branchId])).rows;
    out.pays = (await k.db.query('SELECT p.*, s.type AS stype, s.status AS sstatus FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE s.branch_id = $1', [k.A.branchId])).rows;
    out.drawers = drawers;
    out.tp = (await k.db.query('SELECT p.*, t.id AS tid FROM pos_ticket_payments p JOIN pos_tickets t ON t.id = p.ticket_id WHERE t.branch_id = $1', [k.A.branchId])).rows;
    out.rf = (await k.db.query('SELECT * FROM pos_refunds WHERE branch_id = $1', [k.A.branchId])).rows;
    out.ae = (await k.db.query('SELECT * FROM pos_account_entries')).rows; out.mv = (await k.db.query('SELECT * FROM pos_cash_movements WHERE branch_id = $1', [k.A.branchId])).rows;
    const foreign = async (t: any) => ((await t.get('/pos/day-end').expect(200)).body.foreignCurrencies ?? []).map((code: string) => ({ code, amount: 0 }));
    const c1 = await G.post(`/pos/drawers/${till.id}/close`).send({ sessionId: side.id, cash: 0, banks: [], mobile: 0, carryOver: 0, endDay: false, reason: 'deneme', foreign: await foreign(G) }); out.side = { s: c1.status, b: c1.body };
    const c2 = await main.post('/pos/day-end').send({ sessionId: (await main.get('/pos/day-end').expect(200)).body.session?.id, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'deneme', foreign: await foreign(main) }); out.close = { s: c2.status, b: c2.body };
    writeFileSync(`${process.env.CIKTI}/gun-${SEED}.json`, JSON.stringify(out));
    void tickets;
  });
});
