/**
 * Duyuru hazırlama, düzenleme, silme ve gönderme ayrı izinlerdir. Hazırlayan kişi
 * kendi taslağını değiştirir ve siler; başkasınınki ile gönderilmiş duyuru izin ister.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryChannel } from '../src/notifications/channels';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const TEXT = { title: 'Yeni menü', body: 'Pazartesi başlıyor.' };
const PREPARE = 'ANNOUNCEMENT_MANAGE';

describe('duyuru izinleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let otherBranchId: string;
  const api = (p?: { token: string }) => as(app, (p ?? A).token, A.accountId);

  async function person(permissions: { permission: string; scope: string }[]) {
    const roleId = (await api().post('/roles').send({ name: randomUUID(), permissions }).expect(201)).body.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('duyuru'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Deniz Kaya', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  }
  const branch = (...keys: string[]) => person(keys.map((permission) => ({ permission, scope: 'BRANCH' })));
  const draft = async (who?: { token: string }, branchIds: string[] = [A.branchId]) => (await api(who).post('/announcements').send({ ...TEXT, audience: 'ALL', branchIds }).expect(201)).body;
  const send = (id: string, who?: { token: string }, body: object = {}) => api(who).post(`/announcements/${id}/send`).send(body);
  const later = () => ({ sendAt: new Date(Date.now() + 86_400_000).toISOString() });

  beforeAll(async () => {
    app = await createTestApp({ notificationChannels: [new MemoryChannel()] });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Duyuru Kafe');
    otherBranchId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await branch('TASK_VIEW');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('yalnız hazırlayan kişi kendi taslağını değiştirir ve siler; gönderemez, zamanlayamaz', async () => {
    const p = await branch(PREPARE);
    expect((await api(p).get('/announcements/options').expect(200)).body.canSend).toBe(false);
    const mine = await draft(p);
    expect(mine).toMatchObject({ canEdit: true, canDelete: true, canArchive: true, canSend: false });
    await api(p).put(`/announcements/${mine.id}`).send({ title: 'Düzeltildi' }).expect(200);
    await send(mine.id, p).expect(403);
    await send(mine.id, p, later()).expect(403);
    await api(p).delete(`/announcements/${mine.id}`).expect(204);

    const theirs = await draft();
    expect((await api(p).get(`/announcements/${theirs.id}`).expect(200)).body).toMatchObject({ canEdit: false, canEditText: false, canDelete: false, canArchive: false, canSend: false });
    await api(p).put(`/announcements/${theirs.id}`).send({ title: 'Başka' }).expect(403);
    await api(p).delete(`/announcements/${theirs.id}/image`).expect(403);
    await api(p).post(`/announcements/${theirs.id}/image`).attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), 'a.png').expect(403);
    await api(p).delete(`/announcements/${theirs.id}`).expect(403);
    await api(p).post(`/announcements/${theirs.id}/archive`).expect(403);
  });

  it('gönderilen kendi duyurusunu izni olmadan değiştiremez, kaldıramaz ve hatırlatamaz', async () => {
    const p = await branch(PREPARE);
    const a = await draft(p);
    await send(a.id).expect(200);
    expect((await api(p).get(`/announcements/${a.id}`).expect(200)).body).toMatchObject({ canEditText: false, canDelete: false, canArchive: false, canSend: false });
    await api(p).put(`/announcements/${a.id}`).send({ body: 'Salı başlıyor.' }).expect(403);
    await api(p).delete(`/announcements/${a.id}`).expect(403);
    await api(p).post(`/announcements/${a.id}/archive`).expect(403);
    await api(p).post(`/announcements/${a.id}/remind`).expect(403);
  });

  it('gönderme izni gönderir, zamanlar ve zamanlamayı kaldırır; yazıyı değiştirmez, silmez', async () => {
    const p = await branch(PREPARE, 'ANNOUNCEMENT_SEND');
    expect((await api(p).get('/announcements/options').expect(200)).body.canSend).toBe(true);
    const a = await draft();
    await send(a.id, p, later()).expect(200);
    await api(p).post(`/announcements/${a.id}/unschedule`).expect(200);
    await api(p).put(`/announcements/${a.id}`).send({ title: 'Başka' }).expect(403);
    await send(a.id, p).expect(200);
    await api(p).delete(`/announcements/${a.id}`).expect(403);
  });

  it('düzenleme izni gönderilmiş yazıyı düzeltir; zamanlanmış duyuruyu değiştirmek gönderme izni de ister', async () => {
    const editor = await branch(PREPARE, 'ANNOUNCEMENT_EDIT');
    const sent = await draft();
    await send(sent.id).expect(200);
    expect((await api(editor).put(`/announcements/${sent.id}`).send({ body: 'Salı başlıyor.' }).expect(200)).body.body).toBe('Salı başlıyor.');
    const planned = await draft();
    await send(planned.id, undefined, later()).expect(200);
    await api(editor).put(`/announcements/${planned.id}`).send({ body: 'Çarşamba.' }).expect(403);
    const both = await branch(PREPARE, 'ANNOUNCEMENT_EDIT', 'ANNOUNCEMENT_SEND');
    await api(both).put(`/announcements/${planned.id}`).send({ body: 'Çarşamba.' }).expect(200);
  });

  it('silme izni gönderilmişi arşivler, geri alır ve siler; değiştiremez', async () => {
    const p = await branch(PREPARE, 'ANNOUNCEMENT_DELETE');
    const a = await draft();
    await send(a.id).expect(200);
    await api(p).put(`/announcements/${a.id}`).send({ title: 'Başka' }).expect(403);
    await api(p).post(`/announcements/${a.id}/archive`).expect(200);
    await api(p).post(`/announcements/${a.id}/restore`).expect(200);
    await api(p).delete(`/announcements/${a.id}`).expect(204);
  });

  it('dar kapsamlı gönderme izni, hazırlama kapsamı geniş olsa da başka şubeye göndermez', async () => {
    const p = await person([{ permission: PREPARE, scope: 'ACCOUNT' }, { permission: 'ANNOUNCEMENT_SEND', scope: 'BRANCH' }]);
    const wide = await draft(p, []);
    expect(wide.canSend).toBe(false);
    await send(wide.id, p).expect(403);
    await send((await draft(p, [A.branchId, otherBranchId])).id, p).expect(403);
    await send((await draft(p)).id, p).expect(200);
  });

  it('göç, duyuru yöneten rollere ve kişiye özel izinlere üç izni aynı kapsamla dağıtır', async () => {
    const NEW = ['ANNOUNCEMENT_DELETE', 'ANNOUNCEMENT_EDIT', 'ANNOUNCEMENT_SEND'];
    const roleId = (await api().post('/roles').send({ name: 'Eski yönetici', permissions: [{ permission: PREPARE, scope: 'BRANCH' }] }).expect(201)).body.id;
    const other = (await api().post('/roles').send({ name: 'Eski personel', permissions: [{ permission: 'TASK_VIEW', scope: 'OWN' }] }).expect(201)).body.id;
    const member = (await db.query(`SELECT id FROM memberships WHERE account_id = $1 AND role_id <> $2 ORDER BY created_at DESC LIMIT 1`, [A.accountId, roleId])).rows[0].id;
    await api().put(`/members/${member}/permission-overrides/${PREPARE}`).send({ effect: 'REVOKE' }).expect(200);
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270301282600_duyuru_izinleri/migration.sql'), 'utf8');
    for (let i = 0; i < 2; i++) {
      await db.query('BEGIN');
      await db.query(sql);
      await db.query('COMMIT');
    }
    const of = async (id: string) => (await db.query(`SELECT permission, scope FROM role_permissions WHERE role_id = $1 AND permission LIKE 'ANNOUNCEMENT_%' ORDER BY permission`, [id])).rows;
    expect(await of(roleId)).toEqual([...NEW, PREPARE].sort().map((permission) => ({ permission, scope: 'BRANCH' })));
    expect(await of(other)).toEqual([]);
    const overrides = (await db.query(`SELECT permission, effect FROM member_permission_overrides WHERE membership_id = $1 AND permission = ANY($2) ORDER BY permission`, [member, NEW])).rows;
    expect(overrides).toEqual(NEW.map((permission) => ({ permission, effect: 'REVOKE' })));
  });
});
