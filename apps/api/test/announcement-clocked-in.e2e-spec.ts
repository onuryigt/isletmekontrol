/**
 * Duyuru hedef kitlesi "Şu an mesaide olanlar" (CLOCKED_IN): gönderim anında
 * girişi açık olan kişiler. Çıkış yapmış, çıkışı unutulmuş sayılan ya da çok
 * eski açık kaydı olan kişi, başka şubede mesaide olan kişi ve başka hesabın
 * personeli alıcı olmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { AnnouncementsService } from '../src/notices/announcements.service';
import { MemoryChannel } from '../src/notifications/channels';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const HOUR = 3_600_000;
const T = new Date('2031-04-10T12:00:00+03:00');
const ts = (d: Date) => d.toISOString().replace('Z', '');

interface Person {
  token: string;
  membershipId: string;
  name: string;
}

describe('duyuru: şu an mesaide olanlar', () => {
  let app: INestApplication;
  let owner: Client;
  let announcements: AnnouncementsService;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person; // Merkez, girişi açık
  let cem: Person; // Kadıköy, girişi açık
  let ece: Person; // Merkez, giriş yapıp çıkmış
  let dan: Person; // Merkez, 20 saatlik unutulmuş açık kayıt
  let bStaff: Person; // B hesabı, girişi açık

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(units: object[], name: string, account = A): Promise<Person> {
    const roles = Object.fromEntries((await api(account, account).get('/roles').expect(200)).body.map((r: any) => [r.name, r.id]));
    const inv = await api(account, account).post('/invitations').send({ email: uniqueEmail('mesaide'), roleId: roles['Personel'], units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, name };
  }

  async function clock(p: Person, branchId: string, inAt: Date, outAt: Date | null, account = A) {
    await owner.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $4, $4)`,
      [account.accountId, branchId, p.membershipId, ts(inAt), outAt ? ts(outAt) : null],
    );
  }

  beforeAll(async () => {
    app = await createTestApp({ notificationChannels: [new MemoryChannel()] });
    announcements = app.get(AnnouncementsService);
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Mesaide Kafe');
    B = await signup(app, 'Diğer Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite([{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite([{ branchId: kadikoyId }], 'Cem Kadıköy');
    ece = await invite([{ branchId: A.branchId }], 'Ece Çıkmış');
    dan = await invite([{ branchId: A.branchId }], 'Dan Unutmuş');
    bStaff = await invite([{ branchId: B.branchId }], 'Bora Başka', B);
    await clock(ali, A.branchId, new Date(T.getTime() - 2 * HOUR), null);
    await clock(cem, kadikoyId, new Date(T.getTime() - HOUR), null);
    await clock(ece, A.branchId, new Date(T.getTime() - 5 * HOUR), new Date(T.getTime() - HOUR));
    await clock(dan, A.branchId, new Date(T.getTime() - 20 * HOUR), null);
    await clock(bStaff, B.branchId, new Date(T.getTime() - HOUR), null, B);
    announcements.now = () => T;
  });

  afterAll(async () => {
    announcements.now = () => new Date();
    await owner.end();
    await app.close();
  });

  it('canlı sayı yalnız girişi açık olanları sayar; şube seçimine uyar', async () => {
    const all = (await api(A).post('/announcements/audience-preview').send({ audience: 'CLOCKED_IN' }).expect(200)).body;
    expect(all.count).toBe(2);
    expect(all.names.sort()).toEqual(['Ali Merkez', 'Cem Kadıköy']);
    const merkez = (await api(A).post('/announcements/audience-preview').send({ audience: 'CLOCKED_IN', branchIds: [A.branchId] }).expect(200)).body;
    expect(merkez).toEqual({ count: 1, names: ['Ali Merkez'] });
    await api(A).post('/announcements/audience-preview').send({ audience: 'YOK' }).expect(400);
  });

  it('gönderilince yalnız mesaidekilere gider ve etiketi döner', async () => {
    const c = await api(A).post('/announcements').send({ title: 'Teslimat', body: 'Arka kapıya gelin.', audience: 'CLOCKED_IN', branchIds: [A.branchId] }).expect(201);
    expect(c.body).toMatchObject({ audience: 'CLOCKED_IN', audienceLabel: 'Şu an mesaide olanlar' });
    const s = await api(A).post(`/announcements/${c.body.id}/send`).send({}).expect(200);
    expect(s.body.recipients.map((r: any) => r.name)).toEqual(['Ali Merkez']);
    expect((await api(ali).get(`/announcements/my/${c.body.id}`).expect(200)).body.title).toBe('Teslimat');
    await api(ece).get(`/announcements/my/${c.body.id}`).expect(404);
    await api(dan).get(`/announcements/my/${c.body.id}`).expect(404);
  });

  it('e-postasız kasa personeli mesaide olsa da duyuru alıcısı değildir; okunma oranını düşürmez', async () => {
    const before = (await api(A).post('/announcements/audience-preview').send({ audience: 'ALL' }).expect(200)).body;
    const till = await addTillPerson(A, 'Kasım Kasa');
    await clock({ token: '', membershipId: till.membershipId, name: 'Kasım Kasa' }, A.branchId, new Date(T.getTime() - HOUR), null);
    expect((await api(A).post('/announcements/audience-preview').send({ audience: 'ALL' }).expect(200)).body).toEqual(before);
    const clocked = (await api(A).post('/announcements/audience-preview').send({ audience: 'CLOCKED_IN' }).expect(200)).body;
    expect(clocked.names.sort()).toEqual(['Ali Merkez', 'Cem Kadıköy']);
    const c = await api(A).post('/announcements').send({ title: 'Herkese', body: 'Merhaba.', audience: 'ALL' }).expect(201);
    const s = await api(A).post(`/announcements/${c.body.id}/send`).send({}).expect(200);
    const names = s.body.recipients.map((r: any) => r.name);
    expect(names).toContain('Ali Merkez');
    expect(names).not.toContain('Kasım Kasa');
  });

  it('başka hesabın mesaidekileri sayılmaz', async () => {
    const b = (await api(B, B).post('/announcements/audience-preview').send({ audience: 'CLOCKED_IN' }).expect(200)).body;
    expect(b).toEqual({ count: 1, names: ['Bora Başka'] });
  });
});
