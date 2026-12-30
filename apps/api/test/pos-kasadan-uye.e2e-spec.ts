/** Kasadan sadakat üyesi açma (docs/sozlesme/kasadan-uye.md). */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Kasadan üye açma', () => {
  let app: INestApplication, db: Client, k: DeliveryKit;
  const phone = '05321230001';
  const add = (body: object = {}, t = k.t) => t.post('/pos/terminal/members').send({ name: 'Ayşe Deneme', phone, consent: true, ...body });
  const rows = async () => (await db.query('SELECT name, branch_id, consent_at, created_by_name FROM loyalty_members WHERE account_id = $1 ORDER BY created_at', [k.accountId])).rows;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    k = await deliveryKit(app, 'Üye Açan Kahveci');
    await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('rıza, ad ve cep telefonu olmadan üye açılmaz', async () => {
    await add({ consent: false }).expect(400);
    expect((await add({ name: '   ' }).expect(400)).body.code).toBe('MEMBER_NAME_INVALID');
    expect((await add({ phone: '02121234567' }).expect(400)).body.code).toBe('MEMBER_PHONE_INVALID');
    expect(await rows()).toEqual([]);
  });

  it('açılan üye adisyona eklenir ve paket satılır; yinelenen ve aynı anda gelen istek ikinci kart açmaz', async () => {
    const answers = await Promise.all([add(), add(), add()]);
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(answers.map((r) => r.body.created).sort()).toEqual([false, false, true]);
    expect((await add({ name: 'Başka Ad' }).expect(200)).body).toEqual({ created: false, label: answers[0].body.label });
    expect(answers[0].body.label).not.toContain(phone);
    expect(await rows()).toEqual([expect.objectContaining({ name: 'Ayşe Deneme', branch_id: k.branchId, created_by_name: 'Deneme Müdürü', consent_at: expect.any(Date) })]);

    await k.api.post('/pos/packages').send({ businessId: k.businessId, menuItemId: k.item, itemIds: [await other()], categoryIds: [], quantity: 5, dailyLimit: null, validDays: null }).expect(201);
    let t = (await k.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const cmd = async (body: Record<string, unknown>) => { t = (await k.kit.cmd(k.t, t, body)).ticket; };
    await cmd({ type: 'ADD_ITEM', menuItemId: k.item, quantity: 1 });
    expect(t.requiresPackageMember).toBe(true);
    await cmd({ type: 'SET_CUSTOMER', customer: '05321239999' });
    expect(t.requiresPackageMember).toBe(true);
    await cmd({ type: 'SET_CUSTOMER', customer: phone });
    expect([t.customerLabel, t.requiresPackageMember]).toEqual([answers[0].body.label, undefined]);
    const cash = (await k.api.get('/pos/payment-methods').query({ businessId: k.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    await cmd({ type: 'PAY', paymentMethodId: cash });
    expect((await k.api.get('/pos/packages/grants').query({ businessId: k.businessId }).expect(200)).body.grants).toEqual([expect.objectContaining({ total: 5, used: 0 })]);
  });

  it('arşivdeki üyelik kasadan açılmaz', async () => {
    const { id } = (await db.query('SELECT id FROM loyalty_members WHERE account_id = $1', [k.accountId])).rows[0];
    await k.api.post(`/loyalty/members/${id}/archive`).expect((r) => { if (r.status >= 300) throw new Error(String(r.status)); });
    expect((await add().expect(409)).body.code).toBe('MEMBER_ARCHIVED');
  });

  it('yetkisi olmayan kişi ve kapalı modül üye açamaz; kasa düğmeyi bilir', async () => {
    const can = async (t = k.t) => (await t.get('/pos/terminal/ops').expect(200)).body.can.addMember;
    expect(await can()).toBe(true);
    const { membershipId } = await k.kit.invite('Personel', [{ branchId: k.branchId }], 'Deneme Personel');
    await k.api.put(`/members/${membershipId}/permission-overrides/LOYALTY_OPERATE`).send({ effect: 'REVOKE' }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    await k.api.put(`/pos/staff/${membershipId}/pin`).send({ pin: '7351' }).expect(200);
    const staff = k.kit.terminal(k.terminal.deviceToken, await k.kit.login(k.terminal.deviceToken, membershipId, '7351'));
    expect(await can(staff)).toBe(false);
    await add({ phone: '05321230002' }, staff).expect(403);
    await k.api.put('/modules/LOYALTY').send({ enabled: false }).expect(200);
    expect(await can()).toBe(false);
    await add({ phone: '05321230002' }).expect(403);
    expect(await rows()).toHaveLength(1);
  });

  const other = async () => (await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: 'Kahve', price: 6_000, taxRateBp: 1000 }).expect(201)).body.id as string;
});
