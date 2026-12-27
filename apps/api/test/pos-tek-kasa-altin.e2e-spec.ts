/**
 * Tek kasalı bir günün altın karşılaştırması. Beklenen değerler, kasa ile gün
 * ayrılmadan önceki kodda (c97d978d: gece yarısı, günler arası tahsilat, ödeme dökümü
 * ve beyan alınmayan yöntem kuralları içinde) aynı senaryo çalıştırılarak
 * `fixtures/pos-tek-kasa-altin.json` dosyasına yazıldı. Kapanış yanıtı, finans
 * kapanışı, kalemleri, Z kaydı ve panel tutarları kuruşu kuruşuna aynı kalmalıdır.
 *
 * ALTIN_YAZ=1 dosyayı yeniden yazar; yalnız eski kodla kullanılır.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaults } from '../src/pos/delivery/settings';
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180000);

const FILE = join(__dirname, 'fixtures', 'pos-tek-kasa-altin.json');
/** Kimlik ve zaman her çalıştırmada değişir; yerine işaret konur. `known`: yerine adı yazılan değerler. */
function mask(value: unknown, known: [string, string][]) {
  let text = JSON.stringify(value);
  for (const [from, to] of known) text = text.split(from).join(to);
  return JSON.parse(text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'kimlik')
    // Rapordaki personel sırası rastgele üyelik kimliğine göredir.
    .replace(/"cashierIndex":\d+/g, '"cashierIndex":"sıra"')
    .replace(/\d{4}-\d\d-\d\d(T[\d:.]+Z?)?/g, 'zaman')
    .replace(/\d\d\.\d\d\.\d{4}( \d\d:\d\d)?/g, 'zaman'));
}

describe('tek kasalı gün', () => {
  let k: Pos5;
  beforeAll(async () => { k = await pos5Setup('Altın gün', ['FINANCE'], false); });
  afterAll(async () => k?.close());

  it('kapanış, kalemler, Z kaydı ve yanıt önceki kodla aynıdır', async () => {
    const { kit, A, M, W, items, methods, db } = k;
    const panel = kit.api(A);
    const biz = { businessId: A.businessId };
    await panel.post('/pos/printers').send({ branchId: A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
    await panel.put('/pos/ops/policy').send({ ...biz, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    await panel.patch('/pos/payment-methods/' + methods.card.id).send({ allowTip: true }).expect(200);
    const pay = async (t: any, method: { id: string }, extra: object = {}) => (await kit.cmd(M(), t, { type: 'PAY', paymentMethodId: method.id, ...extra })).ticket;

    // Kasa açılmadan alınan kart.
    await pay(await k.ticketWith(M(), [[items.kebap, 1]]), methods.card);
    const till = (await M().get('/pos/day-end').expect(200)).body;
    const url = '/pos/drawers/' + till.id;
    const sessionId = (await M().post(url + '/open').send({ opening: 50000 }).expect(200)).body.id;

    const cash = await pay(await k.ticketWith(W(), [[items.kebap, 1], [items.cay, 1]]), methods.cash, { tendered: 40000 });
    const tipped = await pay(await k.ticketWith(M(), [[items.tatli, 1]]), methods.card, { tip: 500 });
    let split = await k.ticketWith(M(), [[items.buyuk, 1]]);
    split = await pay(split, methods.cash, { mode: 'AMOUNT', amount: 40000 });
    await pay(split, methods.card);
    const served = (await kit.cmd(M(), await k.ticketWith(M(), [[items.kebap, 1]]), { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    expect(served.total).toBe(33000);
    await pay(served, methods.mobile);
    const cheap = (await kit.cmd(M(), await k.ticketWith(M(), [[items.kebap, 1]]), { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    await pay(cheap, methods.meal, { externalCardConfirmed: true, amount: 27000 });
    await pay(await k.ticketWith(M(), [[items.tatli, 1]]), methods.unpaid, { reason: 'İşletme hesabı' });
    // Silinen ödeme sayılmaz.
    let wrong = await k.ticketWith(M(), [[items.cay, 2]]);
    wrong = await pay(wrong, methods.cash, { mode: 'AMOUNT', amount: 1000 });
    wrong = (await kit.cmd(M(), wrong, { type: 'PAYMENT_VOID', paymentId: wrong.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
    await pay(wrong, methods.cash);
    // Nakit kısmi, kart tam iade.
    const tea = cash.lines.find((l: any) => l.menuItemId === items.cay);
    await kit.cmd(M(), cash, { type: 'REFUND', lines: [{ lineId: tea.id }], reason: 'Ürün hatalı' });
    await kit.cmd(M(), tipped, { type: 'REFUND', reason: 'Hatalı tahsilat' });

    const party = (await M().post('/pos/accounts').send({ name: 'Örnek cari' }).expect(200)).body;
    await M().post('/pos/accounts/' + party.id + '/collect').send({ amount: 3000, method: 'CASH' }).expect(200);
    await M().post('/pos/accounts/' + party.id + '/collect').send({ amount: 30000, method: 'CARD' }).expect(200);
    // Cari bakiyesiyle ödeme.
    await pay(await k.ticketWith(M(), [[items.kebap, 1]]), (await panel.get('/pos/payment-methods').query(biz).expect(200)).body.methods.find((m: any) => m.kind === 'ACCOUNT')
      ?? (await panel.post('/pos/payment-methods').send({ ...biz, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body, { partyId: party.id });

    // Satış ekranından ve panelden kasa gideri.
    const categoryId = till.categories[0]?.id ?? (await M().get('/pos/day-end').expect(200)).body.categories[0].id;
    await M().post(url + '/expenses').send({ description: 'Sarf', categoryId, amount: 500 }).expect(200);
    await panel.post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: till.day, amount: 1200, paymentMethod: 'CASH_REGISTER', description: 'Pazar' }).expect(201);
    for (const [kind, amount] of [['IN', 1000], ['OUT', 700], ['DROP', 20000]]) await M().post(url + '/movements').send({ kind, amount, reason: 'Gün içi' }).expect(200);

    // Paket: kuryenin nakdi ve çevrimiçi ödenmiş gel-al.
    const root = '/pos/terminal/delivery', side = '/pos/delivery/' + A.branchId;
    await panel.post(side + '/settings').send({ ...defaults.branch, assign: true, couriers: [k.manager.membershipId] }).expect(201);
    const post = async (path: string, data: object) => (await M().post(root + path).send(data).expect(201)).body;
    const customer = { name: 'Deneme müşteri', kind: 'Bireysel', phone: '05000000000', address: 'Örnek adres', note: '' };
    await post('/customer', customer);
    const [person] = await post('/customers', { query: customer.phone });
    const shift = await post('/shift/open', { membershipId: k.manager.membershipId });
    const order = (extra: object) => post('/orders', { clientOpId: randomUUID(), items: [{ menuItemId: items.tatli, quantity: 1 }], ...extra });
    const home = await order({ orderType: 'DELIVERY', paymentChannel: 'CASH', customerId: person.id, addressId: person.addresses[0].id });
    const act = (id: string, action: string, extra: object = {}) => post('/orders/' + id, { action, ...extra });
    await act(home.id, 'approve', { minutes: 15 }); await act(home.id, 'prepared'); await act(home.id, 'call', { shiftId: shift.id });
    await act(home.id, 'handover'); await act(home.id, 'deliver');
    await post('/shift/close', { membershipId: k.manager.membershipId });
    const away = await order({ orderType: 'TAKEAWAY', paymentChannel: 'CARD' });
    await act(away.id, 'approve', { minutes: 15 }); await act(away.id, 'prepared'); await act(away.id, 'deliver');

    const x = (await M().get('/pos/reports/x?scope=branch').expect(200)).body;
    const state = (await M().get('/pos/day-end').expect(200)).body;
    const response = (await M().post(url + '/close').send({ sessionId, denominations: [{ value: 20000, count: 5 }, { value: 1000, count: 3 }],
      banks: [{ name: 'Garanti', amount: 90000 }, { name: 'Akbank', amount: 30000 }], mobile: 33000, carryOver: 50000, reason: 'Sayım farkı', print: true }).expect(200)).body;

    const one = async (sql: string) => (await db.query(sql, [A.branchId])).rows;
    const closing = await one('SELECT * FROM cash_closings WHERE branch_id = $1');
    const lines = await one(`SELECT l.* FROM cash_closing_lines l JOIN cash_closings c ON c.id = l.closing_id WHERE c.branch_id = $1 ORDER BY l.sort_order, l.name`);
    // `part` eski kodda yoktu: bir kez kapanan günde hep 1'dir.
    const day = (await one('SELECT * FROM pos_day_closes WHERE branch_id = $1')).map(({ part, ...row }) => { expect(part).toBe(1); return row; });
    const session = await one(`SELECT business_date, cashier, opened_by, opening, counted, carry_over, closed_by, snapshot FROM pos_drawer_sessions WHERE branch_id = $1`);
    const form = (await panel.get('/finance/closings/form').query({ branchId: A.branchId, businessDate: state.day }).expect(200)).body.closing;
    const [pulse] = (await panel.get('/pos-admin/drawers').expect(200)).body;
    const { stats, ...detail } = (await panel.get('/pos-admin/drawers/' + A.branchId).expect(200)).body;
    const again = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, k.manager.membershipId, '8642'));
    const after = (await again.get('/pos/day-end').expect(200)).body;
    // Saat dilimleri çalışma anına bağlıdır, süre alanları ölçülmez.
    for (const s of [x, stats]) for (const key of ['hours', 'coverHours', 'seating']) delete s[key];
    const print = await one('SELECT document FROM pos_print_jobs WHERE branch_id = $1 ORDER BY created_at');
    const actual = mask({ closing, lines, day, session, response, form, x, stats, detail, print,
      pulse: { alerts: pulse.alerts, diff: pulse.diff, channels: pulse.channels, z: pulse.z, closing: pulse.closing, total: pulse.total },
      before: { control: state.control, expenses: state.expenses, suggested: state.suggested, closed: state.closed, timeline: state.timeline.map((r: any) => [r.kind, r.amount]) },
      after: { session: after.session, closed: after.closed, suggested: after.suggested, expenses: after.expenses, timeline: after.timeline.map((r: any) => [r.kind, r.amount]) } },
      [...lines.map((l: any): [string, string] => [l.line_id, 'kalem ' + l.name]), [state.day + 'T00:00:00.000Z', 'iş günü'], [state.day + '"', 'iş günü"']]);

    if (process.env.ALTIN_YAZ === '1') return writeFileSync(FILE, JSON.stringify(actual, null, 1) + '\n');
    const golden = JSON.parse(readFileSync(FILE, 'utf8'));
    expect(golden.response.totalDiff).not.toBe(0);
    // Kayıtlar birebir; yanıtlarda yalnız yeni alan eklenebilir, eski alanların hepsi aynı kalır.
    for (const key of ['closing', 'lines', 'day', 'session', 'form', 'x', 'stats', 'print', 'pulse', 'before', 'after']) expect({ [key]: actual[key] }).toEqual({ [key]: golden[key] });
    expect(actual.response).toMatchObject(golden.response);
    expect(actual.detail).toMatchObject(golden.detail);
  });
});
