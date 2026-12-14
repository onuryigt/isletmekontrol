/** Gerçek iki hesapla POS-4b panel ve terminal sınırları. */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-4b hesap yalıtımı', () => {
  let app: INestApplication;
  let a: SignedUp;
  let b: SignedUp;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  const panel = (owner: SignedUp) => api(owner, owner);
  const promos = '/pos/ops/promotions';
  const discount = { name: 'Örnek indirim', type: 'PERCENT', value: 1000 };
  const coupon = { name: 'Örnek kupon', effectType: 'PERCENT', effectValue: 1000, applyMode: 'COUPON', couponCode: 'DENEME' };
  const rules = [{ action: 'DISCOUNT', threshold: 0, enabled: false }];

  async function setup(owner: SignedUp) {
    const { businessId, branchId } = owner;
    const p = panel(owner);
    await p.put('/modules/POS').send({ enabled: true }).expect(200);
    const staff = await invite('Şube Müdürü', [{ branchId }], 'Deneme Sorumlusu', owner);
    await p.put(`/pos/staff/${staff.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    const { deviceToken } = await pairedTerminal(owner, branchId);
    const sales = terminal(deviceToken, await login(deviceToken, staff.membershipId, '8642'));
    const item = (await p.post('/pos/menu/items').send({ businessId, name: 'Örnek ürün', price: 1000, taxRateBp: 1000 }).expect(201)).body;
    const ticket = (await sales.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const added = await cmd(sales, ticket, { type: 'ADD_ITEM', menuItemId: item.id });
    return { sales, item, ticket: added.ticket };
  }
  let first: Awaited<ReturnType<typeof setup>>;
  let second: typeof first;

  beforeAll(async () => {
    app = await createTestApp();
    a = await signup(app, 'Deneme İşletmesi A');
    b = await signup(app, 'Deneme İşletmesi B');
    first = await setup(a);
    second = await setup(b);
  });
  afterAll(async () => { await app?.close(); });

  it('onay geçmişi, kural ve önizleme diğer hesabın işletme veya şubesini kabul etmez', async () => {
    for (const scope of [{ businessId: b.businessId }, { businessId: a.businessId, branchId: b.branchId }]) {
      await panel(a).get('/pos/ops/approvals').query(scope).expect(404);
      await panel(a).post('/pos/ops/rules/preview').send({ ...scope, rules }).expect(404);
      await panel(a).put('/pos/ops/rules').send({ ...scope, rules }).expect(404);
    }
  });

  it('diğer hesaptaki türe, role ve silme olayına erişilemez', async () => {
    const roleId = (await panel(b).get('/roles').expect(200)).body[0].id;
    const types = '/pos/ops/discounts';
    const id = (await panel(b).post(types).send({ businessId: b.businessId, ...discount }).expect(201)).body.id;
    await panel(a).patch(`${types}/${id}`).send({ active: false }).expect(404);
    const bad = await panel(a).post(types).send({ businessId: a.businessId, ...discount, roleIds: [roleId] }).expect(400);
    expect(bad.body.code).toBe('POS_ROLE_NOT_FOUND');
    expect((await cmd(first.sales, first.ticket, { type: 'DISCOUNT', discountId: id }, 400)).code).toBe('POS_DISCOUNT_NOT_FOUND');
    const removed = await cmd(second.sales, second.ticket, { type: 'REMOVE_LINE', lineId: second.ticket.lines[0].id });
    expect((await cmd(first.sales, first.ticket, { type: 'UNDO_REMOVE', eventId: removed.eventId }, 400)).code).toBe('POS_UNDO_INVALID');
  });

  it('kampanya ayrıntısı, sayaç, sıra, seçim ve kupon araması işletme sınırını korur', async () => {
    const id = (await panel(b).post(promos).send({ businessId: b.businessId, ...coupon }).expect(201)).body.id;
    const own = (await panel(a).post(promos).send({ businessId: a.businessId, name: 'Örnek kampanya', effectType: 'PERCENT', effectValue: 1000, applyMode: 'MANUAL' }).expect(201)).body.id;
    await panel(a).get(`${promos}/${id}`).expect(404);
    await panel(a).get(`${promos}/${id}/summary`).expect(404);
    await panel(a).patch(`${promos}/${id}`).send({ archived: true }).expect(404);
    await panel(a).put(`${promos}/order`).send({ businessId: a.businessId, ids: [own, id] }).expect(400);
    expect((await panel(a).get(promos).query({ businessId: a.businessId }).expect(200)).body.promotions.map((p: { id: string }) => p.id)).toEqual([own]);
    const err = await first.sales.get('/pos/terminal/promotions').query({ ticketId: second.ticket.id }).expect(400);
    expect(err.body.code).toBe('POS_TICKET_NOT_FOUND');
    expect((await cmd(first.sales, first.ticket, { type: 'APPLY_PROMOTION', promotionId: id }, 400)).code).toBe('POS_PROMO_NOT_FOUND');
    expect(await cmd(first.sales, first.ticket, { type: 'APPLY_PROMOTION', couponCode: coupon.couponCode }, 400)).toMatchObject({ reason: 'NOT_FOUND' });
    await panel(a).post(promos).send({ businessId: a.businessId, ...coupon }).expect(201);
  });

  it('taslak, kayıt ve simülasyonda yabancı ürün, kategori veya şube kullanılamaz', async () => {
    const category = (await panel(b).post('/pos/menu/categories').send({ businessId: b.businessId, name: 'Örnek kategori' }).expect(201)).body.id;
    const body = { businessId: a.businessId, lines: [{ itemId: first.item.id, quantity: 1 }] };
    const simulate = (changes: object) => panel(a).post(`${promos}/simulate`).send({ ...body, ...changes }).expect(400);
    await simulate({ lines: [{ itemId: second.item.id, quantity: 1 }] });
    await simulate({ lines: [{ ...body.lines[0], categoryId: category }] });
    await simulate({ branchId: b.branchId });
    for (const scope of [{ branchIds: [b.branchId] }, { triggerCategoryIds: [category] }, { itemIds: [second.item.id] },
      { effectType: 'CONDITIONS', conditions: [{ title: 'Koşul', primary: { qty: 1, itemIds: [first.item.id] }, secondary: { qty: 1, categoryIds: [category] }, effectType: 'AMOUNT', effectValue: 100 }] }]) {
      const promotion = { ...coupon, couponCode: 'DENEME2', ...scope };
      expect((await simulate({ promotion })).body.code).toBe('POS_PROMO_INVALID');
      expect((await panel(a).post(promos).send({ businessId: a.businessId, ...promotion }).expect(400)).body.code).toBe('POS_PROMO_INVALID');
    }
  });
});
