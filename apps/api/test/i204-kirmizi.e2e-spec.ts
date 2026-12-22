/**
 * Kasa personeli ekranının (#204) dayandığı sunucu davranışı: izin istisnasında
 * kabul edilen izin ve kapsamların tamamı ile yalnız durum gönderilen pasife alma.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

/** Yalnız kendisi kapsamındaki dört izin (mesai, izin isteği, sayım, prim) istisnaya hiç konu olmaz. */
const GRANTABLE = [
  'POS_SELL', 'POS_TAKE_PAYMENT', 'POS_REPRINT', 'POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER', 'POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MOVE_LINES',
  'POS_TREAT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_WASTE', 'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND',
  'POS_UNPAID', 'POS_LOYALTY', 'POS_REOPEN', 'POS_CASH_DRAWER', 'LOYALTY_OPERATE', 'BUSINESS_VIEW', 'BRANCH_VIEW', 'SHIFT_VIEW', 'ATTENDANCE_VIEW', 'TASK_VIEW',
];

describe('kasa personeli ekranının sunucu sözleşmesi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  const { api, invite } = posKit(() => app, () => A);
  const newRole = async (name: string, keys: string[]) =>
    (await api(A).post('/roles').send({ name, permissions: keys.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id as string;
  const add = async (roleId: string, branchIds: string[]) => {
    const id = randomUUID();
    await api(A).post('/members/till').send({ id, fullName: 'Ali Demir', roleId, branchIds }).expect(201);
    return id;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Liman Kafe');
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('G3 yetkili, PIN yönetemediği şubeyi kişiden düşüremez', async () => {
    const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id as string;
    const id = await add(await newRole('Kasacı', ['POS_SELL']), [A.branchId, other]);
    await api(A).post('/roles').send({ name: 'Kişi Müdürü', permissions: [['MEMBER_MANAGE', 'ACCOUNT'], ['MEMBER_VIEW', 'ACCOUNT'], ['POS_MANAGE', 'BRANCH'], ['POS_SELL', 'BRANCH']].map(([permission, scope]) => ({ permission, scope })) }).expect(201);
    const hr = await invite('Kişi Müdürü', [{ branchId: A.branchId }], 'Kenan Kişi');
    expect((await api(hr).get('/members/till/options').expect(200)).body.branches.map((b: { id: string }) => b.id)).toEqual([A.branchId]);
    const res = await api(hr).patch(`/members/${id}`).send({ units: [{ branchId: A.branchId }] });
    const { rows } = await db.query('SELECT branch_id FROM membership_units WHERE membership_id = $1', [id]);
    expect({ status: res.status, branches: rows.length }).toEqual({ status: 403, branches: 2 });
  });
});
