/**
 * Vardiya değişikliği ve takas talepleri (22. aşama): personel kendi
 * vardiyası için saat değişikliği, takas ya da devir ister; takas ve devirde
 * önce iş arkadaşı kabul eder, sonra şubenin vardiya yöneticisi onaylar ve
 * plan değişir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { ShiftRequestsService } from '../src/workforce/shift-requests.service';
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
  let otherBizBranchId: string;
  let deniz: Person; // aynı hesapta başka işletmenin şubesinde
  let regional: Person; // iki şubeyi de kapsayan bölge müdürü (işletme birimi)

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

  /** Hazırlık vardiyası. Günler bugüne göre kaydığı için bazı haftalar 45 saati aşar; o uyarı burada denenmez. */
  async function shift(person: Person, s: { startsAt: string; endsAt: string }, branchId = A.branchId) {
    const res = await api(A).post('/shifts').send({ branchId, membershipId: person.membershipId, ...s, allowWarnings: true }).expect(201);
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
    const biz2 = (await api(A).post('/businesses').send({ name: 'İkinci İşletme' }).expect(201)).body.id;
    otherBizBranchId = (await api(A).post('/branches').send({ businessId: biz2, name: 'Bornova' }).expect(201)).body.id;
    deniz = await invite('Personel', [{ branchId: otherBizBranchId }], 'Deniz Ak');
    regional = await invite('Şube Müdürü', [{ businessId: A.businessId }], 'Bölge Selin');
  });
  afterAll(() => app.close());

  describe('takas seçenekleri', () => {
    it('önce aynı şubedeki, sonra aynı işletmenin diğer şubelerindeki iş arkadaşlarını verir', async () => {
      const mine = await shift(ayse, slot(3, 8));
      const his = await shift(mehmet, slot(4, 8));
      const hers = await shift(zeynep, slot(4, 8), kadikoyId);
      await shift(deniz, slot(4, 8), otherBizBranchId);
      const res = await api(ayse).get(`/shift-requests/options?shiftId=${mine}`).expect(200);
      expect(res.body).toMatchObject({ branchId: A.branchId });
      const names = res.body.colleagues.map((c: any) => c.fullName);
      expect(names).toContain('Mehmet Demir');
      expect(names).toContain('Müdür Ali');
      expect(names).not.toContain('Ayşe Yılmaz');
      // Başka işletmenin şubesinde çalışan listelenmez.
      expect(names).not.toContain('Deniz Ak');
      const z = res.body.colleagues.find((c: any) => c.fullName === 'Zeynep Kaya');
      expect(z).toMatchObject({ otherBranch: true, branchId: kadikoyId, branchName: 'Kadıköy' });
      expect(res.body.colleagues.find((c: any) => c.fullName === 'Mehmet Demir')).toMatchObject({ otherBranch: false, branchId: A.branchId });
      // Aynı şubedekiler önde.
      const firstOther = res.body.colleagues.findIndex((c: any) => c.otherBranch);
      expect(res.body.colleagues.slice(firstOther).every((c: any) => c.otherBranch)).toBe(true);
      const ids = res.body.shifts.map((s: any) => s.id);
      expect(ids).toEqual(expect.arrayContaining([his, hers]));
      expect(res.body.shifts).toHaveLength(2);
      expect(res.body.shifts.find((s: any) => s.id === his)).toMatchObject({ personName: 'Mehmet Demir', membershipId: mehmet.membershipId, otherBranch: false });
      expect(res.body.shifts.find((s: any) => s.id === hers)).toMatchObject({ personName: 'Zeynep Kaya', otherBranch: true, branchName: 'Kadıköy' });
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

    it('başka işletmenin vardiyası ya da kendi vardiyası ile takas olmaz', async () => {
      const mine = await shift(ayse, slot(14, 8));
      const other = await shift(deniz, slot(14, 8), otherBizBranchId);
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

    it('başka işletmede çalışan kişiye ya da kendine devredilemez', async () => {
      const mine = await shift(ayse, slot(19, 8));
      await api(ayse).post('/shift-requests').send({ type: 'HANDOVER', shiftId: mine, targetMembershipId: deniz.membershipId }).expect(400);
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

  describe('şubeler arası takas ve devir', () => {
    const shiftsOf = async () => {
      const q = `from=${new Date().toISOString().slice(0, 10)}&to=${new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10)}`;
      return (await api(A).get(`/shifts?${q}`).expect(200)).body as any[];
    };

    it('takas: iş arkadaşı kabul eder, iki şubenin müdürü ayrı ayrı onaylar, sonra plan değişir', async () => {
      const mine = await shift(ayse, slot(25, 8));
      const hers = await shift(zeynep, slot(26, 8), kadikoyId);
      const req = await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: hers }).expect(201);
      expect(req.body).toMatchObject({ status: 'PENDING_PEER', crossBranch: true, targetBranchId: kadikoyId, targetBranchName: 'Kadıköy', branchName: 'Merkez' });
      const offer = (await latest(zeynep)).find((n) => n.kind === 'SHIFT_REQUEST_OFFERED' && n.entityId === req.body.id);
      expect(offer).toBeDefined();
      await api(zeynep).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);

      // İki şubenin müdürüne de haber gider.
      for (const m of [mgr, mgr2]) {
        const n = (await latest(m)).find((x) => x.kind === 'SHIFT_REQUEST_PENDING' && x.entityId === req.body.id);
        expect(n?.title).toContain('şubeler arası');
      }
      const row1 = (await api(mgr).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row1).toMatchObject({ canDecide: true, problem: null });
      expect(row1.awaitingBranches.map((b: any) => b.name)).toEqual(['Merkez', 'Kadıköy']);
      // Kadıköy müdürü de görür (şube süzgeciyle de).
      const row2 = (await api(mgr2).get(`/shift-requests?branchId=${kadikoyId}`).expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row2).toMatchObject({ canDecide: true });

      // Merkez onaylar: talep açık kalır, plan değişmez.
      const half = await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      expect(half.body.status).toBe('PENDING');
      expect(half.body.sourceApprovedAt).not.toBeNull();
      expect(half.body.awaitingBranches.map((b: any) => b.name)).toEqual(['Kadıköy']);
      expect((await shiftsOf()).find((x) => x.id === mine).membershipId).toBe(ayse.membershipId);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      expect((await api(mgr).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id).canDecide).toBe(false);
      const nudge = (await latest(mgr2)).find((x) => x.kind === 'SHIFT_REQUEST_PENDING' && x.entityId === req.body.id);
      expect(nudge?.title).toContain('Merkez şubesi onayladı');

      // Kadıköy onaylar: vardiyalar yer değiştirir, şubeleri aynı kalır.
      const done = await api(mgr2).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      expect(done.body.status).toBe('APPROVED');
      const all = await shiftsOf();
      expect(all.find((x) => x.id === mine)).toMatchObject({ membershipId: zeynep.membershipId, branchId: A.branchId });
      expect(all.find((x) => x.id === hers)).toMatchObject({ membershipId: ayse.membershipId, branchId: kadikoyId });
      expect((await latest(ayse)).find((n) => n.kind === 'SHIFT_REQUEST_APPROVED' && n.entityId === req.body.id)).toBeDefined();
      expect((await latest(zeynep)).find((n) => n.kind === 'SHIFT_REQUEST_APPROVED' && n.entityId === req.body.id)).toBeDefined();
    });

    it('devir: iki şubeyi de kapsayan müdür bir kez onaylar, vardiya kendi şubesinde kalır', async () => {
      const mine = await shift(ayse, slot(27, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'HANDOVER', shiftId: mine, targetMembershipId: zeynep.membershipId }).expect(201);
      expect(req.body).toMatchObject({ crossBranch: true, targetBranchName: 'Kadıköy' });
      await api(zeynep).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      const done = await api(regional).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      expect(done.body.status).toBe('APPROVED');
      expect((await shiftsOf()).find((x) => x.id === mine)).toMatchObject({ membershipId: zeynep.membershipId, branchId: A.branchId });
    });

    it('karşı şubenin müdürü reddederse talep kapanır, plan değişmez', async () => {
      const mine = await shift(ayse, slot(28, 8));
      const hers = await shift(zeynep, slot(29, 8), kadikoyId);
      const req = await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: hers }).expect(201);
      await api(zeynep).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      const rej = await api(mgr2).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'REJECTED', note: 'Kadıköy o gün kalabalık' }).expect(201);
      expect(rej.body).toMatchObject({ status: 'REJECTED', decisionNote: 'Kadıköy o gün kalabalık' });
      const all = await shiftsOf();
      expect(all.find((x) => x.id === mine).membershipId).toBe(ayse.membershipId);
      expect(all.find((x) => x.id === hers).membershipId).toBe(zeynep.membershipId);
    });

    it('devralanın kendi şubesinde aynı saatte vardiyası varsa onaylanamaz', async () => {
      const when = slot(30, 8);
      const mine = await shift(ayse, when);
      await shift(zeynep, slot(30, 10, 4), kadikoyId);
      const req = await api(ayse).post('/shift-requests').send({ type: 'HANDOVER', shiftId: mine, targetMembershipId: zeynep.membershipId }).expect(201);
      await api(zeynep).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      const row = (await api(mgr2).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(row.problem).toMatch(/Zeynep Kaya: aynı saatlerde/);
      await api(mgr2).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
    });

    it('talepte olmayan şubenin müdürü ve vardiya sorumlusu karar veremez', async () => {
      const mine = await shift(mehmet, slot(31, 8));
      const his = await shift(ayse, slot(32, 8));
      const req = await api(mehmet).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: his }).expect(201);
      expect(req.body.crossBranch).toBe(false);
      await api(ayse).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(201);
      await api(mgr2).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(404);
      await api(lead).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(mehmet).post(`/shift-requests/${req.body.id}/cancel`).expect(201);
    });
  });

  // En sonda: süre kontrolü hesabın bütün açık taleplerine bakar.
  describe('kendiliğinden kapanma', () => {
    const svc = () => app.get(ShiftRequestsService);
    const later = (hours: number) => new Date(Date.now() + hours * HOUR);
    const mineRow = async (p: Person, id: string) => (await api(p).get('/shift-requests/mine').expect(200)).body.find((r: any) => r.id === id);

    it('iş arkadaşı 48 saat yanıt vermezse takas teklifi kapanır, iki tarafa haber gider', async () => {
      const mine = await shift(ayse, slot(33, 8));
      const his = await shift(mehmet, slot(34, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'SWAP', shiftId: mine, targetShiftId: his }).expect(201);
      expect(req.body.expiresReason).toBe('PEER_TIMEOUT');
      const left = new Date(req.body.expiresAt).getTime() - Date.now();
      expect(left).toBeGreaterThan(47 * HOUR);
      expect(left).toBeLessThanOrEqual(48 * HOUR);

      expect((await svc().expireAccount(A.accountId, later(47))).map((c) => c.id)).not.toContain(req.body.id);
      const closed = await svc().expireAccount(A.accountId, later(49));
      expect(closed).toContainEqual({ id: req.body.id, reason: 'PEER_TIMEOUT' });
      // İkinci çalıştırma aynı talebi yeniden kapatmaz.
      expect((await svc().expireAccount(A.accountId, later(49))).map((c) => c.id)).not.toContain(req.body.id);

      const row = await mineRow(ayse, req.body.id);
      expect(row).toMatchObject({ status: 'EXPIRED', expiredReason: 'PEER_TIMEOUT', canCancel: false });
      expect(row.expiredReasonText).toContain('48 saat');
      const toAyse = (await latest(ayse)).find((n) => n.kind === 'SHIFT_REQUEST_EXPIRED' && n.entityId === req.body.id);
      expect(toAyse?.title).toBe('Vardiya takası talebiniz kendiliğinden kapandı');
      expect((await latest(mehmet)).find((n) => n.kind === 'SHIFT_REQUEST_EXPIRED' && n.entityId === req.body.id)).toBeDefined();
      // Talep yönetici onayına hiç düşmediği için yöneticiye haber gitmez.
      expect((await latest(mgr)).find((n) => n.kind.startsWith('SHIFT_REQUEST_EXPIRED') && n.entityId === req.body.id)).toBeUndefined();
      await api(mehmet).post(`/shift-requests/${req.body.id}/respond`).send({ accept: true }).expect(409);
    });

    it('yönetici 72 saat karar vermezse talep kapanır, yöneticiye de haber gider', async () => {
      const id = await shift(ayse, slot(35, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(35, 10) }).expect(201);
      expect(req.body.expiresReason).toBe('MANAGER_TIMEOUT');
      expect((await svc().expireAccount(A.accountId, later(71))).map((c) => c.id)).not.toContain(req.body.id);
      expect(await svc().expireAccount(A.accountId, later(73))).toContainEqual({ id: req.body.id, reason: 'MANAGER_TIMEOUT' });
      expect((await latest(mgr)).find((n) => n.kind === 'SHIFT_REQUEST_EXPIRED_MANAGER' && n.entityId === req.body.id)).toBeDefined();
      const done = (await api(mgr).get('/shift-requests?state=DONE').expect(200)).body.find((r: any) => r.id === req.body.id);
      expect(done).toMatchObject({ status: 'EXPIRED', canDecide: false });
      expect((await api(mgr).get('/shift-requests').expect(200)).body.find((r: any) => r.id === req.body.id)).toBeUndefined();
      const res = await api(mgr).post(`/shift-requests/${req.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      expect(res.body.message).toMatch(/süresi doldu/);
    });

    it('vardiya başlayınca talep kapanır', async () => {
      const when = slot(2, 8);
      const id = await shift(ayse, when);
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(2, 10) }).expect(201);
      expect(req.body.expiresReason).toBe('SHIFT_STARTED');
      expect(new Date(req.body.expiresAt).toISOString()).toBe(when.startsAt);
      const start = new Date(when.startsAt).getTime();
      expect((await svc().expireAccount(A.accountId, new Date(start - 60_000))).map((c) => c.id)).not.toContain(req.body.id);
      expect(await svc().expireAccount(A.accountId, new Date(start + 60_000))).toContainEqual({ id: req.body.id, reason: 'SHIFT_STARTED' });
      expect((await mineRow(ayse, req.body.id)).expiredReasonText).toMatch(/Vardiya başladı/);
    });

    it('zamanlayıcı bütün hesaplardaki açık taleplere bakar', async () => {
      const id = await shift(ayse, slot(36, 8));
      const req = await api(ayse).post('/shift-requests').send({ type: 'CHANGE', shiftId: id, ...slot(36, 10) }).expect(201);
      expect(await svc().expireDue(later(73))).toBeGreaterThanOrEqual(1);
      expect((await mineRow(ayse, req.body.id)).status).toBe('EXPIRED');
    });
  });
});
