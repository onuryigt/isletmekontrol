import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { MemoryMailSender } from '../src/mail/mail';
import { addTillPerson, as, createTestApp, signup, type SignedUp, testEnv, uniqueEmail } from './helpers';

describe('kurulum asistanı personel davetleri', () => {
  const mail = new MemoryMailSender();
  let app: INestApplication;
  let owner: SignedUp;
  let staff: string;
  let manager: string;
  const api = () => as(app, owner.token, owner.accountId);
  const invitation = () => ({
    email: uniqueEmail('ekip'), roleId: staff, units: [{ branchId: owner.branchId }], onboardingStaffOnly: true,
  });

  beforeAll(async () => {
    app = await createTestApp({ mail });
    owner = await signup(app, 'Asistan Kafe');
    const roles = (await api().get('/roles').expect(200)).body as { id: string; templateKey: string }[];
    staff = roles.find((r) => r.templateKey === 'STAFF')!.id;
    manager = roles.find((r) => r.templateKey === 'BUSINESS_MANAGER')!.id;
  });
  afterAll(() => app.close());

  it('şubesiz, işletme kapsamlı, yabancı şubeli ve ayrıcalıklı davetleri kaydetmez ve posta göndermez', async () => {
    const other = await signup(app, 'Başka Asistan Kafe');
    const draft = invitation();
    await api().post('/invitations').send({ ...draft, units: [] }).expect(400);
    await api().post('/invitations').send({ ...draft, units: [{ businessId: owner.businessId }] }).expect(400);
    await api().post('/invitations').send({ ...draft, units: [{ branchId: other.branchId }] }).expect(403);
    await api().post('/invitations').send({ ...draft, roleId: manager }).expect(403);
    await api().post('/invitations').send({ ...draft, posPin: '9418' }).expect(403);
    expect(mail.sent.filter((m) => m.to === draft.email)).toHaveLength(0);
    expect((await api().get('/invitations')).body).not.toContainEqual(expect.objectContaining({ email: draft.email }));
  });

  it('iki eşzamanlı onayda aynı adres için tek davet ve tek posta oluşturur', async () => {
    const draft = invitation();
    const results = await Promise.all([api().post('/invitations').send(draft), api().post('/invitations').send(draft)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(mail.sent.filter((m) => m.to === draft.email)).toHaveLength(1);
    const pending = (await api().get('/invitations').expect(200)).body;
    expect(pending.filter((i: { email: string }) => i.email === draft.email)).toEqual([
      expect.objectContaining({ roleId: staff, units: draft.units }),
    ]);
  });

  it('süresi dolan davet yenisini engellemez, geçerli davet engeller', async () => {
    const draft = invitation();
    await api().post('/invitations').send(draft).expect(201);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try { await db.query("UPDATE invitations SET expires_at = now() - interval '1 day' WHERE email=$1", [draft.email]); } finally { await db.end(); }
    await api().post('/invitations').send(draft).expect(201);
    const again = await api().post('/invitations').send(draft).expect(409);
    expect(again.body.code).toBe('INVITATION_PENDING');
  });

  it('hesapta e-postasız kasa personeli varken davet ve ekip listesi çalışır', async () => {
    const till = await addTillPerson(owner, 'Kasım Kasa');
    const draft = invitation();
    await api().post('/invitations').send(draft).expect(201);
    expect(mail.sent.filter((m) => m.to === draft.email)).toHaveLength(1);
    // Boş e-posta davet adresi olamaz; kasa personeliyle eşleşmez.
    await api().post('/invitations').send({ ...draft, email: '' }).expect(400);
    const members = (await api().get('/members').expect(200)).body as { id: string; loginType: string; user: { email: string } }[];
    expect(members.every((m) => typeof m.user.email === 'string')).toBe(true);
    expect(members.find((m) => m.id === till.membershipId)).toMatchObject({ loginType: 'TILL', user: { email: '' } });
    await api().get('/onboarding').expect(200);
  });

  it('önizlemeden sonra izinleri yükseltilmiş personel rolünü sunucuda da reddeder', async () => {
    const draft = invitation();
    await api().patch('/roles/' + staff).send({ permissions: [{ permission: 'MEMBER_MANAGE', scope: 'ACCOUNT' }] }).expect(200);
    await api().post('/invitations').send(draft).expect(403);
    expect(mail.sent.filter((m) => m.to === draft.email)).toHaveLength(0);
  });
});
