/**
 * "Plan öner" ve şablon / hafta kopyalama uygulamasında "taslağa yaz"
 * seçeneği: kayıtlar taslağa gider, yayınlanmaz, bildirim gitmez; çakışan,
 * taslağı olan ve mesaisi kapalı satırlar nedeniyle atlanır; işlem denetim
 * kaydına yazılır; öneri geri alma taslakları siler. Varsayılan yol değişmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('taslağa yazma: Plan öner ve şablon', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let kmgr: Person;
  let ayse: Person;
  let mehmet: Person;
  let zeynep: Person;
  let week1: string;
  let week2: string;
  let week3: string;

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  const count = async (sql: string) => (await db.query(sql, [A.accountId])).rowCount;
  const assigned = async (p: Person) => {
    const res = await api(p).get('/notifications?limit=50').expect(200);
    const items = (Array.isArray(res.body) ? res.body : res.body.items) as { kind: string }[];
    return items.filter((n) => n.kind === 'SHIFT_ASSIGNED' || n.kind === 'SHIFT_OPEN_POSTED').length;
  };

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('taslakhedef'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Taslak Hedef Kafe');
    B = await signup(app, 'Başka Hedef Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    zeynep = await invite('Personel', [{ branchId: A.branchId }], 'Zeynep Kaya');
    const thisMonday = mondayOf(localParts(new Date(), TZ).day);
    week1 = addDays(thisMonday, 7);
    week2 = addDays(thisMonday, 14);
    week3 = addDays(thisMonday, 21);
    // Mehmet'in 1. hafta Pazartesi onaylı vardiyası (taslak çakışması için).
    await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: mehmet.membershipId, startsAt: at(week1, '09:00'), endsAt: at(week1, '17:00') }).expect(201);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('Plan öner → taslağa yaz', () => {
    let runId: string;
    const item = (p: Person, day: string, s = '09:00', e = '17:00') => ({ membershipId: p.membershipId, startsAt: at(day, s), endsAt: at(day, e), label: 'Sabah' });

    it('yetki: personel yazamaz; başka şube müdürü ve başka hesap şubeyi bulamaz', async () => {
      const body = { branchId: A.branchId, weekStart: week1, target: 'draft', items: [item(ayse, week1)] };
      await api(ayse).post('/shift-suggestions/apply').send(body).expect(403);
      await api(kmgr).post('/shift-suggestions/apply').send(body).expect(404);
      await api(B, B).post('/shift-suggestions/apply').send(body).expect(404);
      await api(mgr).post('/shift-suggestions/apply').send({ ...body, target: 'taslak' }).expect(400);
      expect(await count('SELECT 1 FROM shift_drafts WHERE account_id = $1')).toBe(0);
    });

    it('taslağa yazar; yayınlamaz, bildirim göndermez; çakışan ve mesaisi kapalı satırı nedeniyle atlar', async () => {
      await db.query('UPDATE memberships SET shift_enabled = false WHERE id = $1', [zeynep.membershipId]);
      const res = await api(mgr)
        .post('/shift-suggestions/apply')
        .send({
          branchId: A.branchId,
          weekStart: week1,
          target: 'draft',
          notify: true,
          items: [item(ayse, week1), item(mehmet, week1), item(zeynep, addDays(week1, 1)), item(ayse, addDays(week1, 1))],
        })
        .expect(201);
      await db.query('UPDATE memberships SET shift_enabled = true WHERE id = $1', [zeynep.membershipId]);
      expect(res.body).toMatchObject({ target: 'draft', created: 2, notified: false, skippedCount: 2, minutes: 960 });
      runId = res.body.id;
      const reasons = res.body.skipped.map((s: any) => `${s.personName}: ${s.reason}`);
      expect(reasons).toEqual(expect.arrayContaining([expect.stringMatching(/^Mehmet Demir: .*başka bir vardiyası var/), 'Zeynep Kaya: Kişinin mesaisi kapalı.']));
      expect(await count('SELECT 1 FROM shifts WHERE account_id = $1')).toBe(1);
      const drafts = await db.query('SELECT membership_id, note FROM shift_drafts WHERE account_id = $1', [A.accountId]);
      expect(drafts.rows.map((r) => r.membership_id)).toEqual([ayse.membershipId, ayse.membershipId]);
      expect(drafts.rows[0].note).toBe('Sabah');
      expect(await assigned(ayse)).toBe(0);
      await api(ayse).get('/shift-drafts').query({ branchId: A.branchId, from: at(week1, '00:00'), to: at(week2, '00:00') }).expect(403);
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'shift_suggestion.drafted'`, [A.accountId]);
      expect(log.rows).toHaveLength(1);
      expect(log.rows[0].meta).toMatchObject({ drafts: 2, skipped: 2 });
      const runs = await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}&weekStart=${week1}`).expect(200);
      expect(runs.body[0]).toMatchObject({ id: runId, target: 'draft', shiftCount: 2, canUndo: true, notified: false });
    });

    it('aynı saatte taslağı olan satır atlanır; hiçbir şey yazılmazsa uygulama kaydı açılmaz', async () => {
      const res = await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: week1, target: 'draft', items: [item(ayse, week1, '12:00', '20:00')] }).expect(201);
      expect(res.body).toMatchObject({ id: null, created: 0, skippedCount: 1 });
      expect(res.body.skipped[0].reason).toBe('Bu saatlerde taslağı var.');
      const runs = await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}&weekStart=${week1}`).expect(200);
      expect(runs.body).toHaveLength(1);
    });

    it('geri al: hâlâ duran, değişmemiş taslakları siler; değiştirileni bırakır; bildirim yok', async () => {
      await db.query(`UPDATE shift_drafts SET ends_at = ends_at - interval '1 hour' WHERE account_id = $1 AND starts_at = $2`, [A.accountId, at(addDays(week1, 1), '09:00')]);
      const undo = await api(mgr).post(`/shift-suggestions/${runId}/undo`).expect(200);
      expect(undo.body).toEqual({ id: runId, removed: 1, kept: 1 });
      expect(await count('SELECT 1 FROM shift_drafts WHERE account_id = $1')).toBe(1);
      expect(await count('SELECT 1 FROM shifts WHERE account_id = $1')).toBe(1);
      expect(await assigned(ayse)).toBe(0);
      await api(mgr).post(`/shift-suggestions/${runId}/undo`).expect(409);
      const runs = await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}`).expect(200);
      expect(runs.body[0]).toMatchObject({ status: 'UNDONE', target: 'draft', removed: 1, kept: 1 });
      await db.query('DELETE FROM shift_drafts WHERE account_id = $1', [A.accountId]);
    });

    it('geri alınacak taslağı kalmayan öneri geri alınamaz; önceki öneri geri alınabilir', async () => {
      const apply = async (day: string) => (await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: week1, target: 'draft', items: [item(ayse, day)] }).expect(201)).body;
      await apply(addDays(week1, 2));
      await apply(addDays(week1, 3));
      const list = async () => (await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}`).expect(200)).body as { id: string; status: string; canUndo: boolean }[];
      const [last, first] = await list();
      expect([last.canUndo, first.canUndo]).toEqual([true, false]);
      // Son önerinin taslağı onaylandı ya da silindi.
      await db.query('DELETE FROM shift_drafts WHERE account_id = $1 AND starts_at = $2', [A.accountId, at(addDays(week1, 3), '09:00')]);
      expect((await list()).slice(0, 2).map((r) => r.canUndo)).toEqual([false, true]);
      const refused = (await api(mgr).post(`/shift-suggestions/${last.id}/undo`).expect(409)).body;
      expect(refused.message).toBe('Geri alınacak vardiya kalmadı.');
      expect((await list())[0].status).toBe('APPLIED');
      expect((await api(mgr).post(`/shift-suggestions/${first.id}/undo`).expect(200)).body).toEqual({ id: first.id, removed: 1, kept: 0 });
      await db.query('DELETE FROM shift_drafts WHERE account_id = $1', [A.accountId]);
    });

    it('geri alma haftaya bağlıdır: sonraki haftanın önerisi ve boşalmış 25 yeni öneri engel olmaz', async () => {
      const week2 = addDays(week1, 7);
      const apply = (week: string, day: string) => api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: week, target: 'draft', items: [item(ayse, day)] }).expect(201);
      const list = async (query = '') => (await api(mgr).get(`/shift-suggestions?branchId=${A.branchId}${query}`).expect(200)).body as { id: string; weekStart: string; canUndo: boolean }[];
      await apply(week1, addDays(week1, 2));
      const [first] = await list(`&weekStart=${week1}`);
      await apply(week1, addDays(week1, 3));
      const [second] = await list(`&weekStart=${week1}`);
      await apply(week2, addDays(week2, 2));
      const [other] = await list(`&weekStart=${week2}`);
      const open = async (query = '') => (await list(query)).filter((r) => r.canUndo).map((r) => r.id);
      expect(await open(`&weekStart=${week1}`)).toEqual([second.id]);
      expect(await open()).toEqual([other.id, second.id]);
      // Aynı haftada duran daha yeni öneri sırayı korur; araya giren boş kayıtlar onu gizlemez.
      await db.query(`INSERT INTO shift_suggestion_runs (id, account_id, branch_id, week_start, status, summary, created_by_id, created_at)
        SELECT gen_random_uuid(), account_id, branch_id, week_start, 'APPLIED', '{"target":"draft","items":[]}', created_by_id, created_at + g * interval '1 millisecond'
        FROM shift_suggestion_runs, generate_series(1, 25) g WHERE id = $1`, [second.id]);
      expect(await open(`&weekStart=${week1}`)).toEqual([second.id]);
      expect((await api(mgr).post(`/shift-suggestions/${first.id}/undo`).expect(409)).body.message).toBe('Yalnızca en son uygulanan öneri geri alınabilir.');
      await api(mgr).post(`/shift-suggestions/${second.id}/undo`).expect(200);
      expect(await open(`&weekStart=${week1}`)).toEqual([first.id]);
      await api(mgr).post(`/shift-suggestions/${first.id}/undo`).expect(200);
      expect(await open(`&weekStart=${week2}`)).toEqual([other.id]);
      await api(mgr).post(`/shift-suggestions/${other.id}/undo`).expect(200);
      await db.query("DELETE FROM shift_suggestion_runs WHERE account_id = $1 AND summary = '{\"target\":\"draft\",\"items\":[]}'", [A.accountId]);
    });

    it('varsayılan yol değişmedi: target verilmezse vardiya yayınlanır', async () => {
      const res = await api(mgr).post('/shift-suggestions/apply').send({ branchId: A.branchId, weekStart: week1, items: [item(ayse, addDays(week1, 2))] }).expect(201);
      expect(res.body).toMatchObject({ created: 1, notified: false });
      expect(res.body.target).toBeUndefined();
      expect(await count('SELECT 1 FROM shifts WHERE account_id = $1')).toBe(2);
      expect(await count('SELECT 1 FROM shift_drafts WHERE account_id = $1')).toBe(0);
    });
  });

  describe('şablon ve hafta kopyalama → taslağa yaz', () => {
    let templateId: string;

    beforeAll(async () => {
      const t = await api(mgr)
        .post('/shift-templates')
        .send({
          branchId: A.branchId,
          name: 'Taslak denemesi',
          slots: [
            { weekday: 1, start: '09:00', end: '17:00', membershipId: ayse.membershipId, label: 'Kasa' },
            { weekday: 1, start: '09:00', end: '17:00', membershipId: mehmet.membershipId },
            { weekday: 2, start: '10:00', end: '18:00' },
            { weekday: 2, start: '09:00', end: '17:00', membershipId: ayse.membershipId },
          ],
        })
        .expect(201);
      templateId = t.body.id;
      // 2. hafta: Mehmet'in Pazartesi onaylı vardiyası, Ayşe'nin Salı taslağı.
      await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: mehmet.membershipId, startsAt: at(week2, '08:00'), endsAt: at(week2, '12:00') }).expect(201);
      await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(addDays(week2, 1), '12:00'), endsAt: at(addDays(week2, 1), '20:00') })
        .expect(201);
    });

    it('temizleyip yeniden kurma taslakta kabul edilmez; yetkisiz yazamaz', async () => {
      await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week2, mode: 'REPLACE', target: 'draft' }).expect(400);
      await api(ayse).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week2, mode: 'ADD', target: 'draft' }).expect(403);
      await api(B, B).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week2, mode: 'ADD', target: 'draft' }).expect(404);
    });

    it('kişili satırlar kişiye, kişisiz satır atanmamış taslağa yazılır; açık vardiya yayınlanmaz, bildirim gitmez; atlananlar nedeniyle döner', async () => {
      const shiftsBefore = await count('SELECT 1 FROM shifts WHERE account_id = $1');
      // Mehmet'e kurulumdaki onaylı vardiyalar için giden bildirimler sayılmaz.
      const mehmetBefore = await assigned(mehmet);
      const res = await api(mgr).post(`/shift-templates/${templateId}/apply`).send({ weekStart: week2, mode: 'ADD', target: 'draft' }).expect(200);
      // Kişisiz satır ve kişisi o saatte yazılamayan satır (Mehmet: onaylı vardiyası var), "Hemen yayınla"da
      // açık vardiya olacağı için taslakta da atanmamış yazılır.
      expect(res.body).toMatchObject({ applied: true, target: 'draft', drafted: 3, draftUnassigned: 2 });
      const reasons: string[] = res.body.draftSkipped.map((s: any) => s.reason);
      expect(reasons).toEqual(['Bu saatlerde taslağı var.']);
      const mon = await db.query('SELECT membership_id FROM shift_drafts WHERE account_id = $1 AND starts_at = $2 ORDER BY membership_id NULLS LAST', [A.accountId, at(week2, '09:00')]);
      expect(mon.rows).toEqual([{ membership_id: ayse.membershipId }, { membership_id: null }]);
      const open = await db.query('SELECT membership_id FROM shift_drafts WHERE account_id = $1 AND starts_at = $2', [A.accountId, at(addDays(week2, 1), '10:00')]);
      expect(open.rows).toEqual([{ membership_id: null }]);
      expect(reasons.some((r) => r.includes('açık vardiya olarak yayınlanır'))).toBe(false);
      expect(await count('SELECT 1 FROM shifts WHERE account_id = $1')).toBe(shiftsBefore);
      expect(await count('SELECT 1 FROM open_shifts WHERE account_id = $1')).toBe(0);
      const drafts = await db.query('SELECT membership_id, note FROM shift_drafts WHERE account_id = $1 AND starts_at = $2 AND membership_id IS NOT NULL', [A.accountId, at(week2, '09:00')]);
      expect(drafts.rows).toEqual([{ membership_id: ayse.membershipId, note: 'Kasa' }]);
      expect(await assigned(ayse)).toBe(0);
      expect(await assigned(mehmet)).toBe(mehmetBefore);
      const t = await db.query('SELECT last_applied_week FROM shift_templates WHERE id = $1', [templateId]);
      expect(t.rows[0].last_applied_week).toBeNull();
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'shift_template.drafted'`, [A.accountId]);
      expect(log.rows[0].meta).toMatchObject({ drafts: 3, skipped: 1, weekStart: week2 });
    });

    it('atanmamış taslak listede "Atanmamış" görünür, uyarısızdır; kişi atanabilir ve geri alınabilir; onayda açık vardiya olur', async () => {
      const from = at(week2, '00:00');
      const to = at(addDays(week2, 7), '00:00');
      const list = await api(mgr).get('/shift-drafts').query({ branchId: A.branchId, from, to, withIssues: 'true' }).expect(200);
      const un = list.body.find((d: any) => d.membershipId === null && d.startsAt === at(addDays(week2, 1), '10:00'));
      expect(un).toMatchObject({ unassigned: true, personName: 'Atanmamış', issues: [] });
      const assignedRes = await api(mgr).patch(`/shift-drafts/${un.id}`).send({ membershipId: mehmet.membershipId }).expect(200);
      expect(assignedRes.body).toMatchObject({ membershipId: mehmet.membershipId, unassigned: false });
      await api(mgr).patch(`/shift-drafts/${un.id}`).send({ membershipId: null }).expect(200);
      const extra = await api(mgr)
        .post('/shift-drafts')
        .send({ branchId: A.branchId, membershipId: null, startsAt: at(addDays(week2, 3), '18:00'), endsAt: at(addDays(week2, 3), '22:00') })
        .expect(201);
      expect(extra.body).toMatchObject({ membershipId: null, personName: 'Atanmamış' });
      const openBefore = await count('SELECT 1 FROM open_shifts WHERE account_id = $1');
      const approved = await api(mgr).post('/shift-drafts/approve').send({ branchId: A.branchId, from, to }).expect(200);
      // Atanmamış üç taslak (Pazartesi, Salı, Perşembe) açık vardiya olur.
      expect(approved.body.openShifts).toBe(3);
      expect(await count('SELECT 1 FROM open_shifts WHERE account_id = $1')).toBe((openBefore ?? 0) + 3);
      expect(await count('SELECT 1 FROM shift_drafts WHERE account_id = $1 AND membership_id IS NULL')).toBe(0);
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'shift_draft.approved' ORDER BY created_at DESC LIMIT 1`, [A.accountId]);
      expect(log.rows[0].meta).toMatchObject({ openShifts: 3 });
    });

    it('hafta kopyalama taslağa yazar ve denetim kaydına geçer', async () => {
      const res = await api(mgr)
        .post('/shift-templates/copy-week/apply')
        .send({ branchId: A.branchId, fromWeek: week1, weekStart: week3, mode: 'ADD', target: 'draft' })
        .expect(200);
      expect(res.body).toMatchObject({ target: 'draft', drafted: 2, draftSkipped: [] });
      expect(await count(`SELECT 1 FROM shifts WHERE account_id = $1 AND starts_at >= '${at(week3, '00:00')}'`)).toBe(0);
      expect(await count(`SELECT 1 FROM shift_drafts WHERE account_id = $1 AND starts_at >= '${at(week3, '00:00')}'`)).toBe(2);
      expect(await count(`SELECT 1 FROM audit_logs WHERE account_id = $1 AND action = 'shift_week.drafted'`)).toBe(1);
      await api(mgr).post('/shift-templates/copy-week/apply').send({ branchId: A.branchId, fromWeek: week1, weekStart: week3, mode: 'REPLACE', target: 'draft' }).expect(400);
    });
  });
});
