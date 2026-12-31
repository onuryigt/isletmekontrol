/**
 * 54. aşama: işlem geçmişi. Süzgeçler, sayfalama, dışa aktarma, izin ve
 * hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

describe('İşlem geçmişi', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: { token: string; userId: string };
  let bizMgr: { token: string; userId: string };
  let branch2: string;
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('gecmis'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const me = await as(app, acc.body.accessToken).get('/me').expect(200);
    return { token: acc.body.accessToken as string, userId: me.body.user.id as string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Geçmiş Kafe');
    B = await signup(app, 'Başka Kafe');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Personel Kişi');
    bizMgr = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Yönetici Kişi');
    branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda Şubesi' }).expect(201)).body.id;
    await api(A).patch(`/branches/${A.branchId}`).send({ address: 'Kadıköy' }).expect(200);
    await api(bizMgr).patch(`/branches/${branch2}`).send({ address: 'Moda' }).expect(200);
  });
  afterAll(() => app.close());

  it('sahip ve işletme yöneticisi görür; personel göremez', async () => {
    const owner = await api(A).get('/audit-trail').expect(200);
    expect(owner.body.items.length).toBeGreaterThan(3);
    expect(owner.body.items[0]).toEqual(expect.objectContaining({ label: expect.any(String), actor: expect.any(Object) }));
    await api(bizMgr).get('/audit-trail').expect(200);
    await api(staff).get('/audit-trail').expect(403);
    await api(staff).get('/audit-trail/export').expect(403);
  });

  it('kişi, eylem, önek, şube, kayıt türü ve arama süzgeçleri', async () => {
    const byActor = await api(A).get(`/audit-trail?actorUserId=${bizMgr.userId}`).expect(200);
    expect(byActor.body.items.length).toBeGreaterThan(0);
    expect(byActor.body.items.every((i: any) => i.actor.id === bizMgr.userId)).toBe(true);

    const exact = await api(A).get('/audit-trail?action=branch.updated').expect(200);
    expect(exact.body.items).toHaveLength(2);
    const prefix = await api(A).get('/audit-trail?action=branch.').expect(200);
    expect(prefix.body.items.map((i: any) => i.action)).toEqual(expect.arrayContaining(['branch.updated', 'branch.created']));

    const byBranch = await api(A).get(`/audit-trail?branchId=${branch2}`).expect(200);
    expect(byBranch.body.items.map((i: any) => i.action).sort()).toEqual(['branch.created', 'branch.updated']);
    expect(byBranch.body.items[0].branch).toEqual({ id: branch2, name: 'Moda Şubesi' });

    const byType = await api(A).get('/audit-trail?entityType=branch').expect(200);
    expect(byType.body.items.every((i: any) => i.entityType.toLowerCase() === 'branch')).toBe(true);

    const search = await api(A).get(`/audit-trail?q=${encodeURIComponent('şube')}`).expect(200);
    expect(search.body.items.some((i: any) => i.action.startsWith('branch.'))).toBe(true);
    const byName = await api(A).get(`/audit-trail?q=${encodeURIComponent('Moda Şubesi')}`).expect(200);
    expect(byName.body.items.map((i: any) => i.entityId)).toContain(branch2);

    const future = await api(A).get(`/audit-trail?from=${encodeURIComponent(new Date(Date.now() + 86400_000).toISOString())}`).expect(200);
    expect(future.body.items).toHaveLength(0);
    await api(A).get('/audit-trail?action=DROP TABLE').expect(400);
  });

  it('sayfalama daha eskileri getirir', async () => {
    const first = await api(A).get('/audit-trail?limit=2').expect(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextBefore).toBeTruthy();
    const next = await api(A).get(`/audit-trail?limit=2&before=${encodeURIComponent(first.body.nextBefore)}`).expect(200);
    expect(next.body.items[0].id).not.toBe(first.body.items[0].id);
    expect(new Date(next.body.items[0].createdAt).getTime()).toBeLessThanOrEqual(new Date(first.body.items[1].createdAt).getTime());
  });

  it('süzgeç seçenekleri', async () => {
    const f = await api(A).get('/audit-trail/facets').expect(200);
    expect(f.body.actors.map((a: any) => a.id)).toEqual(expect.arrayContaining([A.userId, bizMgr.userId]));
    expect(f.body.actions.map((a: any) => a.action)).toContain('branch.updated');
    expect(f.body.actionGroups).toContain('branch.');
    // Kayıt türü adıyla gelir; seçenek olduğu gibi geri gönderilince sayısı kadar kayıt bulunur.
    const type = f.body.entityTypes.find((x: any) => x.label === 'Şube');
    expect(type).toBeDefined();
    const rows = await api(A).get(`/audit-trail?limit=200&entityType=${encodeURIComponent(type.entityType)}`).expect(200);
    expect(rows.body.items).toHaveLength(type.count);
    expect(rows.body.items.every((i: any) => i.entityTypeLabel === 'Şube')).toBe(true);
    const both = await api(A).get('/audit-trail?limit=200&entityType=branch,ROLE').expect(200);
    expect(both.body.items.length).toBeGreaterThanOrEqual(type.count);
  });

  it('CSV ve Excel dışa aktarma; dışa aktarma da kaydedilir', async () => {
    const csv = await api(A).get('/audit-trail/export?format=csv&action=branch.').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\r\n')[0]).toContain('İşlem');
    expect(csv.text).toContain('Moda Şubesi');
    const xlsx = await api(A).get('/audit-trail/export?format=xlsx').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const log = await api(A).get('/audit-trail?action=audit.exported').expect(200);
    expect(log.body.items).toHaveLength(2);
  });

  it('hesaplar arası ayrım: B hesabı A kayıtlarını görmez', async () => {
    const other = await api(B, B).get('/audit-trail?limit=200').expect(200);
    expect(other.body.items.every((i: any) => i.entityId !== branch2 && i.entityId !== A.branchId)).toBe(true);
    const byActor = await api(B, B).get(`/audit-trail?actorUserId=${bizMgr.userId}`).expect(200);
    expect(byActor.body.items).toHaveLength(0);
    const f = await api(B, B).get('/audit-trail/facets').expect(200);
    expect(f.body.actors.map((a: any) => a.id)).not.toContain(bizMgr.userId);
  });
});
