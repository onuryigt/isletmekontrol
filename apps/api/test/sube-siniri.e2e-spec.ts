/**
 * Okuma uçlarında şube sınırı: istekte verilen şube, işletme ya da kişi
 * görülebilen kümeyi daraltır, hiçbir zaman genişletmez. Hesap sahibi, tek
 * şubeli müdür, iki şubeli müdür, personel ve başka hesapla denenir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';

import { ReportDeliveryScheduler } from '../src/report-delivery/report-delivery.scheduler';
import { as, createTestApp, pauseOtherReportSubscriptions, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - back * DAY));

interface Person {
  token: string;
  membershipId: string;
  email: string;
}

describe('okuma uçlarında şube sınırı', () => {
  let app: INestApplication;
  const sent: { to: string; subject: string }[] = [];
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let modaId: string;
  let otherBusinessId: string;
  let otherBranchId: string;
  let mgr: Person; // yalnız Merkez
  let two: Person; // Merkez ve Kadıköy
  let ali: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let cemMgr: Person; // Kadıköy müdürü
  let ownerMemberId: string;
  const NONE = '00000000-0000-4000-8000-000000000000';

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string, account = A): Promise<Person> {
    const roles = await api(account, account).get('/roles').expect(200);
    const roleId = roles.body.find((r: { name: string }) => r.name === roleName).id;
    const email = uniqueEmail('sinir');
    const inv = await api(account, account).post('/invitations').send({ email, roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, email };
  }

  async function count(businessId: string, branchId: string) {
    const tpl = await api(A).post('/counts/templates')
      .send({ businessId, branchId, name: 'Kapanış', items: [{ kind: 'CASH', name: 'Kasa', openingAmount: 500, tolerance: 10 }] }).expect(201);
    await api(A).post('/counts')
      .send({ templateId: tpl.body.id, branchId, businessDate: istDay(0), entries: [{ itemId: tpl.body.items[0].id, counted: 400 }] }).expect(201);
  }

  beforeAll(async () => {
    app = await createTestApp({ mail: { send: async (m: { to: string; subject: string }) => void sent.push(m) } });
    A = await signup(app, 'Sınır Kafe');
    B = await signup(app, 'Başka Kafe');
    const branch = async (businessId: string, name: string) => (await api(A).post('/branches').send({ businessId, name }).expect(201)).body.id as string;
    kadikoyId = await branch(A.businessId, 'Kadıköy');
    modaId = await branch(A.businessId, 'Moda');
    otherBusinessId = (await api(A).post('/businesses').send({ name: 'İkinci İşletme' }).expect(201)).body.id;
    otherBranchId = await branch(otherBusinessId, 'Göztepe');
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    two = await invite('Şube Müdürü', [{ branchId: A.branchId }, { branchId: kadikoyId }], 'Müdür İkişube');
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    cemMgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    ownerMemberId = (await api(A).get('/members').expect(200)).body.find((m: { user: { email: string } }) => m.user.email.toLowerCase() === A.email.toLowerCase()).id;
    for (const [b, id] of [[A.businessId, A.branchId], [A.businessId, kadikoyId], [A.businessId, modaId], [otherBusinessId, otherBranchId]]) await count(b, id);
  }, 120_000);
  afterAll(() => app.close());

  describe('sayım raporu', () => {
    const seen = async (p: { token: string }, query = '', account = A) => {
      const res = await api(p, account).get(`/counts?from=${istDay(1)}&to=${istDay(0)}${query}`).expect(200);
      return (res.body.sessions as { branchId: string }[]).map((s) => s.branchId).sort();
    };
    const ids = (...x: string[]) => [...x].sort();

    it('süzgeçsiz liste kişinin şubeleriyle sınırlıdır', async () => {
      expect(await seen(A)).toEqual(ids(A.branchId, kadikoyId, modaId, otherBranchId));
      expect(await seen(mgr)).toEqual([A.branchId]);
      expect(await seen(two)).toEqual(ids(A.branchId, kadikoyId));
    });

    it('istenen şube listeyi yalnız daraltır', async () => {
      expect(await seen(A, `&branchId=${modaId}`)).toEqual([modaId]);
      expect(await seen(mgr, `&branchId=${A.branchId}`)).toEqual([A.branchId]);
      expect(await seen(two, `&branchId=${kadikoyId}`)).toEqual([kadikoyId]);
    });

    it('tek şubeli müdür başka şubenin sayımını isteyemez', async () => {
      expect(await seen(mgr, `&branchId=${kadikoyId}`)).toEqual([]);
      expect(await seen(mgr, `&branchId=${otherBranchId}`)).toEqual([]);
      expect(await seen(mgr, `&branchId=${NONE}`)).toEqual([]);
    });

    it('iki şubeli müdür üçüncü şubenin sayımını isteyemez', async () => {
      expect(await seen(two, `&branchId=${modaId}`)).toEqual([]);
    });

    it('işletme süzgeci de kapsamı genişletmez, şubeyle birlikte kesişir', async () => {
      expect(await seen(mgr, `&businessId=${A.businessId}`)).toEqual([A.branchId]);
      expect(await seen(mgr, `&businessId=${otherBusinessId}`)).toEqual([]);
      expect(await seen(A, `&businessId=${otherBusinessId}`)).toEqual([otherBranchId]);
      expect(await seen(A, `&businessId=${otherBusinessId}&branchId=${kadikoyId}`)).toEqual([]);
    });

    it('personel rapora erişemez, başka hesap hiçbir satır görmez', async () => {
      await api(ali).get(`/counts?from=${istDay(1)}&to=${istDay(0)}&branchId=${A.branchId}`).expect(403);
      expect(await seen(B, `&branchId=${A.branchId}`, B)).toEqual([]);
    });
  });

  describe('genel bakıştaki sayım farkları', () => {
    const diffs = async (p: { token: string }, branchId?: string) => {
      const res = await api(p).get(`/overview/today${branchId ? `?branchId=${branchId}` : ''}`).expect(200);
      return (res.body.attention.items as { kind: string; branchId: string }[]).filter((i) => i.kind === 'COUNT_DIFF').map((i) => i.branchId);
    };

    it('kendi şubesinde görünür, istenen başka şubede görünmez', async () => {
      expect(await diffs(A, kadikoyId)).toEqual([kadikoyId]);
      expect(await diffs(mgr)).toEqual([A.branchId]);
      expect(await diffs(mgr, kadikoyId)).toEqual([]);
      expect(await diffs(two, kadikoyId)).toEqual([kadikoyId]);
      expect(await diffs(two, modaId)).toEqual([]);
    });
  });

  describe('kapsam dışındaki şubenin adı', () => {
    const title = async (p: { token: string }, branchId: string, account = A) =>
      (await api(p, account).get(`/shift-list?from=${istDay(1)}&to=${istDay(0)}&branchId=${branchId}`).expect(200)).body.title as string;

    it('vardiya listesinin başlığında yazmaz', async () => {
      expect(await title(A, modaId)).toBe('Sınır Kafe · Moda');
      expect(await title(two, kadikoyId)).toBe('Sınır Kafe · Kadıköy');
      expect(await title(mgr, kadikoyId)).toBe('Tüm şubeler');
      expect(await title(two, modaId)).toBe('Tüm şubeler');
      expect(await title(B, modaId, B)).toBe('Tüm şubeler');
    });

    it('yalnız kendi vardiyasını gören kişi boş haftada da kendi şubesinin adını görür', async () => {
      await api(A).post('/roles').send({ name: 'Dar Rol', permissions: [{ permission: 'SHIFT_VIEW', scope: 'OWN' }] }).expect(201);
      const narrow = await invite('Dar Rol', [{ branchId: A.branchId }], 'Dar Kişi');
      expect(await title(narrow, A.branchId)).toBe('Sınır Kafe · Merkez');
      expect(await title(narrow, kadikoyId)).toBe('Tüm şubeler');
      // Sonraki alıcı listesi testleri aynı kadroyla çalışsın.
      await api(A).delete(`/members/${narrow.membershipId}`);
    });

    it('eğitim raporunda olmayan şube gibi yanıtlanır', async () => {
      expect((await api(A).get(`/training/report?branchId=${modaId}`).expect(200)).body.scope).toBe('Moda');
      expect((await api(two).get(`/training/report?branchId=${kadikoyId}`).expect(200)).body.scope).toBe('Kadıköy');
      const out = await api(mgr).get(`/training/report?branchId=${modaId}`).expect(404);
      expect(out.body.message).toBe((await api(mgr).get(`/training/report?branchId=${NONE}`).expect(404)).body.message);
      await api(two).get(`/training/report?branchId=${otherBranchId}`).expect(404);
    });
  });

  describe('rapor aboneliği alıcıları', () => {
    type Option = { id: string; name: string; email: string; role: string; savedOnly: boolean };
    const options = async (p: { token: string }, account = A) => (await api(p, account).get('/report-subscriptions/recipients').expect(200)).body as Option[];
    const names = async (p: { token: string }) => (await options(p)).map((o) => o.name).sort();
    const body = (memberIds: string[], over: object = {}) => ({ name: 'Günlük ciro', sections: ['totals'], frequency: 'DAILY', sendHour: 8, memberIds, emails: [], branchId: A.branchId, ...over });
    let subId: string;

    it('üye listesinde görülen kişilerle aynıdır', async () => {
      expect(await options(A)).toHaveLength(6);
      expect(await names(mgr)).toEqual(['Ali Merkez', 'Müdür Merkez', 'Müdür İkişube'].sort());
      expect(await names(two)).toEqual(['Ali Merkez', 'Cem Kadıköy', 'Müdür Kadıköy', 'Müdür Merkez', 'Müdür İkişube'].sort());
      for (const p of [mgr, two]) {
        const members = (await api(p).get('/members').expect(200)).body as { id: string }[];
        expect((await options(p)).map((o) => o.id).sort()).toEqual(members.map((m) => m.id).sort());
      }
      await api(ali).get('/report-subscriptions/recipients').expect(403);
      expect((await options(B, B)).map((o) => o.email.toLowerCase())).toEqual([B.email.toLowerCase()]);
    });

    it('görülmeyen kişi alıcı yapılamaz; yanıt olmayan kişiyle aynıdır, ad vermez', async () => {
      const unknown = await api(mgr).post('/report-subscriptions').send(body([NONE])).expect(400);
      for (const id of [cem.membershipId, cemMgr.membershipId, ownerMemberId]) {
        for (const path of ['/report-subscriptions', '/report-subscriptions/preview']) {
          const res = await api(mgr).post(path).send(body([mgr.membershipId, id])).expect(400);
          expect(res.body.message).toBe(unknown.body.message);
        }
      }
      expect((await api(mgr).get('/report-subscriptions').expect(200)).body).toEqual([]);
    });

    it('kayıtlı abonelikteki kapsam dışı kişi listede kalır, abonelik düzenlenip kaydedilir', async () => {
      subId = (await api(mgr).post('/report-subscriptions').send(body([mgr.membershipId, two.membershipId])).expect(201)).body.id;
      // Eskiden kaydedilmiş abonelik: hesap sahibi de alıcı.
      const db = new Client({ connectionString: testEnv().ownerUrl });
      await db.connect();
      await db.query('UPDATE report_subscriptions SET member_ids = array_append(member_ids, $2::uuid) WHERE id = $1', [subId, ownerMemberId]);
      await db.end();

      const saved = (await options(mgr)).filter((o) => o.savedOnly);
      expect(saved).toEqual([expect.objectContaining({ id: ownerMemberId, role: '', email: expect.any(String) })]);
      expect((await options(mgr)).some((o) => o.id === cem.membershipId)).toBe(false);
      // Başkasının aboneliği listeyi genişletmez.
      expect((await options(cemMgr)).some((o) => o.id === ownerMemberId)).toBe(false);

      const all = [mgr.membershipId, two.membershipId, ownerMemberId];
      const upd = await api(mgr).put(`/report-subscriptions/${subId}`).send(body(all, { name: 'Sabah cirosu' })).expect(200);
      expect(upd.body).toMatchObject({ name: 'Sabah cirosu' });
      expect([...upd.body.memberIds].sort()).toEqual([...all].sort());
      await api(mgr).put(`/report-subscriptions/${subId}`).send(body([...all, cemMgr.membershipId])).expect(400);
      await api(mgr).post('/report-subscriptions/preview').send(body(all)).expect(200);
    });

    it('kayıtlı kapsam dışı alıcı yeni aboneliğe, başka aboneliğe ya da başka kapsama taşınamaz', async () => {
      const unknown = (await api(mgr).post('/report-subscriptions').send(body([NONE])).expect(400)).body.message;
      const created = await api(mgr).post('/report-subscriptions').send(body([mgr.membershipId, ownerMemberId])).expect(400);
      expect(created.body.message).toBe(unknown);
      const other = (await api(mgr).post('/report-subscriptions').send(body([mgr.membershipId])).expect(201)).body.id;
      expect((await api(mgr).put(`/report-subscriptions/${other}`).send(body([mgr.membershipId, ownerMemberId])).expect(400)).body.message).toBe(unknown);
      await api(mgr).delete(`/report-subscriptions/${other}`).expect(204);
      // Aynı abonelikte de kapsam değişirse kişi taşınmaz; kayıt olduğu gibi kalır.
      const before = (await api(A).get('/report-subscriptions').expect(200)).body.find((s: { id: string }) => s.id === subId);
      expect((await api(mgr).put(`/report-subscriptions/${subId}`).send(body([mgr.membershipId, ownerMemberId], { branchId: undefined })).expect(400)).body.message).toBe(unknown);
      expect((await api(A).get('/report-subscriptions').expect(200)).body.find((s: { id: string }) => s.id === subId)).toEqual(before);
    });

    it('işletme yöneticisi başka işletmenin aboneliğini görmez, değiştirmez; kapsamındakini yönetir', async () => {
      const bm = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Yönetici Bir');
      const bm2 = await invite('İşletme Yöneticisi', [{ businessId: otherBusinessId }], 'Yönetici İki');
      const make = async (p: Person | SignedUp, scope: object, memberIds: string[]) =>
        (await api(p).post('/report-subscriptions').send(body(memberIds, { branchId: undefined, ...scope })).expect(201)).body.id as string;
      const foreign = [
        await make(bm2, { businessId: otherBusinessId }, [bm2.membershipId]),
        await make(bm2, { branchId: otherBranchId }, [bm2.membershipId]),
        await make(A, {}, [ownerMemberId]), // Hesabın bütün işletmeleri.
      ];
      const inScope = [subId, await make(A, { businessId: A.businessId }, [ownerMemberId])];
      const own = await make(bm, {}, [bm.membershipId]);

      const listed = async (p: { token: string }) => ((await api(p).get('/report-subscriptions').expect(200)).body as { id: string }[]).map((s) => s.id).sort();
      expect(await listed(bm)).toEqual([...inScope, own].sort());
      expect(await listed(bm2)).toEqual(foreign.slice(0, 2).sort());
      expect(await listed(A)).toEqual([...inScope, ...foreign, own].sort());
      expect((await options(bm)).some((o) => o.name === 'Yönetici İki')).toBe(false);

      for (const id of foreign) {
        await api(bm).get(`/report-subscriptions/${id}/preview`).expect(404);
        await api(bm).get(`/report-subscriptions/${id}/deliveries`).expect(404);
        await api(bm).put(`/report-subscriptions/${id}`).send(body([bm.membershipId])).expect(404);
        await api(bm).patch(`/report-subscriptions/${id}/active`).send({ active: false }).expect(404);
        await api(bm).post(`/report-subscriptions/${id}/test`).expect(404);
        await api(bm).delete(`/report-subscriptions/${id}`).expect(404);
      }
      await api(bm).get(`/report-subscriptions/${subId}/preview`).expect(200);
      await api(bm).delete(`/report-subscriptions/${inScope[1]}`).expect(204);
      for (const id of foreign) await api(A).delete(`/report-subscriptions/${id}`).expect(204);
      await api(A).delete(`/report-subscriptions/${own}`).expect(204);
    });

    it('tek işletmeli hesapta işletme yöneticisi bütün abonelikleri görür', async () => {
      const bm = await invite('İşletme Yöneticisi', [{ businessId: B.businessId }], 'Yönetici B', B);
      const me = (await options(B, B))[0].id;
      const id = (await api(B, B).post('/report-subscriptions').send(body([me], { branchId: undefined })).expect(201)).body.id;
      expect((await api(bm, B).get('/report-subscriptions').expect(200)).body.map((s: { id: string }) => s.id)).toEqual([id]);
      await api(B, B).delete(`/report-subscriptions/${id}`).expect(204);
    });

    it('zamanlı gönderim kayıtlı bütün alıcılara gider', async () => {
      const sub = (await api(mgr).get('/report-subscriptions').expect(200)).body.find((s: { id: string }) => s.id === subId);
      await pauseOtherReportSubscriptions(A.accountId);
      sent.length = 0;
      await app.get(ReportDeliveryScheduler).tick(new Date(new Date(sub.nextRunAt).getTime() + 60_000));
      // Zamanlayıcı bütün hesapları gezer; ortak veritabanında başka test dosyasının abonelikleri de olabilir.
      const mine = sent.filter((m) => m.subject.startsWith(`${sub.name} · `));
      expect(mine.map((m) => m.to.toLowerCase()).sort()).toEqual([mgr.email, two.email, A.email].map((e) => e.toLowerCase()).sort());
    });
  });
});
