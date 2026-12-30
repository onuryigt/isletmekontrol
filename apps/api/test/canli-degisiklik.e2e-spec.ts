/**
 * Diğer canlı uyarılar: izin ya da vardiya değişince ve uzun iş bitince ilgili
 * kişinin açık ekranına `changed` işareti gider; bildirim açılmayan
 * değişiklikler de kapsanır. İlgisiz şube ve başka işletme hiçbir şey almaz.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { NotificationsService } from '../src/notifications/notifications.service';
import { ReportFilesService } from '../src/report-delivery/report-files.service';
import { LiveStream, openLive, QUIET_MS, sleep } from './canli-akis-kit';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const HOUR = 3_600_000;
const day = (n: number) => new Date(Date.now() + n * 24 * HOUR).toISOString().slice(0, 10);
const slot = (n: number, hour: number) => ({ startsAt: `${day(n)}T${String(hour).padStart(2, '0')}:00:00.000Z`, endsAt: `${day(n)}T${String(hour + 6).padStart(2, '0')}:00:00.000Z` });

interface Person {
  token: string;
  membershipId: string;
}

describe('canlı değişiklik işaretleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let otherBranch: string;
  let people: Record<'owner' | 'mgr' | 'ayse' | 'mehmet' | 'uzak', Person>;
  const live = {} as Record<keyof typeof people | 'komsu', LiveStream>;

  const api = (p: { token: string }) => as(app, p.token, A.accountId);

  async function invite(roleName: string, branchId: string): Promise<Person> {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('degisen'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  /** İşi yapar; `who` konuyu alır, öteki açık akışlardan `silent` olanlar hiçbir şey almaz. */
  async function expectChanged<T>(topic: string, who: (keyof typeof live)[], work: () => Promise<T>, silent: (keyof typeof live)[] = ['uzak', 'komsu']) {
    await sleep(1_200);
    for (const s of Object.values(live)) s.reset();
    const out = await work();
    await Promise.all(who.map((k) => live[k].waitFor((s) => s.topics().includes(topic)).catch((e: Error) => { throw new Error(`${k}: ${e.message}`); })));
    await sleep(300);
    for (const k of silent) expect({ [k]: live[k].events }).toEqual({ [k]: [] });
    return out;
  }
  /** Bildirim açılmadı: zil çalmaz, ekran yine tazelenir. */
  const noBell = (...who: (keyof typeof live)[]) => who.forEach((k) => expect({ [k]: live[k].count('notification') }).toEqual({ [k]: 0 }));

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    A = await signup(app, 'Değişen Kafe');
    B = await signup(app, 'Komşu Kafe');
    otherBranch = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Uzak' }).expect(201)).body.id;
    people = {
      owner: { token: A.token, membershipId: '' },
      mgr: await invite('Şube Müdürü', A.branchId),
      ayse: await invite('Personel', A.branchId),
      mehmet: await invite('Personel', A.branchId),
      uzak: await invite('Şube Müdürü', otherBranch),
    };
    for (const [k, p] of Object.entries(people)) live[k as keyof typeof people] = await openLive(app, p, A.accountId);
    live.komsu = await openLive(app, B, B.accountId);
    for (const s of Object.values(live)) {
      expect(s.status).toBe(200);
      await s.waitFor('hello');
    }
  });
  afterAll(async () => {
    Object.values(live).forEach((s) => s.close());
    await app?.close();
  });

  it('izin: talep, geri çekme, karar, atama ve gün düzeltmesi', async () => {
    const ask = (n: number) => api(people.ayse).post('/leaves').send({ type: 'ANNUAL', startDate: day(n), endDate: day(n) }).expect(201);
    const quiet: (keyof typeof live)[] = ['mehmet', 'uzak', 'komsu'];
    const first = await expectChanged('LEAVES', ['mgr', 'owner'], () => ask(10), quiet);
    await expectChanged('LEAVES', ['mgr', 'owner', 'ayse'], () => api(people.ayse).post(`/leaves/${first.body.id}/cancel`).expect(201), quiet);
    noBell('mgr', 'owner', 'ayse');
    // Onaylı izin, aşağıdaki vardiya önerisinin pazartesisine (8-14 gün sonrası) denk gelmesin: çarşamba günleri çakışıyordu.
    const second = await ask(25);
    // Karar öteki onaylayanın bekleyenler listesini de tazeler.
    await expectChanged('LEAVES', ['ayse', 'owner'], () => api(people.mgr).post(`/leaves/${second.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201), quiet);
    noBell('owner');
    await expectChanged('LEAVES', ['ayse'], () => api(A).patch(`/leaves/${second.body.id}/work-days`).send({ workDays: 0.5, note: 'Yarım gün' }).expect(200), quiet);
    noBell('ayse');
    await expectChanged('LEAVES', ['ayse'], () => api(A).post(`/leave-balances/${people.ayse.membershipId}/adjustments`).send({ effectiveOn: day(0), days: 3, kind: 'CORRECTION', note: 'Devir' }), quiet);
    noBell('ayse');
    const off = await expectChanged('LEAVES', ['ayse'], () => api(A).post('/weekly-offs').send({ membershipId: people.ayse.membershipId, day: day(20) }).expect(201), quiet);
    await expectChanged('LEAVES', ['ayse'], () => api(A).delete(`/weekly-offs/${off.body.id}`).expect(200), quiet);
    noBell('ayse');
  });

  it('vardiya: yazma, yalnız not değişimi, silme ve bildirimsiz uygulanan öneri', async () => {
    const quiet: (keyof typeof live)[] = ['mehmet', 'uzak', 'komsu'];
    const s = await expectChanged('SHIFTS', ['ayse'], () => api(people.mgr).post('/shifts').send({ branchId: A.branchId, membershipId: people.ayse.membershipId, ...slot(3, 6), allowWarnings: true }).expect(201), quiet);
    await expectChanged('SHIFTS', ['ayse'], () => api(people.mgr).patch(`/shifts/${s.body.id}`).send({ note: 'Kapıyı sen aç' }).expect(200), quiet);
    noBell('ayse');
    await expectChanged('SHIFTS', ['ayse'], () => api(people.mgr).delete(`/shifts/${s.body.id}`).expect(200), quiet);

    const monday = day(((8 - new Date().getUTCDay()) % 7 || 7) + 7);
    const run = await expectChanged(
      'SHIFTS',
      ['ayse'],
      () => api(people.mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: monday, notify: false, items: [{ membershipId: people.ayse.membershipId, startsAt: `${monday}T07:00:00.000Z`, endsAt: `${monday}T13:00:00.000Z` }] }).expect(201),
      quiet,
    );
    noBell('ayse');
    await expectChanged('SHIFTS', ['ayse'], () => api(people.mgr).post(`/shift-suggestions/${run.body.id}/undo`).send({}).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); }), quiet);
    noBell('ayse');
  });

  it('izin reddi nedeniyle isteyene ve öteki onaylayana gider; yeniden açılan öneri kimseye gitmez', async () => {
    const asked = await api(people.ayse).post('/leaves').send({ type: 'ANNUAL', startDate: day(60), endDate: day(60) }).expect(201);
    await expectChanged('LEAVES', ['ayse', 'owner'], () => api(people.mgr).post(`/leaves/${asked.body.id}/decide`).send({ decision: 'REJECTED', note: 'Sayım günü' }).expect(201), ['mehmet', 'uzak', 'komsu']);
    await live.ayse.waitFor('notification');
    expect(live.ayse.body).not.toContain('Sayım');
    noBell('owner');

    const monday = day(((8 - new Date().getUTCDay()) % 7 || 7) + 63);
    const items = [{ membershipId: people.ayse.membershipId, startsAt: `${monday}T07:00:00.000Z`, endsAt: `${monday}T13:00:00.000Z` }];
    const run = await api(people.mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: monday, target: 'draft', items }).expect(201);
    await api(people.mgr).post(`/shift-suggestions/${run.body.id}/undo`).expect(200);
    await sleep(1_200);
    for (const s of Object.values(live)) s.reset();
    expect((await api(people.mgr).post(`/shift-suggestions/${run.body.id}/reopen`).expect(200)).body.created).toBe(1);
    await sleep(QUIET_MS);
    // Taslak kişiye görünmez: onaylanana kadar işaret de gitmez.
    for (const [k, s] of Object.entries(live)) expect({ [k]: s.events }).toEqual({ [k]: [] });
  });

  it('haftalık engel: taslak onayında yazılan kişi işaret alır, dışarıda kalan almaz', async () => {
    const monday = day(((8 - new Date().getUTCDay()) % 7 || 7) + 70);
    const at = (hour: number, length: number) => ({ startsAt: `${monday}T${String(hour).padStart(2, '0')}:00:00.000Z`, endsAt: `${monday}T${String(hour + length).padStart(2, '0')}:00:00.000Z` });
    await api(A).put(`/planning/limits/people/${people.mehmet.membershipId}`).send({ weeklyMaxMinutes: 300 }).expect(200);
    for (const p of [people.ayse, people.mehmet]) await api(people.mgr).post('/shift-drafts').send({ branchId: A.branchId, membershipId: p.membershipId, ...at(6, 6) }).expect(201);
    const rules = (weeklyMode: string) => api(A).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 11, restMode: 'WARN', consecutiveMode: 'WARN', weeklyMode }).expect(200);
    await rules('BLOCK');
    const approve = () => api(people.mgr).post('/shift-drafts/approve').send({ branchId: A.branchId, from: at(0, 1).startsAt, to: at(22, 1).endsAt }).expect((r) => expect(r.status).toBeLessThan(300));
    const done = await expectChanged('SHIFTS', ['ayse'], approve, ['mehmet', 'uzak', 'komsu']);
    expect(done.body).toMatchObject({ approved: 1, skipped: [{ membershipId: people.mehmet.membershipId }] });
    await rules('WARN');
  });

  it('vardiya talebi ve açık vardiya: geri çekilen ve sonuçlanan, görenlerin listesinden düşer', async () => {
    const shift = (await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: people.ayse.membershipId, ...slot(4, 6), allowWarnings: true }).expect(201)).body.id;
    const change = await expectChanged('SHIFTS', ['mgr', 'owner'], () => api(people.ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: shift, ...slot(4, 7) }).expect(201));
    await expectChanged('SHIFTS', ['mgr', 'owner', 'ayse'], () => api(people.ayse).post(`/shift-requests/${change.body.id}/cancel`).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); }));
    noBell('mgr', 'owner', 'ayse');

    const posted = await expectChanged('SHIFTS', ['ayse', 'mehmet'], () => api(people.mgr).post('/open-shifts').send({ branchId: A.branchId, ...slot(5, 6) }).expect(201), ['komsu']);
    const id = posted.body.id;
    const done = (r: request.Response) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); };
    await expectChanged('SHIFTS', ['mgr'], () => api(people.ayse).post(`/open-shifts/${id}/apply`).send({}).expect(done));
    await expectChanged('SHIFTS', ['mgr'], () => api(people.ayse).post(`/open-shifts/${id}/withdraw`).expect(done));
    noBell('mgr');
    // Başvurmamış kişinin listesinden de kalkar.
    await expectChanged('SHIFTS', ['mehmet'], () => api(people.mgr).post(`/open-shifts/${id}/cancel`).expect(done), ['komsu']);
    noBell('mehmet');
  });

  it('vardiya: karşı tarafın kabulü isteyeni, taslaktan ya da hafta kopyasından çıkan açık vardiya şubeyi tazeler', async () => {
    const done = (r: request.Response) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); };
    const shift = (await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: people.ayse.membershipId, ...slot(6, 6), allowWarnings: true }).expect(201)).body.id;
    const offer = await expectChanged('SHIFTS', ['mehmet'], () => api(people.ayse).post('/shift-requests').send({ type: 'HANDOVER', shiftId: shift, targetMembershipId: people.mehmet.membershipId }).expect(201), ['mgr', 'uzak', 'komsu']);
    await expectChanged('SHIFTS', ['ayse', 'mgr'], () => api(people.mehmet).post(`/shift-requests/${offer.body.id}/respond`).send({ accept: true }).expect(done));
    noBell('ayse');

    // Kişisiz taslak onaylanınca bildirimsiz açık vardiya olur.
    await api(people.mgr).post('/shift-drafts').send({ branchId: A.branchId, membershipId: null, ...slot(8, 6) }).expect(201);
    const approved = await expectChanged('SHIFTS', ['ayse', 'mehmet'], () => api(people.mgr).post('/shift-drafts/approve').send({ branchId: A.branchId, from: slot(8, 0).startsAt, to: slot(8, 12).endsAt }).expect(done));
    expect(approved.body.openShifts).toBe(1);
    noBell('ayse', 'mehmet');

    // Haftayı yeniden kurmak başvurusuz açık vardiyayı bildirimsiz kaldırır.
    const monday = (weeks: number) => day(((8 - new Date().getUTCDay()) % 7 || 7) + weeks * 7);
    const at = (d: string, hour: number) => ({ startsAt: `${d}T${String(hour).padStart(2, '0')}:00:00.000Z`, endsAt: `${d}T${String(hour + 5).padStart(2, '0')}:00:00.000Z` });
    await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: people.ayse.membershipId, ...at(monday(3), 7), allowWarnings: true }).expect(201);
    await api(people.mgr).post('/open-shifts').send({ branchId: A.branchId, ...at(monday(4), 8) }).expect(201);
    const copied = await expectChanged('SHIFTS', ['mehmet'], () => api(people.mgr).post('/shift-templates/copy-week/apply').send({ branchId: A.branchId, fromWeek: monday(3), weekStart: monday(4), mode: 'REPLACE' }).expect(done));
    expect(JSON.stringify(copied.body)).toContain('"cancelledOpen":1');
    noBell('mehmet');
  });

  it('uzun iş: rapor dosyası hazır olunca ya da kapanınca yalnız isteyene gider', async () => {
    const quiet: (keyof typeof live)[] = ['ayse', 'mehmet', 'mgr', 'uzak', 'komsu'];
    const files = app.get(ReportFilesService);
    const ask = () => api(A).post('/report-files').send({ slug: 'ledger', format: 'csv', params: { from: day(-3), to: day(0) } }).expect(201);
    await expectChanged('REPORTS', ['owner'], ask, quiet);

    // Bildirim yazılamadı: dosya bildirimsiz kapanır, ekran yine tazelenir.
    files.autoStart = false;
    const broken = jest.spyOn(app.get(NotificationsService), 'notifyLocalized').mockRejectedValue(new Error('bildirim yazılamadı'));
    try {
      const id = (await ask()).body.id;
      await expectChanged('REPORTS', ['owner'], () => files.process(A.accountId, id), quiet);
      expect((await api(A).get(`/report-files/${id}`).expect(200)).body.status).toBe('FAILED');
    } finally {
      broken.mockRestore();
      files.autoStart = true;
    }
  });

  it('uzun iş: toplu fatura okuma bitince başlatana, yeniden okuma bitince okutana gider', async () => {
    const quiet: (keyof typeof live)[] = ['ayse', 'mehmet', 'uzak', 'komsu'];
    const base = '/finance/invoice-reader/batches';
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const batch = await expectChanged('FINANCE', ['owner'], () => api(A).post(base).query({ businessId: A.businessId, name: 'Pazartesi' }).attach('files', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'a.png').expect(201), quiet);
    await live.owner.waitFor('notification');
    const item = (await api(A).get(`${base}/${batch.body.id}`).expect(200)).body.items[0].id;
    await expectChanged('FINANCE', ['owner'], () => api(A).post(`${base}/items/${item}/reread`).expect(200), quiet);
    await sleep(QUIET_MS);
    noBell('owner');
  });
});
