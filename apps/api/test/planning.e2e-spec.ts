/**
 * 41. aşama (6): planlama ayarları. İstasyonlar, hazır vardiyalar, kadro
 * kuralları, dinlenme ve ardışık gün kuralları; kuralların vardiya yazarken
 * uyarı ya da engel olarak çıkması.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

describe('planlama ayarları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person;
  let ece: Person;
  let mgr: Person; // Merkez şube müdürü
  // Üç hafta sonraki pazartesi (İstanbul saatiyle, UTC+3).
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 21));
  const monday = new Date(start.getTime() - ((start.getUTCDay() + 6) % 7) * 86_400_000);
  const day = (offset: number) => new Date(monday.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const at = (offset: number, h: number, m = 0) => new Date(monday.getTime() + offset * 86_400_000 + (h - 3) * 3_600_000 + m * 60_000).toISOString();

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const shiftBody = (p: Person, offset: number, from: number, to: number, extra: object = {}) => ({ branchId: A.branchId, membershipId: p.membershipId, startsAt: at(offset, from), endsAt: at(offset, to), ...extra });

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('pl'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const setRules = (values: object) => api(A).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', ...values }).expect(200);
  const auditCount = async (action: string) => Number((await db.query(`SELECT count(*) FROM audit_logs WHERE account_id = $1 AND action = $2`, [A.accountId, action])).rows[0].count);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Plan Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    ece = await invite('Personel', [{ branchId: A.branchId }], 'Ece Merkez');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('istasyonlar ve hazır vardiyalar', () => {
    let barId: string;

    it('istasyon eklenir, yeniden adlandırılır, arşivlenir ve geri alınır', async () => {
      const bar = await api(A).post('/planning/stations').send({ businessId: A.businessId, name: ' Bar ', color: '#2E7D32' }).expect(201);
      barId = bar.body.id;
      expect(bar.body).toMatchObject({ name: 'Bar', color: '#2E7D32', archived: false, businessId: A.businessId });
      const dup = await api(A).post('/planning/stations').send({ businessId: A.businessId, name: 'bar' }).expect(409);
      expect(dup.body.code).toBe('NAME_TAKEN');
      await api(A).post('/planning/stations').send({ businessId: A.businessId, name: 'Kasa', color: 'yeşil' }).expect(400);
      const kasa = await api(A).post('/planning/stations').send({ businessId: A.businessId, name: 'Kasa' }).expect(201);
      await api(A).patch(`/planning/stations/${kasa.body.id}`).send({ name: 'Bar' }).expect(409);
      expect((await api(A).patch(`/planning/stations/${kasa.body.id}`).send({ name: 'Ön kasa' }).expect(200)).body.name).toBe('Ön kasa');

      expect((await api(A).post(`/planning/stations/${kasa.body.id}/archive`).expect(200)).body.archived).toBe(true);
      expect((await api(A).get(`/planning/stations?businessId=${A.businessId}`).expect(200)).body.map((s: any) => s.name)).toEqual(['Bar']);
      expect((await api(A).get(`/planning/stations?businessId=${A.businessId}&archived=true`).expect(200)).body.map((s: any) => s.name)).toEqual(['Ön kasa']);
      await api(A).patch(`/planning/stations/${kasa.body.id}`).send({ name: 'Kasa' }).expect(404);
      expect((await api(A).post(`/planning/stations/${kasa.body.id}/restore`).expect(200)).body.archived).toBe(false);
      for (const action of ['station.created', 'station.updated', 'station.archived', 'station.restored']) expect(await auditCount(action)).toBeGreaterThan(0);
    });

    it('hazır vardiya saat aralığıyla tanımlanır; gece vardiyası ve istasyon desteklenir', async () => {
      const open = await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Açılış', startMinute: 480, endMinute: 960, stationId: barId }).expect(201);
      expect(open.body).toMatchObject({ name: 'Açılış', start: '08:00', end: '16:00', overnight: false, durationMinutes: 480, stationName: 'Bar' });
      const night = await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Gece', startMinute: 1320, endMinute: 360 }).expect(201);
      expect(night.body).toMatchObject({ start: '22:00', end: '06:00', overnight: true, durationMinutes: 480, stationId: null });
      await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Boş', startMinute: 600, endMinute: 600 }).expect(400);
      await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'açılış', startMinute: 420, endMinute: 900 }).expect(409);
      await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Yanlış', startMinute: 420, endMinute: 900, stationId: '11111111-2222-4333-8444-555555555555' }).expect(400);
      expect((await api(A).patch(`/planning/quick-shifts/${night.body.id}`).send({ endMinute: 420, stationId: barId }).expect(200)).body).toMatchObject({ end: '07:00', stationName: 'Bar' });
      await api(A).patch(`/planning/quick-shifts/${night.body.id}`).send({ startMinute: 420 }).expect(400);
      await api(A).post(`/planning/quick-shifts/${night.body.id}/archive`).expect(200);
      expect((await api(A).get(`/planning/quick-shifts?businessId=${A.businessId}`).expect(200)).body.map((q: any) => q.name)).toEqual(['Açılış']);
      await api(A).post(`/planning/quick-shifts/${night.body.id}/restore`).expect(200);
      expect((await api(A).get(`/planning/quick-shifts?businessId=${A.businessId}`).expect(200)).body.map((q: any) => q.name)).toEqual(['Açılış', 'Gece']);
    });

    it('şube müdürü tanımları görür ama işletme genelindeki tanımı değiştiremez; personel ve başka hesap erişemez', async () => {
      expect((await api(mgr).get(`/planning/stations?businessId=${A.businessId}`).expect(200)).body.length).toBe(2);
      expect((await api(mgr).get(`/planning/quick-shifts?businessId=${A.businessId}`).expect(200)).body.length).toBe(2);
      await api(mgr).post('/planning/stations').send({ businessId: A.businessId, name: 'Mutfak' }).expect(403);
      await api(mgr).patch(`/planning/stations/${barId}`).send({ name: 'Bar 2' }).expect(403);
      await api(mgr).post(`/planning/stations/${barId}/archive`).expect(403);
      await api(mgr).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Akşam', startMinute: 960, endMinute: 1380 }).expect(403);
      await api(ali).get(`/planning/stations?businessId=${A.businessId}`).expect(403);
      await api(ali).post('/planning/stations').send({ businessId: A.businessId, name: 'Mutfak' }).expect(403);

      expect((await api(B, B).get(`/planning/stations?businessId=${A.businessId}`).expect(200)).body).toEqual([]);
      expect((await api(B, B).get(`/planning/quick-shifts?businessId=${A.businessId}`).expect(200)).body).toEqual([]);
      await api(B, B).post('/planning/stations').send({ businessId: A.businessId, name: 'Sızma' }).expect(404);
      await api(B, B).patch(`/planning/stations/${barId}`).send({ name: 'Sızma' }).expect(404);
      await api(B, B).post(`/planning/stations/${barId}/archive`).expect(404);
      expect((await db.query(`SELECT name FROM stations WHERE id = $1`, [barId])).rows[0].name).toBe('Bar');
    });

    it('vardiya istasyonla yazılır; başka işletmenin ya da arşivdeki istasyon kabul edilmez', async () => {
      const made = await api(A).post('/shifts').send(shiftBody(ali, 12, 9, 13, { stationId: barId })).expect(201);
      expect(made.body.stationId).toBe(barId);
      const list = await api(A).get(`/shifts?from=${at(12, 0)}&to=${at(13, 0)}&branchId=${A.branchId}`).expect(200);
      expect(list.body.find((s: any) => s.id === made.body.id).stationId).toBe(barId);
      expect((await api(A).patch(`/shifts/${made.body.id}`).send({ stationId: null }).expect(200)).body.stationId).toBeNull();
      await api(A).patch(`/shifts/${made.body.id}`).send({ stationId: '11111111-2222-4333-8444-555555555555' }).expect(400);
      await api(A).post('/shifts').send(shiftBody(ece, 12, 9, 13, { stationId: '11111111-2222-4333-8444-555555555555' })).expect(400);
      await api(A).delete(`/shifts/${made.body.id}`).expect(200);
    });
  });

  describe('dinlenme ve ardışık gün kuralları', () => {
    it('kayıt yokken varsayılanları verir; yalnız işletme ayarı yetkisi olan değiştirir', async () => {
      const first = await api(A).get(`/planning/rules?businessId=${A.businessId}`).expect(200);
      expect(first.body).toMatchObject({ saved: false, canManage: true, minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN' });
      expect((await api(mgr).get(`/planning/rules?businessId=${A.businessId}`).expect(200)).body.canManage).toBe(false);
      await api(mgr).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 0, restMode: 'WARN', consecutiveMode: 'WARN' }).expect(403);
      await api(ali).get(`/planning/rules?businessId=${A.businessId}`).expect(403);
      await api(B, B).get(`/planning/rules?businessId=${A.businessId}`).expect(404);
      await api(B, B).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 0, restMode: 'WARN', consecutiveMode: 'WARN' }).expect(404);
      await api(A).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 30, restMode: 'WARN', consecutiveMode: 'WARN' }).expect(400);
      await api(A).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 11, restMode: 'SOR', consecutiveMode: 'WARN' }).expect(400);
      const saved = await setRules({ minRestHours: 10, restMode: 'BLOCK', maxConsecutiveDays: 6 });
      expect(saved.body).toMatchObject({ saved: true, minRestHours: 10, restMode: 'BLOCK', maxConsecutiveDays: 6 });
      expect(await auditCount('planning_rule.updated')).toBe(1);
      expect((await db.query(`SELECT count(*) FROM planning_rules WHERE account_id = $1`, [B.accountId])).rows[0].count).toBe('0');
    });

    it('kısa dinlenme kurala göre uyarır, engeller ya da hiç sormaz', async () => {
      await setRules({});
      await api(A).post('/shifts').send(shiftBody(ali, 0, 14, 22)).expect(201);
      const warned = await api(A).post('/shifts').send(shiftBody(ali, 1, 7, 15)).expect(409);
      expect(warned.body.code).toBe('SHIFT_WARNING');
      expect(warned.body.issues.map((i: any) => [i.kind, i.severity, i.requiredRestMinutes])).toEqual([['REST', 'WARN', 660]]);

      await setRules({ restMode: 'BLOCK' });
      const blocked = await api(A).post('/shifts').send(shiftBody(ali, 1, 7, 15, { allowWarnings: true })).expect(409);
      expect(blocked.body.code).toBe('SHIFT_CONFLICT');
      expect(blocked.body.message).toContain('en az 11 saat dinlenme gerekir');
      const check = await api(A).post('/shifts/check').send(shiftBody(ali, 1, 7, 15)).expect(200);
      expect(check.body).toMatchObject({ blocked: true });
      expect(check.body.issues[0]).toMatchObject({ kind: 'REST', severity: 'BLOCK' });

      await setRules({ minRestHours: 8, restMode: 'BLOCK' });
      const ok = await api(A).post('/shifts').send(shiftBody(ali, 1, 7, 15)).expect(201);
      await api(A).delete(`/shifts/${ok.body.id}`).expect(200);
    });

    it('ardışık gün sınırı aşılınca uyarır; engelle kipinde yazdırmaz', async () => {
      await setRules({ maxConsecutiveDays: 3 });
      for (const d of [0, 1, 2]) await api(A).post('/shifts').send(shiftBody(ece, d, 10, 14)).expect(201);
      const warned = await api(A).post('/shifts').send(shiftBody(ece, 3, 10, 14)).expect(409);
      expect(warned.body.code).toBe('SHIFT_WARNING');
      expect(warned.body.issues).toEqual([expect.objectContaining({ kind: 'CONSECUTIVE_DAYS', severity: 'WARN', consecutiveDays: 4, maxConsecutiveDays: 3 })]);
      expect(warned.body.message).toBe('Ece Merkez bu vardiyayla üst üste 4 gün çalışmış oluyor; en fazla 3 gün önerilir.');
      const forced = await api(A).post('/shifts').send(shiftBody(ece, 3, 10, 14, { allowWarnings: true })).expect(201);
      expect(forced.body.warnings.map((w: any) => w.kind)).toEqual(['CONSECUTIVE_DAYS']);

      await setRules({ maxConsecutiveDays: 3, consecutiveMode: 'BLOCK' });
      const blocked = await api(A).post('/shifts').send(shiftBody(ece, 4, 10, 14, { allowWarnings: true })).expect(409);
      expect(blocked.body.code).toBe('SHIFT_CONFLICT');
      expect(blocked.body.message).toContain('en fazla 3 gün çalışılabilir');
      // Arada bir gün boş kalırsa dizi kırılır.
      await api(A).post('/shifts').send(shiftBody(ece, 5, 10, 14)).expect(201);
      await setRules({});
    });

    it('haftalık saat sınırı engel kipindeki kurallardan etkilenmez: uyarır, onayla yazılır', async () => {
      const limit = (weeklyLimitMinutes: number) => api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes, weeklyRestDay: 7 }).expect(200);
      await setRules({ restMode: 'BLOCK', maxConsecutiveDays: 6, consecutiveMode: 'BLOCK' });
      await limit(10 * 60);
      await api(A).post('/shifts').send(shiftBody(ali, 21, 9, 17)).expect(201);
      const warned = await api(A).post('/shifts').send(shiftBody(ali, 23, 9, 17)).expect(409);
      expect(warned.body.code).toBe('SHIFT_WARNING');
      expect(warned.body.issues).toEqual([expect.objectContaining({ kind: 'WEEKLY_HOURS', severity: 'WARN', plannedMinutes: 16 * 60, limitMinutes: 10 * 60 })]);
      const forced = await api(A).post('/shifts').send(shiftBody(ali, 23, 9, 17, { allowWarnings: true })).expect(201);
      expect(forced.body.warnings.map((w: any) => w.kind)).toEqual(['WEEKLY_HOURS']);
      await limit(45 * 60);
      await setRules({});
    });
  });

  describe('kadro kuralları', () => {
    let ruleId: string;

    it('şube müdürü kendi şubesine kural ekler; öbür şubeye ekleyemez', async () => {
      const made = await api(mgr).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 720, endMinute: 900, minPeople: 1, maxPeople: 1, mode: 'BLOCK', note: 'Öğle yoğunluğu' }).expect(201);
      ruleId = made.body.id;
      expect(made.body).toMatchObject({ weekday: null, start: '12:00', end: '15:00', minPeople: 1, maxPeople: 1, mode: 'BLOCK', modeLabel: 'Engelle', label: 'Her gün 12:00–15:00: en az 1, en çok 1 kişi' });
      await api(mgr).post('/planning/staffing-rules').send({ branchId: kadikoyId, startMinute: 720, endMinute: 900, minPeople: 1 }).expect(403);
      await api(mgr).get(`/planning/staffing-rules?branchId=${kadikoyId}`).expect(403);
      await api(A).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 900, endMinute: 720, minPeople: 1 }).expect(400);
      await api(A).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 600, endMinute: 720 }).expect(400);
      await api(A).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 600, endMinute: 720, minPeople: 4, maxPeople: 2 }).expect(400);
      await api(A).post('/planning/staffing-rules').send({ branchId: A.branchId, weekday: 9, startMinute: 600, endMinute: 720, minPeople: 1 }).expect(400);
      await api(ali).post('/planning/staffing-rules').send({ branchId: A.branchId, startMinute: 600, endMinute: 720, minPeople: 1 }).expect(403);
      await api(B, B).get(`/planning/staffing-rules?branchId=${A.branchId}`).expect(404);
      await api(B, B).patch(`/planning/staffing-rules/${ruleId}`).send({ maxPeople: 9 }).expect(404);
      await api(B, B).post(`/planning/staffing-rules/${ruleId}/archive`).expect(404);
      expect((await api(A).get(`/planning/staffing-rules?branchId=${A.branchId}`).expect(200)).body.map((r: any) => r.id)).toEqual([ruleId]);
    });

    it('üst sınır aşılınca vardiya engellenir; uyar kipinde onayla yazılır', async () => {
      await api(A).post('/shifts').send(shiftBody(ali, 8, 12, 16)).expect(201);
      const blocked = await api(A).post('/shifts').send(shiftBody(ece, 8, 13, 17)).expect(409);
      expect(blocked.body.code).toBe('SHIFT_CONFLICT');
      expect(blocked.body.issues).toEqual([expect.objectContaining({ kind: 'STAFFING', severity: 'BLOCK', people: 2, maxPeople: 1, staffingRuleId: ruleId })]);
      expect(blocked.body.message).toBe('Kadro kuralı: 12:00–15:00 arasında bu şubede aynı anda en çok 1 kişi çalışabilir; bu vardiyayla 2 kişi oluyor.');
      // Kuralın saat aralığı dışında kalan vardiya etkilenmez.
      const outside = await api(A).post('/shifts').send(shiftBody(ece, 8, 16, 20)).expect(201);
      await api(A).delete(`/shifts/${outside.body.id}`).expect(200);

      expect((await api(mgr).patch(`/planning/staffing-rules/${ruleId}`).send({ mode: 'WARN' }).expect(200)).body.modeLabel).toBe('Uyar');
      const warned = await api(A).post('/shifts').send(shiftBody(ece, 8, 13, 17)).expect(409);
      expect(warned.body.code).toBe('SHIFT_WARNING');
      await api(A).post('/shifts').send(shiftBody(ece, 8, 13, 17, { allowWarnings: true })).expect(201);
    });

    it('haftanın kadro açıklarını ve fazlalarını listeler; arşivlenen kural sayılmaz', async () => {
      const gaps = await api(mgr).get(`/planning/staffing-gaps?branchId=${A.branchId}&weekStart=${day(7)}`).expect(200);
      expect(gaps.body).toMatchObject({ ruleCount: 1, over: 1 });
      const over = gaps.body.items.find((i: any) => i.kind === 'OVER');
      expect(over).toMatchObject({ day: day(8), planned: 2, required: 1, start: '12:00', end: '15:00' });
      // O hafta yalnız 8. günde vardiya var: öbür altı gün en az 1 kişi kuralını karşılamıyor.
      const under = gaps.body.items.filter((i: any) => i.kind === 'UNDER');
      expect(under.map((i: any) => i.day)).toEqual([day(7), day(9), day(10), day(11), day(12), day(13)]);
      expect(under[0].message).toBe('12:00–15:00 arasında en az 1 kişi gerekli; planlanan en az 0 kişi.');
      await api(ali).get(`/planning/staffing-gaps?branchId=${A.branchId}&weekStart=${day(7)}`).expect(403);
      await api(B, B).get(`/planning/staffing-gaps?branchId=${A.branchId}&weekStart=${day(7)}`).expect(404);
      await api(A).get(`/planning/staffing-gaps?branchId=${A.branchId}&weekStart=yarın`).expect(400);

      await api(A).post(`/planning/staffing-rules/${ruleId}/archive`).expect(200);
      expect((await api(A).get(`/planning/staffing-gaps?branchId=${A.branchId}&weekStart=${day(7)}`).expect(200)).body).toMatchObject({ ruleCount: 0, items: [] });
      expect((await api(A).get(`/planning/staffing-rules?branchId=${A.branchId}&archived=true`).expect(200)).body).toHaveLength(1);
      await api(A).post('/shifts').send(shiftBody(mgr, 8, 12, 15)).expect(201);
      await api(A).post(`/planning/staffing-rules/${ruleId}/restore`).expect(200);
      for (const action of ['staffing_rule.created', 'staffing_rule.updated', 'staffing_rule.archived', 'staffing_rule.restored']) expect(await auditCount(action)).toBeGreaterThan(0);
    });
  });

  it('hesap dışa aktarımı planlama tanımlarını içerir', async () => {
    const data = await api(A).get('/account/export').expect(200);
    const text = JSON.stringify(data.body);
    for (const key of ['stations', 'quickShifts', 'staffingRules', 'planningRules']) expect(text).toContain(`"${key}"`);
    expect(text).toContain('Öğle yoğunluğu');
    const other = JSON.stringify((await api(B, B).get('/account/export').expect(200)).body);
    expect(other).not.toContain('Öğle yoğunluğu');
  });
});
