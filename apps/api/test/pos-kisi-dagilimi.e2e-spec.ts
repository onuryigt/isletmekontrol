/** Kişi sayısının kadın, erkek ve çocuk ayrımı: adisyon, birleştirme ve kuver raporu; toplu masa sınırı. */
import { randomUUID } from 'node:crypto';

import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('kişi dağılımı', () => {
  let k: Pos5;
  let tables: string[];
  const open = (body: object, status = 200) => k.M().post('/pos/tickets').send({ clientOpId: randomUUID(), ...body }).expect(status);
  const run = async (t: any, body: object, status = 200) => k.kit.cmd(k.M(), t, body as any, status);
  const covers = async () => (await k.kit.api(k.A).get('/sales-reports/covers').query({ businessId: k.A.businessId, from: istDay(1), to: istDay(0) }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Dağılım Kafe');
    await k.putSettings({ tableSales: true, guestMix: 'CHILD' });
    const area = (await k.kit.api(k.A).post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon', gridCols: 20, gridRows: 20 }).expect(201)).body;
    await k.kit.api(k.A).post(`/pos/areas/${area.id}/tables`).send({ count: 201 }).expect(400);
    const bulk = (await k.kit.api(k.A).post(`/pos/areas/${area.id}/tables`).send({ count: 200 }).expect(201)).body;
    expect(bulk.created).toHaveLength(200);
    tables = bulk.tables.map((t: any) => t.id);
  });
  afterAll(async () => k?.close());

  it('toplam ayrımdan gelir; yanlış toplam ve boş ayrım geri çevrilir', async () => {
    expect((await open({ tableId: tables[0], guestCount: 4, guests: { women: 1, men: 2 } }, 400)).body.code).toBe('POS_GUEST_MIX_INVALID');
    await open({ tableId: tables[0], guests: { women: 0, men: 0 } }, 400);
    let t = (await open({ tableId: tables[0], guests: { women: 1, men: 2, children: 1 } })).body.ticket;
    expect(t).toMatchObject({ guestCount: 4, guests: { women: 1, men: 2, children: 1 } });
    t = (await run(t, { type: 'SET_INFO', guests: { women: 2, men: 2 } })).ticket;
    expect(t).toMatchObject({ guestCount: 4, guests: { women: 2, men: 2, children: 0 } });
    t = (await run(t, { type: 'SET_INFO', guestCount: 4 })).ticket;
    expect(t.guests).toEqual({ women: 2, men: 2, children: 0 });
    // Yalnız toplam değişirse eski ayrım artık doğru değildir.
    t = (await run(t, { type: 'SET_INFO', guestCount: 5 })).ticket;
    expect(t).toMatchObject({ guestCount: 5, guests: null });
    await run(t, { type: 'DISCARD' });
  });

  it('kişi başı ücrette sorulan ayrım aynı istekte yazılır; yanlış toplam geri çevrilir', async () => {
    const policy = (body: object) => k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, ...body }).expect(200);
    await policy({ serviceChargeType: 'PER_GUEST', serviceChargeValue: 500 });
    let t = (await open({ tableId: tables[0] })).body.ticket;
    t = (await run(t, { type: 'ADD_ITEM', menuItemId: k.items.cay })).ticket;
    expect((await run(t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY', guestCount: 4, guests: { women: 1, men: 2 } }, 400)).code).toBe('POS_GUEST_MIX_INVALID');
    t = (await run(t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY', guests: { women: 1, men: 2 } })).ticket;
    expect(t).toMatchObject({ guestCount: 3, guests: { women: 1, men: 2, children: 0 }, serviceChargeTotal: 1_500 });
    // Yalnız toplam gelirse eskisi gibi: sayı değişince ayrım silinir.
    t = (await run(t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY', guestCount: 4 })).ticket;
    expect(t).toMatchObject({ guestCount: 4, guests: null, serviceChargeTotal: 2_000 });
    await run(t, { type: 'CANCEL_TICKET', note: 'Deneme' });
    await policy({ serviceChargeType: 'NONE', serviceChargeValue: 0 });
  });

  it('birleştirme toplar, geri alma eskiyi getirir; rapor yalnız girilenleri sayar', async () => {
    const plain = await covers();
    expect(JSON.stringify(plain.sections)).not.toContain('Kişi türü');
    let a = (await open({ tableId: tables[1], guests: { women: 1, men: 0, children: 1 } })).body.ticket;
    let b = (await open({ tableId: tables[2], guests: { women: 1, men: 1 } })).body.ticket;
    a = (await run(a, { type: 'ADD_ITEM', menuItemId: k.items.cay })).ticket;
    b = (await run(b, { type: 'ADD_ITEM', menuItemId: k.items.kebap })).ticket;
    await run(a, { type: 'MERGE', targetTicketId: b.id });
    b = (await k.M().get(`/pos/tickets/${b.id}`).expect(200)).body;
    expect(b).toMatchObject({ guestCount: 4, guests: { women: 2, men: 1, children: 1 } });
    b = (await run(b, { type: 'UNDO_MERGE', targetTicketId: a.id })).ticket;
    expect(b).toMatchObject({ guestCount: 2, guests: { women: 1, men: 1, children: 0 } });
    await run(b, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'FULL' });
    const section = (await covers()).sections.find((s: any) => s.title === 'Kadın, erkek ve çocuk');
    expect(section.rows).toEqual([{ kind: 'Kadın', guests: 1, share: 50 }, { kind: 'Erkek', guests: 1, share: 50 }, { kind: 'Çocuk', guests: 0, share: 0 }]);
  });
});
