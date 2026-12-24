/** İzin talebini reddederken neden: personele bildirilir; hesap ayarıyla zorunlu olur. */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

describe('izin reddi nedeni', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ali: { token: string };
  let mgr: { token: string };
  let next = 20;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  async function invite(roleName: string, name: string) {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ret'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken as string };
  }
  const ask = async () => {
    const day = addDays(localParts(new Date(), 'Europe/Istanbul').day, next++);
    return (await api(ali).post('/leaves').send({ type: 'ANNUAL', startDate: day, endDate: day }).expect(201)).body.id as string;
  };
  const decide = (id: string, body: object) => api(mgr).post(`/leaves/${id}/decide`).send(body);
  const lastRejection = async () => (await api(ali).get('/notifications?limit=50').expect(200)).body.items.find((n: any) => n.kind === 'LEAVE_REJECTED');
  const pending = async (id: string) => (await api(mgr).get('/leaves?status=PENDING').expect(200)).body.find((l: any) => l.id === id);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Ret Kafe');
    B = await signup(app, 'Başka Ret Kafe');
    ali = await invite('Personel', 'Ali Merkez');
    mgr = await invite('Şube Müdürü', 'Müdür Merkez');
  });
  afterAll(() => app.close());

  it('ayar kapalıyken bugünkü ekran nedensiz reddeder; yazılan neden bildirimde gider', async () => {
    expect((await api(ali).get('/leave-settings').expect(200)).body.rejectReasonRequired).toBe(false);
    const first = await ask();
    expect((await pending(first)).rejectReasonRequired).toBe(false);
    await decide(first, { decision: 'REJECTED' }).expect(201);
    const second = await ask();
    await decide(second, { decision: 'REJECTED', note: ' O gün üç kişi izinli ' }).expect(201);
    expect((await lastRejection()).body).toContain('Neden: O gün üç kişi izinli');
  });

  it('ayarı yalnız hesap genelinde izin yöneten değiştirir; izin hakkı ayarları yerinde kalır', async () => {
    await api(mgr).put('/leave-settings').send({ rejectReasonRequired: true }).expect(403);
    await api(ali).put('/leave-settings').send({ rejectReasonRequired: true }).expect(403);
    const on = await api(A).put('/leave-settings').send({ rejectReasonRequired: true }).expect(200);
    expect(on.body).toMatchObject({ rejectReasonRequired: true, policy: { daysTier1: 14 } });
    // Bugünkü ekran bu alanı göndermeden kaydeder: ayar açık kalır.
    expect((await api(A).put('/leave-settings').send({ policy: { ...on.body.policy, daysTier1: 16 } }).expect(200)).body).toMatchObject({ rejectReasonRequired: true, policy: { daysTier1: 16 } });
    expect((await api(B, B).get('/leave-settings').expect(200)).body.rejectReasonRequired).toBe(false);
  });

  it('ayar açıkken nedensiz ret 400 döner, talep bekler; onayda not isteğe bağlıdır', async () => {
    const id = await ask();
    expect((await pending(id)).rejectReasonRequired).toBe(true);
    for (const note of [undefined, '', '   ']) {
      const res = await decide(id, { decision: 'REJECTED', note }).expect(400);
      expect(res.body).toMatchObject({ code: 'LEAVE_REJECT_REASON_REQUIRED', message: 'İzni reddederken nedenini yazın.' });
    }
    expect((await pending(id)).status).toBe('PENDING');
    const box = await api(mgr).get('/approvals?tab=leaves').expect(200);
    expect(box.body.items.find((i: any) => i.id === id).rejectReasonRequired).toBe(true);
    const bulk = await api(mgr).post('/approvals/bulk').send({ tab: 'leaves', ids: [id], decision: 'REJECTED' });
    expect(bulk.body).toMatchObject({ done: 0, failed: 1, results: [{ message: 'İzni reddederken nedenini yazın.' }] });
    await api(mgr).post('/approvals/decide').send({ tab: 'leaves', id, decision: 'REJECTED', note: 'Sayım günü' }).expect((r) => expect([200, 201]).toContain(r.status));
    expect((await lastRejection()).body).toContain('Neden: Sayım günü');
    await decide(await ask(), { decision: 'APPROVED' }).expect(201);
  });
});
