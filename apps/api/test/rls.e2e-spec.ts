/**
 * İkinci kilit: PostgreSQL satır düzeyi güvenliği. Bu testler uygulama
 * kodunu ve otomatik filtreyi ATLAYIP doğrudan uygulama rolüyle bağlanır.
 * Uygulamada bir hata olsa bile veritabanının başka hesabın verisini
 * vermediğini gösterir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';

const TENANT_TABLES = [
  'businesses',
  'branches',
  'roles',
  'role_permissions',
  'memberships',
  'membership_units',
  'invitations',
];

describe('satır düzeyi güvenlik (veritabanı)', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'A Kafe');
    B = await signup(app, 'B Restoran');
    db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  async function asTenant<T>(ctx: { accountId?: string; userId?: string }, fn: () => Promise<T>) {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.account_id', $1, true), set_config('app.user_id', $2, true)`, [
        ctx.accountId ?? '',
        ctx.userId ?? '',
      ]);
      return await fn();
    } finally {
      await db.query('ROLLBACK');
    }
  }

  it('uygulama rolü süper kullanıcı değil ve güvenliği atlayamaz', async () => {
    const { rows } = await db.query(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('hesap seçilmemişse hiçbir müşteri satırı görünmez', async () => {
    await asTenant({}, async () => {
      for (const t of ['accounts', ...TENANT_TABLES]) {
        const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${t}`);
        expect([t, rows[0].n]).toEqual([t, 0]);
      }
    });
  });

  it('A hesabı yalnızca kendi satırlarını görür', async () => {
    await asTenant({ accountId: A.accountId }, async () => {
      const accounts = await db.query(`SELECT id FROM accounts`);
      expect(accounts.rows.map((r) => r.id)).toEqual([A.accountId]);
      for (const t of TENANT_TABLES) {
        const { rows } = await db.query(`SELECT DISTINCT account_id FROM ${t}`);
        for (const r of rows) expect([t, r.account_id]).toEqual([t, A.accountId]);
      }
      const b = await db.query(`SELECT id FROM businesses WHERE id = $1`, [B.businessId]);
      expect(b.rowCount).toBe(0);
    });
  });

  it('A hesabındayken B hesabına satır yazılamaz', async () => {
    await asTenant({ accountId: A.accountId }, async () => {
      await expect(
        db.query(`INSERT INTO businesses (id, account_id, name, updated_at) VALUES (gen_random_uuid(), $1, 'Sızma', now())`, [
          B.accountId,
        ]),
      ).rejects.toThrow(/row-level security/);
    });
  });

  it('A hesabındayken B hesabının satırı güncellenemez veya silinemez', async () => {
    await asTenant({ accountId: A.accountId }, async () => {
      const upd = await db.query(`UPDATE businesses SET name = 'ele geçirildi' WHERE id = $1`, [B.businessId]);
      expect(upd.rowCount).toBe(0);
      const del = await db.query(`DELETE FROM branches WHERE id = $1`, [B.branchId]);
      expect(del.rowCount).toBe(0);
    });
    await asTenant({ accountId: B.accountId }, async () => {
      const { rows } = await db.query(`SELECT name FROM businesses WHERE id = $1`, [B.businessId]);
      expect(rows[0].name).toBe('B Restoran');
    });
  });

  it('kendi satırını başka hesaba taşıyamaz', async () => {
    await asTenant({ accountId: A.accountId }, async () => {
      await expect(
        db.query(`UPDATE businesses SET account_id = $1 WHERE id = $2`, [B.accountId, A.businessId]),
      ).rejects.toThrow(/row-level security/);
    });
  });

  it('şube başka hesabın işletmesine bağlanamaz (bileşik anahtar)', async () => {
    await asTenant({ accountId: A.accountId }, async () => {
      await expect(
        db.query(
          `INSERT INTO branches (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'x', now())`,
          [A.accountId, B.businessId],
        ),
      ).rejects.toThrow(/foreign key/);
    });
  });

  it('hesap seçmeden kişi yalnızca kendi üyeliklerini ve hesaplarını görür', async () => {
    await asTenant({ userId: A.userId }, async () => {
      const m = await db.query(`SELECT account_id, user_id FROM memberships`);
      expect(m.rows).toEqual([{ account_id: A.accountId, user_id: A.userId }]);
      const acc = await db.query(`SELECT id FROM accounts`);
      expect(acc.rows.map((r) => r.id)).toEqual([A.accountId]);
      // Yalnızca kendi rolü görünür; hesabın diğer rolleri ve izinler görünmez.
      const roles = await db.query(`SELECT account_id, is_owner FROM roles`);
      expect(roles.rows).toEqual([{ account_id: A.accountId, is_owner: true }]);
      const perms = await db.query(`SELECT count(*)::int AS n FROM role_permissions`);
      expect(perms.rows[0].n).toBe(0);
    });
  });

  it('uygulama süper kullanıcı bağlantısıyla açılmayı reddeder', async () => {
    const prev = process.env.APP_DATABASE_URL;
    process.env.APP_DATABASE_URL = testEnv().ownerUrl;
    const svc = new PrismaService();
    try {
      await expect(svc.onModuleInit()).rejects.toThrow(/BYPASSRLS/);
    } finally {
      await svc.onModuleDestroy();
      process.env.APP_DATABASE_URL = prev;
    }
  });
});
