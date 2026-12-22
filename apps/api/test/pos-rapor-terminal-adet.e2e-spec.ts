/**
 * X raporu: seçenek ürün adedine girmez, iade yapan terminalin raporundadır.
 * Terminallerin toplamı her zaman şubenin toplamıdır.
 */
import { Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180000);

describe('X raporunda ürün adedi ve terminal süzgeci', () => {
  let k: Pos5;
  let latte: string;
  let yulaf: string;
  let T: ReturnType<Pos5['M']>;
  const terminal: Record<string, string> = {};
  const read = async (query = '') => (await k.M().get('/pos/reports/x?scope=branch' + query).expect(200)).body;
  const card = (r: any, label: string) => r.cards.find((c: any) => c.label === label).value;
  const pay = (t: any, by = k.M()) => k.kit.cmd(by, t, { type: 'PAY', paymentMethodId: k.methods.card.id }).then(r => r.ticket);
  const refund = (t: any, by: ReturnType<Pos5['M']>) => k.kit.cmd(by, t, { type: 'REFUND', reason: 'Hatalı tahsilat' });

  beforeAll(async () => {
    k = await pos5Setup('Terminal adet');
    const { A } = k, api = k.kit.api(A), { businessId } = A;
    const make = async (path: string, data: object) => (await api.post(path).send({ businessId, ...data }).expect(201)).body.id as string;
    const kahve = await make('/pos/menu/categories', { name: 'Kahve' });
    latte = await make('/pos/menu/items', { name: 'Latte', price: 9000, taxRateBp: 1000, menuCategoryId: kahve });
    await make('/pos/option-groups', { name: 'Süt', minSelect: 0, maxSelect: 1, options: [{ name: 'Yulaf sütü', priceDelta: 1000 }] });
    const groups = (await api.get('/pos/option-groups').query({ businessId }).expect(200)).body;
    const [group] = groups.items ?? groups.groups ?? groups;
    yulaf = group.options[0].id;
    await api.put(`/pos/menu/items/${latte}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    await api.post('/pos/printers').send({ branchId: A.branchId, name: 'Kasa', connection: 'CLOUD', isDefault: true }).expect(201);
    const bar = await k.kit.pairedTerminal(A, A.branchId, 'Bar');
    T = k.kit.terminal(bar.deviceToken, await k.kit.login(bar.deviceToken, k.manager.membershipId, '8642'));
    for (const r of (await k.db.query('SELECT id, name FROM pos_terminals WHERE branch_id = $1', [A.branchId])).rows) terminal[r.name] = r.id;
  });
  afterAll(async () => k?.close());

  it('seçenek kart, kategori, personel ve fişte adede girmez, tutarı girer', async () => {
    let t = await k.ticketWith(k.M(), [[k.items.cay, 2]], false);
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: latte, quantity: 3, options: [{ optionId: yulaf, quantity: 1 }] })).ticket;
    t = await pay(t);
    expect(t.total).toBe(34000);
    const r = await read('&print=yes');
    expect(r.products.pieces).toBe(5);
    expect(card(r, 'Ürün adedi')).toBe(5);
    expect(card(r, 'Ürün tutarı')).toBe(34000);
    expect(r.categories).toEqual([
      expect.objectContaining({ name: 'Kategorisiz', quantity: 2, total: 4000 }), expect.objectContaining({ name: 'Kahve', quantity: 3, total: 30000 }),
    ]);
    expect(r.staffDetail).toEqual([expect.objectContaining({ items: 5, perReceipt: 5, total: 34000 })]);
    const [{ document }] = (await k.db.query('SELECT document FROM pos_print_jobs WHERE id = $1', [r.job.id])).rows;
    const out = document.lines.map((l: any) => l.text ?? '').join('\n');
    expect(out).toMatch(/^Ürün adedi +5$/m);
    expect(out).toMatch(/^Kahve +%\d+ +3 +300,00$/m);
  });

  it('iade, fişi kapatan değil iadeyi yapan terminaldedir; terminaller şubeye eşittir', async () => {
    const before = await read();
    // Dünkü Bar fişi bugün Bar'da, bugünkü Kasa fişi yine Bar'da iade edilir.
    const old = await pay(await k.ticketWith(T, [[k.items.kebap, 1]], false), T);
    await k.db.query(`UPDATE pos_tickets SET closed_at = closed_at - interval '1 day' WHERE id = $1`, [old.id]);
    await k.db.query(`UPDATE sales SET sold_at = sold_at - interval '1 day' WHERE external_id = $1`, [old.id]);
    await refund(old, T);
    const today = await pay(await k.ticketWith(k.M(), [[k.items.tatli, 1]], false));
    await k.M().post(`/pos/tickets/${today.id}/unlock`);
    await refund(today, T);

    const [branch, till, bar] = [await read(), await read('&terminalId=' + terminal.Kasa), await read('&terminalId=' + terminal.Bar)];
    expect(branch.revenue).toBe(before.revenue - 30000);
    expect(bar).toMatchObject({ revenue: -40000, products: { reconcile: { returned: 40000, revenue: -40000, difference: 0 } } });
    expect(till).toMatchObject({ revenue: before.revenue + 10000, products: { reconcile: { returned: 0, difference: 0 } } });
    expect(card(bar, 'İptal ve iade tutarı')).toBe(40000);
    const refunds = (r: any) => r.refunds.reduce((a: number, p: any) => a + p.amount, 0);
    for (const value of [(r: any) => r.revenue, (r: any) => r.receiptTotal, refunds, (r: any) => r.products.reconcile.returned, (r: any) => card(r, 'Ürün adedi'), (r: any) => card(r, 'İptal ve iade tutarı')]) {
      expect(value(till) + value(bar)).toBe(value(branch));
    }
    // Kişi süzgeciyle birlikte de aynı kural geçer.
    const mine = '&memberId=' + k.manager.membershipId;
    const own = [await read(mine), await read(mine + '&terminalId=' + terminal.Kasa), await read(mine + '&terminalId=' + terminal.Bar)];
    expect(own[1].revenue + own[2].revenue).toBe(own[0].revenue);
    // Panel aynı süzgeçle aynı ciroyu verir.
    const panel = (await k.kit.api(k.A).get('/pos-admin/drawers/' + k.A.branchId).query({ terminalId: terminal.Bar }).expect(200)).body.stats;
    expect(panel.revenue).toBe(-40000);
  });
});
