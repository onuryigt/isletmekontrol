import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, type SignedUp, testEnv, uniqueEmail } from './helpers';

const PENDING = 'Bu e-posta adresi için yanıt bekleyen bir davet var.';

describe('aynı adrese bekleyen ikinci davet', () => {
  const mail = new MemoryMailSender();
  let app: INestApplication;
  let db: Client;
  let owner: SignedUp;
  let staff: string;
  let managerRole: string;
  let secondBranch: string;
  const api = () => as(app, owner.token, owner.accountId);
  const draft = (email = uniqueEmail('bekleyen')) => ({ email, roleId: staff, units: [{ branchId: owner.branchId }] });
  const mails = (email: string) => mail.sent.filter((m) => m.to === email).length;
  const send = (body: object) => api().post('/invitations').send(body);
  const pending = async (email: string) =>
    ((await api().get('/invitations').expect(200)).body as { email: string; expired: boolean }[]).filter((i) => i.email === email && !i.expired);
  const accept = (token: string) => request(app.getHttpServer()).post('/invitations/accept')
    .send({ token, fullName: 'Davetli Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true });
  /** Davet dakikalar önce gönderilmiş, istenirse süresi de dolmuş gibi. */
  const age = (id: string, expired: boolean) => db.query(
    `UPDATE invitations SET created_at = now() - interval '8 days', last_sent_at = NULL${expired ? ", expires_at = now() - interval '1 day'" : ''} WHERE id = $1`, [id]);

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    owner = await signup(app, 'Bekleyen Kafe');
    const roles = (await api().get('/roles').expect(200)).body as { id: string; templateKey: string }[];
    staff = roles.find((r) => r.templateKey === 'STAFF')!.id;
    managerRole = roles.find((r) => r.templateKey === 'BRANCH_MANAGER')!.id;
    secondBranch = (await api().post('/branches').send({ businessId: owner.businessId, name: 'İkinci' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('büyük harf ve boşluk farkı olsa da ikinci daveti ve postayı engeller, nedeni doğru söyler', async () => {
    const d = draft();
    await send(d).expect(201);
    for (const email of [d.email, d.email.toUpperCase(), ` ${d.email} `]) {
      const again = await send({ ...d, email, roleId: managerRole }).expect(409);
      expect(again.body).toEqual({ statusCode: 409, code: 'INVITATION_PENDING', message: PENDING });
    }
    expect(mails(d.email)).toBe(1);
    expect(await pending(d.email)).toHaveLength(1);
  });

  it('eşzamanlı isteklerden yalnız biri davet oluşturur, kurulum yolu da aynı kilidi kullanır', async () => {
    const d = draft();
    const results = await Promise.all([
      send(d), send({ ...d, email: d.email.toUpperCase() }), send({ ...d, onboardingStaffOnly: true }), send(d),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.code).toBe('INVITATION_PENDING');
    expect(mails(d.email)).toBe(1);
    expect(await pending(d.email)).toHaveLength(1);
  });

  it('süresi dolan ve iptal edilen davet yenisini engellemez', async () => {
    const d = draft();
    const first = (await send(d).expect(201)).body;
    await age(first.id, true);
    const second = (await send(d).expect(201)).body;
    await send(d).expect(409);
    await api().delete(`/invitations/${second.id}`).expect(200);
    const third = (await send(d).expect(201)).body;
    await accept(second.token).expect(404);
    await accept(third.token).expect(200);
  });

  it('kabul edilen davet engellemez: üyeye üye olduğu söylenir, hesaptan çıkarılan yeniden davet edilir', async () => {
    const d = draft();
    const inv = (await send(d).expect(201)).body;
    const member = (await accept(inv.token).expect(200)).body.membershipId;
    const again = await send(d).expect(409);
    expect(again.body.message).toBe('Bu kişi zaten hesapta.');
    expect(again.body.code).toBeUndefined();
    await api().delete(`/members/${member}`).expect(200);
    await send(d).expect(201);
  });

  it('bekleyen davetin bağlantısı yeniden gönderilerek yenilenir', async () => {
    const d = draft();
    const inv = (await send(d).expect(201)).body;
    await age(inv.id, false);
    const re = (await api().post(`/invitations/${inv.id}/resend`).expect(201)).body;
    expect(re).toMatchObject({ id: inv.id, sendCount: 2, wasExpired: false });
    expect(await pending(d.email)).toHaveLength(1);
    await accept(inv.token).expect(404);
    await accept(re.token).expect(200);
  });

  it('süresi dolmuş daveti yeniden göndermek ikinci bekleyen davet oluşturmaz', async () => {
    const d = draft();
    const old = (await send(d).expect(201)).body;
    await age(old.id, true);
    const fresh = (await send(d).expect(201)).body;
    const blocked = await api().post(`/invitations/${old.id}/resend`).expect(409);
    expect(blocked.body).toEqual({ statusCode: 409, code: 'INVITATION_PENDING', message: PENDING });
    expect(mails(d.email)).toBe(2);
    await api().delete(`/invitations/${fresh.id}`).expect(200);
    await api().post(`/invitations/${old.id}/resend`).expect(201);
    expect(await pending(d.email)).toHaveLength(1);
  });

  it('eşzamanlı yeniden gönderme ve yeni davetten yalnız biri geçer', async () => {
    const d = draft();
    const old = (await send(d).expect(201)).body;
    await age(old.id, true);
    const results = await Promise.all([
      api().post(`/invitations/${old.id}/resend`), send(d), api().post(`/invitations/${old.id}/resend`), send(d),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(mails(d.email)).toBe(2);
    expect(await pending(d.email)).toHaveLength(1);
  });

  it('eskiden kalmış iki bekleyen davetin her biri yeniden gönderilebilir, biri kabul edilince kişi üye sayılır', async () => {
    const d = draft();
    const old = (await send(d).expect(201)).body;
    await age(old.id, true);
    const fresh = (await send(d).expect(201)).body;
    await age(fresh.id, false);
    await db.query("UPDATE invitations SET expires_at = now() + interval '1 day' WHERE id = $1", [old.id]);
    await api().post(`/invitations/${old.id}/resend`).expect(201);
    const { token } = (await api().post(`/invitations/${fresh.id}/resend`).expect(201)).body;
    await accept(token).expect(200);
    // Öteki davet hâlâ bekliyor; yine de kişinin üye olduğu söylenir.
    expect(await pending(d.email)).toHaveLength(1);
    const again = await send(d).expect(409);
    expect(again.body.message).toBe('Bu kişi zaten hesapta.');
    expect(again.body.code).toBeUndefined();
  });

  it('şube yetkilisine yönetemediği davetin ayrıntısını, yetkisiz istekte varlığını söylemez', async () => {
    const inv = (await send({ ...draft(), roleId: managerRole }).expect(201)).body;
    const manager = (await accept(inv.token).expect(200)).body.accessToken as string;
    const limited = () => as(app, manager, owner.accountId);
    const d = { ...draft(), units: [{ branchId: secondBranch }] };
    const other = (await send(d).expect(201)).body;
    const outside = await limited().post('/invitations').send(d).expect(403);
    expect(outside.body.code).toBeUndefined();
    const inside = await limited().post('/invitations').send({ ...d, units: [{ branchId: owner.branchId }] }).expect(409);
    expect(inside.body).toEqual({ statusCode: 409, code: 'INVITATION_PENDING', message: PENDING });
    await limited().delete(`/invitations/${other.id}`).expect(403);
    await limited().post(`/invitations/${other.id}/resend`).expect(403);
    expect(mails(d.email)).toBe(1);
  });

  it('başka hesabın bekleyen daveti engellemez', async () => {
    const d = draft();
    await send(d).expect(201);
    const B = await signup(app, 'Komşu Kafe');
    const apiB = as(app, B.token, B.accountId);
    const role = ((await apiB.get('/roles').expect(200)).body as { id: string; templateKey: string }[]).find((r) => r.templateKey === 'STAFF')!.id;
    await apiB.post('/invitations').send({ email: d.email, roleId: role, units: [{ branchId: B.branchId }] }).expect(201);
  });

  it('şube yöneticisi listede yalnız yönetebildiği şubenin davetini görür', async () => {
    const own = draft();
    await send(own).expect(201);
    const other = { ...draft(), units: [{ branchId: secondBranch }] };
    const both = { ...draft(), units: [{ branchId: owner.branchId }, { branchId: secondBranch }] };
    const business = { ...draft(), units: [{ businessId: owner.businessId }] };
    const account = { ...draft(), units: [] };
    for (const d of [other, both, business, account]) await send(d).expect(201);
    const invited = (await send({ ...draft(), roleId: managerRole }).expect(201)).body;
    const m = (await accept(invited.token).expect(200)).body;
    const manager = as(app, m.token ?? m.accessToken, owner.accountId);

    const seen = ((await manager.get('/invitations').expect(200)).body as { id: string; email: string }[]);
    const mails = seen.map((x) => x.email);
    expect(mails).toContain(own.email);
    for (const d of [other, both, business, account]) expect(mails).not.toContain(d.email);
    // Listede görünen her davet gerçekten yönetilebilir.
    await manager.delete(`/invitations/${seen.find((x) => x.email === own.email)!.id}`).expect(200);
    // Hesabın tamamını yöneten hepsini görür.
    for (const d of [other, both, business, account]) expect(await pending(d.email)).toHaveLength(1);
  });
});
