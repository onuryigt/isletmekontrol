/**
 * Tekrarlı görevde güne göre saat: "seçilen günler" kuralında her güne ayrı
 * son saat yazılır; saati yazılmayan gün ortak saati kullanır.
 */
import { INestApplication } from '@nestjs/common';

import { TaskRecurrencesService } from '../src/workforce/task-recurrences.service';
import { as, createTestApp, signup, SignedUp } from './helpers';

const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
/** Verilen İstanbul gününün ilk dakikaları. */
const earlyOf = (day: string) => new Date(`${day}T00:05:00.000+03:00`);
const addDays = (day: string, n: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const isoWd = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};
const SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

describe('tekrarlı görev: güne göre saat', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let recurrences: TaskRecurrencesService;
  const api = (p: SignedUp, account = p) => as(app, p.token, account.accountId);

  beforeAll(async () => {
    app = await createTestApp();
    recurrences = app.get(TaskRecurrencesService);
    A = await signup(app, 'Saat Kafe');
    B = await signup(app, 'Saat Restoran');
  });
  afterAll(async () => {
    await app.close();
  });

  it('her gün kendi saatinde açılır, saati olmayan gün ortak saati kullanır; düzenlemede kaldırılır', async () => {
    const d1 = addDays(istDay(new Date()), 1);
    const d2 = addDays(d1, 1);
    const [w1, w2] = [isoWd(d1), isoWd(d2)];
    const rule = await api(A)
      .post('/task-recurrences')
      .send({
        branchId: A.branchId,
        title: 'Açılış hazırlığı',
        frequency: 'WEEKDAYS',
        weekdays: [w1, w2],
        dueTime: '09:00',
        // Seçilmemiş gün ve ortak saatle aynı saat tutulmaz.
        dayTimes: { [String(w1)]: '07:30', [String(w2)]: '09:00', [String((w2 % 7) + 1)]: '11:00' },
        startsOn: d1,
      })
      .expect(201);
    expect(rule.body.dayTimes).toEqual({ [String(w1)]: '07:30' });
    const order = [w1, w2].sort((a, b) => a - b);
    expect(rule.body.label).toBe(order.map((w) => `${SHORT[w - 1]} ${w === w1 ? '07:30' : '09:00'}`).join(', '));

    await recurrences.generateAccount(A.accountId, earlyOf(d1));
    await recurrences.generateAccount(A.accountId, earlyOf(d2));
    const mine = ((await api(A).get('/tasks').expect(200)).body as any[]).filter((t) => t.recurrenceId === rule.body.id);
    const byDay = Object.fromEntries(mine.map((t) => [t.occurrenceDate, t.dueAt]));
    // İstanbul UTC+3: 07:30 → 04:30Z, 09:00 → 06:00Z.
    expect(byDay).toEqual({ [d1]: `${d1}T04:30:00.000Z`, [d2]: `${d2}T06:00:00.000Z` });
    expect(mine.find((t) => t.occurrenceDate === d1).recurrenceLabel).toBe(rule.body.label);

    // Boş nesne güne özel saatleri kaldırır.
    const cleared = await api(A).patch(`/task-recurrences/${rule.body.id}`).send({ dayTimes: {} }).expect(200);
    expect(cleared.body.dayTimes).toEqual({});
    expect(cleared.body.label).not.toMatch(/07:30/);

    // Tür değişince güne özel saat düşer.
    await api(A).patch(`/task-recurrences/${rule.body.id}`).send({ dayTimes: { [String(w1)]: '08:00' } }).expect(200);
    const daily = await api(A).patch(`/task-recurrences/${rule.body.id}`).send({ frequency: 'DAILY' }).expect(200);
    expect(daily.body.dayTimes).toEqual({});
  });

  it('bozuk saat, gün ya da biçim reddedilir; başka hesabın kuralı değiştirilemez', async () => {
    const base = { branchId: A.branchId, title: 'Geçersiz saat', frequency: 'WEEKDAYS', weekdays: [1] };
    await api(A).post('/task-recurrences').send({ ...base, dayTimes: { '1': '25:00' } }).expect(400);
    await api(A).post('/task-recurrences').send({ ...base, dayTimes: { '8': '08:00' } }).expect(400);
    await api(A).post('/task-recurrences').send({ ...base, dayTimes: ['08:00'] }).expect(400);
    await api(A).post('/task-recurrences').send({ ...base, dayTimes: 'pazartesi' }).expect(400);
    const ok = await api(A).post('/task-recurrences').send({ ...base, dayTimes: { '1': '08:00' } }).expect(201);
    await api(B, A).patch(`/task-recurrences/${ok.body.id}`).send({ dayTimes: {} }).expect((r) => expect([403, 404]).toContain(r.status));
    await api(A).delete(`/task-recurrences/${ok.body.id}`).expect(200);
  });
});
