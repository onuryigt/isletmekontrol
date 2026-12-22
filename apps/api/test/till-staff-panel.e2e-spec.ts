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
  const { api } = posKit(() => app, () => A);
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

  it('bütün izinler ve kapsamlar denenir: yalnız kasa izinleri şube ya da kendisi kapsamında verilir', async () => {
    // POS_SELL olmadan rol verilemez; kişinin rolünden POS_SELL sonra çıkarılır ki o da istisnayla denenebilsin.
    const roleId = await newRole('Boşalacak', ['POS_SELL']);
    const id = await add(roleId, [A.branchId]);
    await db.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
    const catalog = (await api(A).get('/permissions').expect(200)).body as { key: string; scopes: string[] }[];
    const accepted: string[] = [];
    for (const { key } of catalog) {
      for (const scope of ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN']) {
        const res = await api(A).put(`/members/${id}/permission-overrides/${key}`).send({ effect: 'GRANT', scope, confirmSensitive: true });
        if (res.status === 200) accepted.push(`${key}:${scope}`);
        else expect(res.status).toBe(400);
      }
    }
    const scopes = (key: string) => catalog.find((p) => p.key === key)!.scopes.filter((s) => s === 'BRANCH' || s === 'OWN');
    // Aynı izinde geniş kapsamdan sonra dar kapsam da yazılabilir; rolde izin olmadığı için ikisi de kabul edilir.
    expect(accepted.sort()).toEqual(GRANTABLE.flatMap((key) => scopes(key).map((scope) => `${key}:${scope}`)).sort());
    const saved = await db.query('SELECT permission FROM member_permission_overrides WHERE membership_id = $1', [id]);
    expect(saved.rows.map((r) => r.permission).sort()).toEqual([...GRANTABLE].sort());
  });

  it('rolü sonradan genişleyen ve şubesi kapanan kişi yalnız durumla pasife alınır; ad, rol, şube ve PIN aynı kalır', async () => {
    const roleId = await newRole('Genişleyecek', ['POS_SELL']);
    const closing = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kapanacak' }).expect(201)).body.id as string;
    const id = await add(roleId, [A.branchId, closing]);
    await db.query("INSERT INTO role_permissions (id, role_id, account_id, permission, scope) VALUES (gen_random_uuid(), $1, $2, 'TASK_MANAGE', 'BRANCH')", [roleId, A.accountId]);
    await db.query('UPDATE branches SET archived_at = now() WHERE id = $1', [closing]);
    const read = async () =>
      (
        await db.query(
          `SELECT m.status, u.full_name AS name, m.role_id AS role, p.pin_hash AS pin,
                  (SELECT array_agg(branch_id::text ORDER BY branch_id) FROM membership_units WHERE membership_id = m.id) AS branches
             FROM memberships m JOIN users u ON u.id = m.user_id JOIN pos_staff_pins p ON p.membership_id = m.id WHERE m.id = $1`,
          [id],
        )
      ).rows[0];
    const before = await read();
    expect(before).toMatchObject({ status: 'ACTIVE', name: 'Ali Demir', role: roleId, branches: [A.branchId, closing].sort() });
    await api(A).patch(`/members/${id}`).send({ status: 'DISABLED' }).expect(200);
    expect(await read()).toEqual({ ...before, status: 'DISABLED' });
  });
});
