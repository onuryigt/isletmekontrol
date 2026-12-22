/**
 * E-postasız kasa personeli, hazırlık adımı: veritabanı denetimleri, panel
 * girişinin ve parola sıfırlamanın bu kişiye ulaşamaması, davet bağının
 * kuralları. Kişiyi okuyan ekranlar kendi test dosyalarında denenir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { hashPassword } from '../src/auth/password';
import { MemoryMailSender } from '../src/mail/mail';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

describe('e-postasız kasa personeli: hazırlık', () => {
  const mail = new MemoryMailSender();
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let till: { membershipId: string; userId: string };

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kasa Kafe');
    B = await signup(app, 'Başka Kafe');
    till = await addTillPerson(A, 'Kasım Kasa');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('veritabanı e-postasız panel kişisini ve e-postalı kasa personelini kabul etmez', async () => {
    const set = (sql: string, id: string, ...rest: unknown[]) => db.query(`UPDATE users SET ${sql} WHERE id = $1`, [id, ...rest]);
    await expect(set('email = NULL', A.userId)).rejects.toThrow(/users_till_email_check/);
    await expect(set('email = $2', till.userId, uniqueEmail())).rejects.toThrow(/users_till_email_check/);
    await expect(set('till_account_id = $2', A.userId, A.accountId)).rejects.toThrow(/users_till_(email|no_login)_check/);
  });

  it('veritabanı kasa personeline parola, telefon ya da doğrulanmış e-posta yazdırmaz', async () => {
    const hash = await hashPassword('parola-12345');
    await expect(db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [till.userId, hash])).rejects.toThrow(/users_till_no_login_check/);
    await expect(db.query("UPDATE users SET phone = '05321112233' WHERE id = $1", [till.userId])).rejects.toThrow(/users_till_no_login_check/);
    await expect(db.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [till.userId])).rejects.toThrow(/users_till_no_login_check/);
  });

  it('birden çok kasa personeli e-postasız durabilir', async () => {
    await addTillPerson(A, 'İkinci Kasa');
    await addTillPerson(B, 'Üçüncü Kasa');
    const { rows } = await db.query('SELECT count(*)::int AS n FROM users WHERE till_account_id = ANY($1::uuid[])', [[A.accountId, B.accountId]]);
    expect(rows[0].n).toBe(3);
  });

  it('panel girişi ve parola sıfırlama bu kişiye ulaşamaz', async () => {
    const http = request(app.getHttpServer());
    const before = mail.sent.length;
    for (const email of ['', null, `${till.userId}@ornek.test`]) {
      for (const password of ['!', 'parola-12345']) {
        const res = await http.post('/auth/login').send({ email, password });
        expect([400, 401]).toContain(res.status);
      }
      expect([200, 400]).toContain((await http.post('/auth/password/forgot').send({ email })).status);
    }
    expect(mail.sent).toHaveLength(before);
    const count = async (table: string) => (await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [till.userId])).rows[0].n;
    expect(await count('user_sessions')).toBe(0);
    expect(await count('password_reset_tokens')).toBe(0);
  });

  it('kişi başına tek bekleyen davet olur; davet başka hesabın üyeliğine bağlanamaz', async () => {
    const roleId = async (accountId: string) => (await db.query("SELECT id FROM roles WHERE account_id = $1 AND name = 'Personel'", [accountId])).rows[0].id;
    const add = async (account: SignedUp) =>
      db.query(
        `INSERT INTO invitations (id, account_id, email, role_id, secret_hash, invited_by_id, expires_at, membership_id)
         VALUES (gen_random_uuid(), $1, $2, $3, 'x', $4, now() + interval '7 days', $5) RETURNING id`,
        [account.accountId, uniqueEmail('cevir'), await roleId(account.accountId), account.userId, till.membershipId],
      );
    const first = (await add(A)).rows[0].id;
    await expect(add(A)).rejects.toThrow(/invitations_membership_waiting_key/);
    await db.query('UPDATE invitations SET revoked_at = now() WHERE id = $1', [first]);
    const second = (await add(A)).rows[0].id;
    await db.query('UPDATE invitations SET revoked_at = now() WHERE id = $1', [second]);
    await expect(add(B)).rejects.toThrow(/invitations_account_id_membership_id_fkey/);
    // Bağlantısı olmayan eski tür davetler sınırsız kalır.
    const api = as(app, A.token, A.accountId);
    for (let i = 0; i < 2; i += 1) {
      await api.post('/invitations').send({ email: uniqueEmail('ekip'), roleId: await roleId(A.accountId), units: [{ branchId: A.branchId }] }).expect(201);
    }
    expect((await api.get('/invitations').expect(200)).body).toHaveLength(2);
  });

  it('başka hesap bu hesabın kasa personelini göremez', async () => {
    const list = (await as(app, B.token, B.accountId).get('/members').expect(200)).body as { id: string }[];
    expect(list.map((m) => m.id)).not.toContain(till.membershipId);
    await as(app, B.token, B.accountId).get(`/personnel/people/${till.membershipId}`).expect(404);
  });
});
