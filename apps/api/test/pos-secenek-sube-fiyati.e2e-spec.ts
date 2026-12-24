/**
 * Seçeneğin şube fiyatı ve kendi KDV oranı: satışa şubenin fiyatı yazılır,
 * KDV fişte, satış kaydında, yazar kasa belgesinde ve iadede seçeneğin
 * oranıyla ayrılır. İkisi de boşken bugünkü tutar aynıdır.
 */
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../src/db/prisma.service';
import { PosReceiptsService } from '../src/pos/printing/receipts.service';
import { signup, SignedUp } from './helpers';
import { Person } from './pos-helpers';
import { Pos5, pos5Setup } from './pos5-kit';
import { Kit, setup } from './pos9-kit';

jest.setTimeout(240_000);

describe('Seçeneğin şube fiyatı ve KDV oranı', () => {
  let k: Pos5;
  let f: Kit;
  let B: SignedUp;
  let second: string;
  let secondManager: Person;
  let secondDevice: string;
  let secondSession: string;
  let group: string;
  let sizes: string;
  let sarap: string;
  let peynir: string;
  let kucuk: string;
  const api = () => k.kit.api(k.A);
  const post = (url: string, body: object, status = 201) => api().post(url).send({ businessId: k.A.businessId, ...body }).expect(status).then((r) => r.body);
  const list = async () => (await api().get('/pos/option-groups').query({ businessId: k.A.businessId }).expect(200)).body.groups;
  const T2 = () => k.kit.terminal(secondDevice, secondSession);
  const setPrices = (branchId: string, prices: object[], p: { token: string } = k.A, groupId = group) => k.kit.api(p).put(`/pos/option-groups/${groupId}/branches/${branchId}/prices`).send({ prices });
  const priceAt = async (t: ReturnType<Pos5['M']>, optionId: string) => {
    const pkg = (await t.get('/pos/menu/terminal').expect(200)).body;
    return pkg.optionGroups.flatMap((g: any) => g.options).find((o: any) => o.id === optionId);
  };
  const sell = async (t: ReturnType<Pos5['M']>, options: string[]) => {
    const ticket = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    return (await k.kit.cmd(t, ticket, { type: 'ADD_ITEM', menuItemId: k.items.cay, options: options.map((optionId) => ({ optionId })) })).ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Şubeli Meyhane');
    f = await setup(k);
    B = await signup(k.app, 'Yabancı Meyhane');
    await k.kit.api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    second = (await post('/branches', { name: 'İkinci' })).id;
    secondManager = await k.kit.invite('Şube Müdürü', [{ branchId: second }], 'İkinci Müdür');
    await api().put(`/pos/staff/${secondManager.membershipId}/pin`).send({ pin: '7531' }).expect(200);
    secondDevice = (await k.kit.pairedTerminal(k.A, second, 'Kasa 2')).deviceToken;
    secondSession = await k.kit.login(secondDevice, secondManager.membershipId, '7531');
    group = (await post('/pos/option-groups', { name: 'Yanında', minSelect: 0, maxSelect: null, options: [{ name: 'Şarap', priceDelta: 12_000 }, { name: 'Peynir', priceDelta: 3_000 }] })).id;
    sizes = (await post('/pos/option-groups', { name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Küçük', priceDelta: -500 }, { name: 'Orta', isDefault: true }] })).id;
    const groups = await list();
    [sarap, peynir] = groups.find((g: any) => g.id === group).options.map((o: any) => o.id);
    [kucuk] = groups.find((g: any) => g.id === sizes).options.map((o: any) => o.id);
    await api().put(`/pos/menu/items/${k.items.cay}/option-groups`).send({ groupIds: [group] }).expect(200);
  });
  afterAll(() => k?.close());

  it('şube fiyatı yalnız o şubede geçer, satışa yazılır; null merkeze döndürür', async () => {
    const res = (await setPrices(second, [{ optionId: sarap, priceDelta: 15_000 }]).expect(200)).body;
    expect(res).toEqual({ groupId: group, branchId: second, changed: 1, prices: [{ optionId: sarap, priceDelta: 15_000 }] });
    expect(await priceAt(k.M(), sarap)).toMatchObject({ priceDelta: 12_000 });
    expect(await priceAt(T2(), sarap)).toMatchObject({ priceDelta: 15_000 });
    expect((await sell(k.M(), [sarap])).total).toBe(14_000);
    const t = await sell(T2(), [sarap, peynir]);
    expect(t.total).toBe(2_000 + 15_000 + 3_000);
    await k.kit.cmd(T2(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    const rows = (await k.db.query('SELECT i.name, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1 ORDER BY i.total', [t.id])).rows;
    expect(rows).toEqual([{ name: 'Çay', total: 2_000 }, { name: 'Peynir', total: 3_000 }, { name: 'Şarap', total: 15_000 }]);

    // Merkez fiyatı değişince şubenin kendi fiyatı kalır; eski ekranın gövdesi şube fiyatını silmez.
    await api().patch(`/pos/option-groups/${group}`).send({ options: [{ id: sarap, name: 'Şarap', priceDelta: 13_000 }, { id: peynir, name: 'Peynir', priceDelta: 3_000 }] }).expect(200);
    expect(await priceAt(T2(), sarap)).toMatchObject({ priceDelta: 15_000 });
    expect((await setPrices(second, [{ optionId: sarap, priceDelta: null }, { optionId: peynir, priceDelta: null }]).expect(200)).body).toMatchObject({ changed: 1, prices: [] });
    expect(await priceAt(T2(), sarap)).toMatchObject({ priceDelta: 13_000 });
  });

  it('kanal fiyatı şube fiyatının yerine geçer', async () => {
    await setPrices(second, [{ optionId: peynir, priceDelta: 3_500 }]).expect(200);
    await k.db.query("INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES (gen_random_uuid(), $1, $2, 'DELIVERY', $3, 4000)", [k.A.accountId, second, `option:${peynir}`]);
    const at = async (channel: string) => (await T2().get('/pos/menu/terminal').query({ channel }).expect(200)).body.optionGroups.flatMap((g: any) => g.options).find((o: any) => o.id === peynir).priceDelta;
    expect(await at('TAKEAWAY')).toBe(3_500);
    expect(await at('DELIVERY')).toBe(4_000);
    await setPrices(second, [{ optionId: peynir, priceDelta: null }]).expect(200);
  });

  it('şube müdürü yalnız kendi şubesini yazar ve görür; başka hesap ve kasiyer erişemez', async () => {
    await setPrices(second, [{ optionId: sarap, priceDelta: 14_000 }], secondManager).expect(200);
    await setPrices(k.A.branchId, [{ optionId: sarap, priceDelta: 1 }], secondManager).expect(403);
    await setPrices(second, [{ optionId: sarap, priceDelta: 1 }], k.cashier).expect(403);
    const seen = (await k.kit.api(secondManager).get(`/pos/option-groups/${group}/branch-prices`).expect(200)).body;
    expect(seen.branches).toEqual([{ id: second, name: 'İkinci' }]);
    expect(seen.options.find((o: any) => o.id === sarap)).toMatchObject({ priceDelta: 13_000, branchPrices: [{ branchId: second, priceDelta: 14_000, updatedByName: 'İkinci Müdür' }] });
    await k.kit.api(B, B).get(`/pos/option-groups/${group}/branch-prices`).expect(404);
    await k.kit.api(B, B).put(`/pos/option-groups/${group}/branches/${B.branchId}/prices`).send({ prices: [{ optionId: sarap, priceDelta: 1 }] }).expect(404);
    await setPrices(B.branchId, [{ optionId: sarap, priceDelta: 1 }]).expect(404);
    const own = (await k.kit.api(B, B).post('/pos/option-groups').send({ businessId: B.businessId, name: 'Onların', options: [{ name: 'X' }] }).expect(201)).body.id;
    const foreign = (await k.kit.api(B, B).get('/pos/option-groups').query({ businessId: B.businessId }).expect(200)).body.groups.find((g: any) => g.id === own).options[0].id;
    await setPrices(second, [{ optionId: foreign, priceDelta: 1 }]).expect(400);
    await setPrices(second, [{ optionId: sarap, priceDelta: null }]).expect(200);
  });

  it('eksi fark yalnız porsiyonda; aynı seçenek iki kez verilemez', async () => {
    expect((await setPrices(second, [{ optionId: sarap, priceDelta: -1 }]).expect(400)).body.message).toContain('eksi olamaz');
    expect((await setPrices(second, [{ optionId: sarap, priceDelta: 1 }, { optionId: sarap, priceDelta: 2 }]).expect(400)).body.message).toContain('iki kez');
    await setPrices(second, []).expect(400);
    await setPrices(second, [{ optionId: kucuk, priceDelta: -700 }], k.A, sizes).expect(200);
    expect((await api().patch(`/pos/option-groups/${sizes}`).send({ kind: 'OPTION', options: [{ name: 'Tek' }, { id: kucuk, name: 'Küçük', priceDelta: 0 }] }).expect(400)).body.message).toContain('şube fiyatlarını kaldırın');
    expect((await post('/pos/option-groups', { name: 'Boy 2', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'A', taxRateBp: 2000 }] }, 400)).message).toContain('ayrı KDV');
  });

  it('ayrı KDV fişte, satış kaydında ve yazar kasada seçeneğin oranıyla ayrılır', async () => {
    const options = [{ id: sarap, name: 'Şarap', priceDelta: 12_000, taxRateBp: 2000 }, { id: peynir, name: 'Peynir', priceDelta: 3_000 }];
    await api().patch(`/pos/option-groups/${group}`).send({ options }).expect(200);
    // Alanı bilmeyen eski ekran kaydedince oran korunur.
    await api().patch(`/pos/option-groups/${group}`).send({ options: options.map(({ taxRateBp: _, ...o }) => o) }).expect(200);
    expect((await list()).find((g: any) => g.id === group).options.map((o: any) => o.taxRateBp)).toEqual([2000, null]);
    expect(await priceAt(k.M(), sarap)).toMatchObject({ taxRateBp: 2000 });
    expect(await priceAt(k.M(), peynir)).not.toHaveProperty('taxRateBp');

    const t = await sell(k.M(), [sarap, peynir]);
    expect(t.total).toBe(17_000);
    const scope = { accountId: k.A.accountId, businessId: k.A.businessId, branchId: k.A.branchId };
    const bill = await k.app.get(PrismaService).run({ accountId: k.A.accountId }, (tx) => k.app.get(PosReceiptsService).billData(tx, scope, t.id, 'BILL'));
    // 5.000 (%10): 4.545 + 455, 12.000 (%20): 10.000 + 2.000. Çay 182 + peynir 273 = 455.
    expect(bill.taxes).toEqual([{ rateBp: 1000, base: 4_545, tax: 455 }, { rateBp: 2000, base: 10_000, tax: 2_000 }]);

    // %20 departmanı yokken gönderim durur, eklenince seçenek o departmana yazılır.
    await f.cfg();
    expect((await f.act(t.id, 'SEND', {}, 422)).body.code).toBe('FISCAL_DEPARTMENT');
    await f.api.put(f.url + '/group').send({ name: 'Alkol', rateBp: 2000, fiscalDepartment: 7 }).expect(200);
    await f.pay(t);
    const doc = (await k.db.query("SELECT payload FROM pos_fiscal_documents WHERE ticket_id = $1 AND kind = 'RECEIPT'", [t.id])).rows[0].payload;
    expect(doc.lines.map((l: any) => [l.name, l.amount, l.rateBp, l.department, l.tax])).toEqual([['Çay', 2_000, 1000, 1, 182], ['Şarap', 12_000, 2000, 7, 2_000], ['Peynir', 3_000, 1000, 1, 273]]);
    const rows = (await k.db.query('SELECT i.name, i.tax_rate_bp, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id = $1', [t.id])).rows;
    expect(rows.find((r) => r.name === 'Şarap')).toEqual({ name: 'Şarap', tax_rate_bp: 2000, total: 12_000 });
    expect(rows.find((r) => r.name === 'Peynir')).toEqual({ name: 'Peynir', tax_rate_bp: 1000, total: 3_000 });
  });

  it('servis ücreti oranlara dağılır; satır için verilen KDV istisnası seçeneğin kendi oranını ezmez', async () => {
    const { fiscalLines, ticket } = await import('../src/pos/edocument/documents');
    const t = await sell(k.M(), [sarap]);
    const line = t.lines[0];
    await k.db.query("UPDATE pos_tickets SET service_charge_type = 'PERCENT', service_charge_value = 1000 WHERE id = $1", [t.id]);
    const other = (await f.api.put(f.url + '/group').send({ name: 'Paket', rateBp: 100, fiscalDepartment: 9 }).expect(200)).body.id;
    const scope = { accountId: k.A.accountId, businessId: k.A.businessId, branchId: k.A.branchId };
    const lines = await k.app.get(PrismaService).run({ accountId: k.A.accountId }, async (tx) => {
      const row = await ticket(tx, scope, t.id);
      return fiscalLines(tx, { ...row, total: 15_400 }, { [line.id]: other });
    });
    expect(lines.map((l) => [l.name, l.amount, l.rateBp, l.department])).toEqual([['Çay', 2_000, 100, 9], ['Şarap', 12_000, 2000, 7], ['Servis ücreti', 200, 100, 9], ['Servis ücreti', 1_200, 2000, 7]]);
  });

  it('kopyalanan grup KDV ve şube fiyatını, kopyalanan şube seçenek fiyatını taşır; satır güvenliği kapalı değil', async () => {
    await setPrices(second, [{ optionId: sarap, priceDelta: 16_000 }]).expect(200);
    const copy = (await api().post(`/pos/option-groups/${group}/copy`).send({ name: 'Yanında 2' }).expect(201)).body.id;
    const made = (await list()).find((g: any) => g.id === copy).options[0];
    expect(made).toMatchObject({ name: 'Şarap', taxRateBp: 2000, branchPrices: [{ branchId: second, priceDelta: 16_000 }] });
    const res = (await api().post(`/branches/${second}/copy`).send({ name: 'Üçüncü' }).expect(201)).body;
    // Şarap, kopyası ve küçük boy.
    expect(res.copied).toMatchObject({ optionPrices: 3 });
    const rls = (await k.db.query("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'pos_option_prices'")).rows[0];
    expect(rls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const leak = await k.app.get(PrismaService).run({ accountId: B.accountId }, (tx) => tx.$queryRaw<unknown[]>`SELECT id FROM pos_option_prices`);
    expect(leak).toEqual([]);
  });

  it('iadede KDV seçeneğin oranıyla geri döner', async () => {
    const t = await sell(k.M(), [sarap]);
    const paid = (await f.pay(t)).ticket;
    const line = paid.lines[0];
    await k.kit.cmd(k.M(), paid, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: line.id, quantity: 1 }] });
    const rows = (await k.db.query("SELECT i.name, i.tax_rate_bp, i.total FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.account_id = $1 AND s.external_id LIKE $2 AND s.external_id <> $3 ORDER BY i.total", [k.A.accountId, `${t.id}%`, t.id])).rows;
    expect(rows).toEqual([{ name: 'Çay', tax_rate_bp: 1000, total: 2_000 }, { name: 'Şarap', tax_rate_bp: 2000, total: 12_000 }]);
  });
});
