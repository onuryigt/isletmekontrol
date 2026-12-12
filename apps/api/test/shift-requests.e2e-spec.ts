/**
 * Vardiya değişikliği ve takas talepleri (22. aşama): personel kendi
 * vardiyası için saat değişikliği, takas ya da devir ister; takas ve devirde
 * önce iş arkadaşı kabul eder, sonra şubenin vardiya yöneticisi onaylar ve
 * plan değişir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Person {
  token: string;
  membershipId: string;
}

/** Bugünden `days` gün sonra, UTC `hour`'da başlayan `len` saatlik aralık. */
function slot(days: number, hour: number, len = 8) {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return { startsAt: d.toISOString(), endsAt: new Date(d.getTime() + len * HOUR).toISOString() };
}

describe('vardiya talepleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ayse: Person;
  let mehmet: Person;
  let zeynep: Person; // başka şubede
  let mgr: Person;
  let mgr2: Person; // başka şubenin müdürü
  let lead: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('vardiya'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function shift(person: Person, s: { startsAt: string; endsAt: string }, branchId = A.branchId) {
    const res = await api(A).post('/shifts').send({ branchId, membershipId: person.membershipId, ...s }).expect(201);
    return res.body.id as string;
  }

  async function latest(p: Person) {
    const res = await api(p).get('/notifications?limit=5').expect(200);
    const items = Array.isArray(res.body) ? res.body : res.body.items;
    return items as { kind: string; title: string; entityType: string; entityId: string }[];
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Vardiya Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
    zeynep = await invite('Personel', [{ branchId: kadikoyId }], 'Zeynep Kaya');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Ali');
    mgr2 = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Can');
    lead = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Sorumlu Efe');
  });
  afterAll(() => app.close());

  describe('takas seçenekleri', () => {
    it('yalnızca aynı şubedeki iş arkadaşlarını ve onların ileri vardiyalarını verir', async () => {
      const mine = await shift(ayse, slot(3, 8));
      const his = await shift(mehmet, slot(4, 8));
      await shift(zeynep, slot(4, 8), kadikoyId);
      const res = await api(ayse).get(`/shift-requests/options?shiftId=${mine}`).expect(200);
      const names = res.body.colleagues.map((c: any) => c.fullName);
      expect(names).toContain('Mehmet Demir');
      expect(names).toContain('Müdür Ali');
      expect(names).not.toContain('Zeynep Kaya');
      expect(names).not.toContain('Ayşe Yılmaz');
      expect(res.body.shifts.map((s: any) => s.id)).toEqual([his]);
      expect(res.body.shifts[0]).toMatchObject({ personName: 'Mehmet Demir', membershipId: mehmet.membershipId });
    });

    it('başkasının vardiyası için seçenek istenemez', async () => {
      const his = await shift(mehmet, slot(5, 8));
      await api(ayse).get(`/shift-requests/options?shiftId=${his}`).expect(404);
    });
  });

  describe('saat değişikliği', () => {
    it('personel ister, müdür onaylar, vardiya yeni saate geçer', async () => {
      const id = await shift(ayse, slot(6, 8));
      const wanted = slot(6, 10);
      const req = await api(ayse)
        .post('/shift-requests')
        .send({ type: 'CHANGE', shiftId: id, ...wanted, note: 'Okul var' })
        .expect(201);
      expect(req.body).toMatchObject({ type: 'CHANGE', status: 'PENDING', requesterName: 'Ayşe Yılmaz', note: 'Okul var' });

      const toMgr = (await latest(mgr)).find((n) => n.kind === 'SHIFT_REQUEST_PENDING');
      expect(toMgr).toMatchObject({ entityType: 'SHIFT_REQUEST', entityId: req.body.id });
      expect(toMgr!.title).toContain('Ayşe Yılmaz');

      // Aynı vardiya için ikinci açık talep olmaz.
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(6, 11) }).expect(409);

      const list = await api(mgr).get('/shift-requests').expect(200);
      const row = list.body.find((r: any) => r.id === req.body.id);
      expect(row).toMatchObject({ canDecide: true, problem: null });

      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      const shifts = await api(ayse).get('/shifts').expect(200);
      const changed = shifts.body.find((s: any) => s.id === id);
      expect(new Date(changed.startsAt).toISOString()).toBe(wanted.startsAt);
      expect(new Date(changed.endsAt).toISOString()).toBe(wanted.endsAt);

      const toAyse = (await latest(ayse)).find((n) => n.kind === 'SHIFT_REQUEST_APPROVED');
      expect(toAyse).toMatchObject({ entityId: req.body.id });
      const mine = await api(ayse).get('/shift-requests/mine').expect(200);
      expect(mine.body.find((r: any) => r.id === req.body.id)).toMatchObject({ status: 'APPROVED', direction: 'OUT', canCancel: false });
    });

    it('geçersiz istekler reddedilir', async () => {
      const id = await shift(ayse, slot(7, 8));
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id }).expect(400);
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(7, 8) }).expect(400);
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(7, 8, 30) }).expect(400);
      // Başkasının vardiyası
      const his = await shift(mehmet, slot(7, 18, 4));
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: his, ...slot(7, 19, 4) }).expect(404);
    });

    it('çakışma varsa yönetici görür ve onay 409 verir; ret planı değiştirmez', async () => {
      const id = await shift(ayse, slot(8, 6, 4));
      await shift(ayse, slot(8, 14, 4));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(8, 12, 4) }).expect(201);
      const row = (await api(mgr).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row.problem).toMatch(/Ayşe Yılmaz: aynı saatlerde/);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'REJECTED', note: 'Olmaz' }).expect(201);
      const toAyse = (await latest(ayse)).find((n) => n.kind === 'SHIFT_REQUEST_REJECTED');
      expect(toAyse).toBeDefined();
      const s = (await api(ayse).get('/shifts').expect(200)).body.find((x: any) => x.id === id);
      expect(new Date(s.startsAt).toISOString()).toBe(slot(8, 6, 4).startsAt);
    });

    it('personel açık talebini geri çeker', async () => {
      const id = await shift(ayse, slot(9, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(9, 9) }).expect(201);
      await api(mehmet).post(`/shift-requests/${req.body.id}/cancel`).expect(404);
      await api(ayse).post(`/shift-requests/${req.body.id}/cancel`).expect(201);
      await api(ayse).post(`/shift-requests/${req.body.id}/cancel`).expect(409);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      // Geri çekilince aynı vardiya için yeniden talep açılabilir.
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(9, 10) }).expect(201);
    });
  });

  describe('takas', () => {
    it('iş arkadaşı kabul eder, müdür onaylar, vardiyalar yer değiştirir', async () => {
      const mine = await shift(ayse, slot(10, 8));
      const his = await shift(mehmet, slot(11, 8));
      const req = await api(ayse)
        .post('/shift-requests')
        .send({ type: 'SWAP', shiftId: mine, targetShiftId: his })
        .expect(201);
      expect(req.body).toMatchObject({ status: 'PENDING_PEER', targetName: 'Mehmet Demir', targetShift: { id: his } });

      const offer = (await latest(mehmet)).find((n) => n.kind === 'SHIFT_REQUEST_OFFERED');
      expect(offer).toMatchObject({ entityId: req.body.id });
      expect(offer!.title).toBe('Ayşe Yılmaz vardiya takası istiyor');

      // İş arkadaşı yanıtlamadan yönetici karar veremez.
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      const open = (await api(mgr).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(open).toMatchObject({ status: 'PENDING_PEER', canDecide: false });

      const incoming = (await api(mehmet).get('/shift-requests/mine').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(incoming).toMatchObject({ direction: 'IN', canRespond: true, canCancel: false });

      // Başkası yanıtlayamaz.
      await api(ayse).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(404);
      await api(mehmet).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      expect((await latest(mgr)).find((n) => n.kind === 'SHIFT_REQUEST_PENDING' && n.entityId === req.body.id)!.title).toBe(
        'Ayşe Yılmaz ile Mehmet Demir vardiya takası istiyor',
      );

      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      const all = (await api(A).get(`/shifts?branchId=${A.branchId}&to=${new Date(Date.now() + 20 * DAY).toISOString()}`).expect(200)).body;
      expect(all.find((s: any) => s.id === mine).membershipId).toBe(mehmet.membershipId);
      expect(all.find((s: any) => s.id === his).membershipId).toBe(ayse.membershipId);
      expect((await latest(mehmet)).find((n) => n.kind === 'SHIFT_REQUEST_APPROVED')!.title).toBe('Ayşe Yılmaz ile vardiya takası onaylandı');
    });

    it('iş arkadaşı geri çevirirse talep kapanır ve isteyene haber gider', async () => {
      const mine = await shift(ayse, slot(12, 8));
      const his = await shift(mehmet, slot(13, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: his }).expect(201);
      await api(mehmet).post(`/shift-requests/${req.body.id}/respond`).send({ accept: false }).expect(201);
      await api(mehmet).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(409);
      expect((await latest(ayse)).find((n) => n.kind === 'SHIFT_REQUEST_DECLINED')).toMatchObject({ entityId: req.body.id });
      const row = (await api(ayse).get('/shift-requests/mine').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row.status).toBe('DECLINED');
    });

    it('başka şubenin vardiyası ya da kendi vardiyası ile takas olmaz', async () => {
      const mine = await shift(ayse, slot(14, 8));
      const other = await shift(zeynep, slot(14, 8), kadikoyId);
      const own = await shift(ayse, slot(15, 8));
      await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: other }).expect(404);
      await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: own }).expect(400);
      await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine }).expect(400);
    });

    it('vardiya talep açıldıktan sonra başkasına verilirse onay 409 verir', async () => {
      const mine = await shift(ayse, slot(16, 8));
      const his = await shift(mehmet, slot(17, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: his }).expect(201);
      await api(mehmet).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      await api(A).patch(`/shifts/${his}`).send({ membershipId: mgr.membershipId }).expect(200);
      const row = (await api(mgr2).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row).toBeUndefined(); // başka şubenin müdürü görmez
      const mine2 = (await api(A).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(mine2.problem).toMatch(/değişmiş/);
      await api(A).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
    });
  });

  describe('devir', () => {
    it('iş arkadaşı kabul eder, müdür onaylar, vardiya ona geçer', async () => {
      const mine = await shift(ayse, slot(18, 8));
      const req = await api(ayse)
        .post('/shift-requests')
        .send({ type: 'HANDOVER', shiftId: mine, targetMembershipId: mehmet.membershipId })
        .expect(201);
      expect((await latest(mehmet)).find((n) => n.kind === 'SHIFT_REQUEST_OFFERED')!.title).toBe('Ayşe Yılmaz vardiyasını size devretmek istiyor');
      await api(mehmet).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      const to = `?to=${new Date(Date.now() + 30 * DAY).toISOString()}`;
      const s = (await api(mehmet).get(`/shifts${to}`).expect(200)).body.find((x: any) => x.id === mine);
      expect(s.membershipId).toBe(mehmet.membershipId);
      expect((await api(ayse).get(`/shifts${to}`).expect(200)).body.find((x: any) => x.id === mine)).toBeUndefined();
    });

    it('başka şubede çalışan kişiye ya da kendine devredilemez', async () => {
      const mine = await shift(ayse, slot(19, 8));
      await api(ayse).post('/shift-requests').send({ type: 'HANDOVER', shiftId: mine, targetMembershipId: zeynep.membershipId }).expect(400);
      await api(ayse).post('/shift-requests').send({ type: 'HANDOVER', shiftId: mine, targetMembershipId: ayse.membershipId }).expect(400);
    });
  });

  describe('yetki', () => {
    it('vardiya sorumlusu ve personel talep listesini göremez, karar veremez', async () => {
      await api(lead).get('/shift-requests').expect(403);
      await api(ayse).get('/shift-requests').expect(403);
      const id = await shift(ayse, slot(20, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(20, 9) }).expect(201);
      await api(ayse).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(mgr2).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(404);
    });

    it('müdür kendi talebini onaylayamaz; hesap sahibi onaylar', async () => {
      const id = await shift(mgr, slot(21, 8));
      const req = await api(mgr).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(21, 9) }).expect(201);
      const row = (await api(mgr).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row.canDecide).toBe(false);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      expect((await latest(A as any)).find((n) => n.kind === 'SHIFT_REQUEST_PENDING' && n.entityId === req.body.id)).toBeDefined();
      await api(A).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
    });

    it('başka hesabın talebi görünmez', async () => {
      const id = await shift(ayse, slot(22, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(22, 9) }).expect(201);
      expect((await api(B, B).get('/shift-requests').expect(200)).body).toEqual([]);
      await api(B, B).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(404);
    });

    it('geçmiş vardiya için talep açılamaz', async () => {
      const past = new Date(Date.now() - 2 * HOUR);
      const id = await shift(ayse, { startsAt: past.toISOString(), endsAt: new Date(past.getTime() + HOUR).toISOString() });
      await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(23, 9) }).expect(400);
    });

    it('vardiya silinince talep de gider', async () => {
      const id = await shift(ayse, slot(24, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(24, 9) }).expect(201);
      await api(A).delete(`/shifts/${id}`).expect(200);
      expect((await api(ayse).get('/shift-requests/mine').expect(200)).body.find((r: any) => r.id === req.body.id)).toBeUndefined();
    });
  });
});
