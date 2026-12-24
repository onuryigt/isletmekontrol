/**
 * Canlı bildirim (`GET /notifications/stream`): bildirim açık panele birkaç
 * saniyede, yalnız işlem kaydolunca ve yalnız sahibine düşer; içerik taşımaz.
 * Bağlantı koparsa 60 saniyelik yoklamanın okuduğu sayaç eksiksizdir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { PrismaService } from '../src/db/prisma.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { personKey, PosEventsService } from '../src/pos/events.service';
import { LiveStream, openLive, QUIET_MS, sleep } from './canli-akis-kit';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

interface Person {
  token: string;
  membershipId: string;
}

describe('canlı bildirim', () => {
  let app: INestApplication;
  let second: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let mgr: Person;
  let s1: Person;
  let s2: Person;
  const open: LiveStream[] = [];

  const api = (p: { token: string }) => as(app, p.token, A.accountId);
  const live = async (p: { token: string }, accountId = A.accountId, on = app) => {
    const s = await openLive(on, p, accountId);
    open.push(s);
    expect(s.status).toBe(200);
    await s.waitFor('hello');
    s.reset();
    return s;
  };
  const task = (title: string, to: Person) => api(mgr).post('/tasks').send({ branchId: A.branchId, title, assigneeId: to.membershipId }).expect(201);
  const unread = async (p: Person) => (await api(p).get('/notifications/unread-count').expect(200)).body.unread as number;

  async function invite(roleName: string): Promise<Person> {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('canli'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    A = await signup(app, 'Canlı Kafe');
    B = await signup(app, 'Komşu Kafe');
    mgr = await invite('Şube Müdürü');
    s1 = await invite('Personel');
    s2 = await invite('Personel');
  });
  afterEach(() => open.splice(0).forEach((s) => s.close()));
  afterAll(async () => {
    await second?.close();
    await app?.close();
  });

  it('oturumsuz ve üyesi olunmayan hesapla akış açılmaz', async () => {
    expect((await openLive(app)).status).toBe(401);
    expect((await openLive(app, B, A.accountId)).status).toBe(403);
  });

  it('bildirim birkaç saniyede yalnız sahibine düşer; başlık ve kimlik taşımaz', async () => {
    const [mine, colleague, neighbour] = [await live(s1), await live(s2), await live(B, B.accountId)];
    const t = await task('Gizli vitrin sayımı', s1);
    await mine.waitFor('notification', 3_000);
    expect(mine.topics()).toEqual(['TASKS']);
    expect(mine.body).not.toContain('Gizli');
    expect(mine.body).not.toContain(t.body.id);
    expect(mine.body).not.toContain(s1.membershipId);
    await sleep(QUIET_MS);
    expect(mine.count('notification')).toBe(1);
    expect(colleague.events).toEqual([]);
    expect(neighbour.events).toEqual([]);
  });

  it('işlem kaydolmadan gitmez; geri alınan işlemden hiç gitmez', async () => {
    const db = app.get(PrismaService);
    const notifications = app.get(NotificationsService);
    const s = await live(s1);
    const write = (fail: boolean) =>
      db.run({ accountId: A.accountId }, async (tx) => {
        await notifications.notify(tx, A.accountId, { kind: 'TASK_ASSIGNED', title: 'Deneme', recipients: [s1.membershipId] });
        await sleep(1_300);
        expect(s.events).toEqual([]);
        if (fail) throw new Error('vazgeçildi');
      });
    await expect(write(true)).rejects.toThrow('vazgeçildi');
    await sleep(QUIET_MS);
    expect(s.events).toEqual([]);
    await write(false);
    await s.waitFor('notification');
  });

  it('sessize alınan türde bildirim gelmez, açık ekran yine tazelenir; işlemi yapanın öteki ekranı da', async () => {
    await api(s2).post('/notifications/mute-kind').send({ kind: 'TASK_ASSIGNED', days: 1 }).expect(200);
    const [muted, self] = [await live(s2), await live(mgr)];
    await task('Sessiz', s2);
    await task('Kendime', mgr);
    await app.get(PrismaService).run({ accountId: A.accountId }, (tx) =>
      app.get(NotificationsService).notify(tx, A.accountId, { kind: 'SHIFT_CHANGED', title: 'Kendi vardiyam', recipients: [mgr.membershipId], exclude: mgr.membershipId }),
    );
    await Promise.all([muted.waitFor('changed'), self.waitFor('changed')]);
    await sleep(QUIET_MS);
    expect(muted.topics()).toEqual(['TASKS']);
    expect(muted.count('notification')).toBe(0);
    expect(self.topics()).toEqual(['SHIFTS', 'TASKS']);
    expect(self.count('notification')).toBe(0);
  });

  it('art arda gelen bildirimler birleşir', async () => {
    const s = await live(s1);
    await app.get(PrismaService).run({ accountId: A.accountId }, async (tx) => {
      for (let i = 0; i < 40; i++) await app.get(NotificationsService).notify(tx, A.accountId, { kind: i % 2 ? 'TASK_ASSIGNED' : 'SHIFT_ASSIGNED', title: `Toplu ${i}`, recipients: [s1.membershipId] });
    });
    await s.waitFor((x) => x.topics().length === 2);
    await sleep(QUIET_MS);
    expect(s.topics()).toEqual(['SHIFTS', 'TASKS']);
    expect(s.count('notification')).toBeLessThanOrEqual(2);
  });

  it('bağlantı kopunca sayaç yoklamayla doğru kalır; yeniden bağlanınca tazeleme işareti gelir', async () => {
    const events = app.get(PosEventsService);
    const s = await live(s1);
    expect(events.listeners(personKey(s1.membershipId))).toBe(1);
    const before = await unread(s1);
    s.close();
    for (let i = 0; i < 100 && events.listeners(personKey(s1.membershipId)); i++) await sleep(20);
    expect(events.listeners(personKey(s1.membershipId))).toBe(0);
    await task('Kopukken', s1);
    expect(await unread(s1)).toBe(before + 1);
    const again = await openLive(app, s1, A.accountId);
    open.push(again);
    await again.waitFor('hello');
  });

  it('başka sunucuda yazılan bildirim de düşer; sunucular arası bağlantı kopunca tazeleme istenir', async () => {
    second = await createTestApp();
    const [here, there] = [app.get(PosEventsService), second.get(PosEventsService)];
    await Promise.all([here.whenLive(), there.whenLive()]);
    const [mine, colleague] = [await live(s1, A.accountId, second), await live(s2, A.accountId, second)];
    await task('Öteki sunucudan', s1);
    await mine.waitFor('notification');
    expect(mine.topics()).toEqual(['TASKS']);
    expect(colleague.events).toEqual([]);

    const admin = new Client({ connectionString: testEnv().ownerUrl });
    await admin.connect();
    await admin.query('SELECT pg_terminate_backend($1)', [there.bridgePid]);
    await admin.end();
    await mine.waitFor('resync', 10_000);
  });
});
