/**
 * 33. aşama: gün sonu kör sayım. Yönetici şablon tanımlar; personel kendi
 * şubesinde sayar ve beklenen değeri ya da farkı hiç görmez; yönetici farkı
 * görür, fark çıkınca bildirim alır, sayımı geçersiz sayabilir. Satış modülü
 * kapalıyken nakitte beklenen hesaplanmaz. Hesaplar ve şubeler arası ayrım
 * ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { CountsService } from '../src/counts/counts.service';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);

interface Person {
  token: string;
  membershipId: string;
}

describe('gün sonu kör sayım', () => {
  let app: INestApplication;
  let service: CountsService;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ali: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let mgr: Person; // Merkez şube müdürü
  let templateId: string;
  let items: Record<string, string>;
  let firstId: string;
  let secondId: string;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D1 = istDay(3); // ilk sayım günü
  const D2 = istDay(2); // ikinci sayım günü

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('sayim'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function pushSales(branchId: string, sales: object[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${++saleNo}`, kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `s${++saleNo}`, ...s })) })
      .expect(200);
  }

  const entries = (v: { kasa: number; cikis?: { amount: number; note: string }[]; sut: number; sutGelen?: number; simit: number; pecete: number }) => [
    { itemId: items.Kasa, counted: v.kasa, cashOuts: v.cikis },
    { itemId: items['Süt'], counted: v.sut, received: v.sutGelen },
    { itemId: items.Simit, counted: v.simit },
    { itemId: items['Peçete'], counted: v.pecete },
  ];

  beforeAll(async () => {
    app = await createTestApp();
    service = app.get(CountsService);
    A = await signup(app, 'Sayım Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
  });
  afterAll(() => app.close());

  describe('şablonlar', () => {
    it('kural dışı kalemler reddedilir', async () => {
      const base = { businessId: A.businessId, name: 'Hatalı' };
      await api(A).post('/counts/templates').send({ ...base, items: [{ kind: 'CASH', name: 'Kasa', expectation: 'PREVIOUS' }] }).expect(400);
      await api(A).post('/counts/templates').send({ ...base, items: [{ kind: 'ITEM', name: 'Simit', expectation: 'SALES' }] }).expect(400);
      await api(A).post('/counts/templates').send({ ...base, items: [] }).expect(400);
    });

    it('hesap sahibi işletme geneli şablon tanımlar', async () => {
      const res = await api(A)
        .post('/counts/templates')
        .send({
          businessId: A.businessId,
          name: 'Kapanış',
          items: [
            { kind: 'CASH', name: 'Kasa', openingAmount: 500, tolerance: 10 },
            { kind: 'ITEM', name: 'Süt', unit: 'lt', expectation: 'PREVIOUS' },
            { kind: 'ITEM', name: 'Simit', unit: 'adet', expectation: 'SALES', productMatch: [' simit ', 'SMT-1', 'Simit'], tolerance: 1 },
            { kind: 'ITEM', name: 'Peçete', unit: 'paket' },
          ],
        })
        .expect(201);
      expect(res.body).toMatchObject({ name: 'Kapanış', branchId: null, canEdit: true });
      expect(res.body.items.map((i: any) => [i.name, i.expectation])).toEqual([
        ['Kasa', 'SALES'],
        ['Süt', 'PREVIOUS'],
        ['Simit', 'SALES'],
        ['Peçete', 'NONE'],
      ]);
      expect(res.body.items[0]).toMatchObject({ openingAmount: 500, tolerance: 10 });
      expect(res.body.items[2].productMatch).toEqual(['simit', 'SMT-1']);
      templateId = res.body.id;
      items = Object.fromEntries(res.body.items.map((i: any) => [i.name, i.id]));
    });

    it('şube müdürü yalnızca kendi şubesine şablon tanımlar, genel şablonu değiştiremez', async () => {
      const one = [{ kind: 'ITEM', name: 'Çay', unit: 'kg' }];
      await api(mgr).post('/counts/templates').send({ businessId: A.businessId, name: 'Genel', items: one }).expect(403);
      await api(mgr).post('/counts/templates').send({ businessId: A.businessId, branchId: kadikoyId, name: 'Kadıköy', items: one }).expect(403);
      const own = await api(mgr).post('/counts/templates').send({ businessId: A.businessId, branchId: A.branchId, name: 'Merkez depo', items: one }).expect(201);
      expect(own.body).toMatchObject({ branchName: expect.any(String), canEdit: true });
      await api(mgr).put(`/counts/templates/${templateId}`).send({ name: 'x' }).expect(403);
      const list = await api(mgr).get('/counts/templates').expect(200);
      expect(list.body.map((t: any) => [t.name, t.canEdit])).toEqual([
        ['Kapanış', false],
        ['Merkez depo', true],
      ]);
      await api(mgr).delete(`/counts/templates/${own.body.id}`).expect(204);
    });

    it('personel ve başka hesap şablonları yönetemez', async () => {
      await api(ali).get('/counts/templates').expect(403);
      await api(ali).post('/counts/templates').send({ businessId: A.businessId, name: 'x', items: [{ kind: 'ITEM', name: 'a' }] }).expect(403);
      expect((await api(B, B).get('/counts/templates').expect(200)).body).toEqual([]);
      await api(B, B).put(`/counts/templates/${templateId}`).send({ name: 'x' }).expect(404);
    });
  });

  describe('personel kör sayımı', () => {
    it('personel şablonu beklenen değer olmadan görür', async () => {
      service.now = () => ist(D1, '23:00');
      const res = await api(ali).get('/counts/my').expect(200);
      expect(res.body.branches).toHaveLength(1);
      const b = res.body.branches[0];
      expect(b).toMatchObject({ id: A.branchId, today: D1 });
      expect(b.templates[0].items).toHaveLength(4);
      for (const i of b.templates[0].items) expect(Object.keys(i).sort()).toEqual(['id', 'kind', 'name', 'unit']);
      expect(JSON.stringify(res.body)).not.toMatch(/expect|opening|tolerance|productMatch/);
    });

    it('ilk gün: satışlar gelir, sayım girilir, yanıtta fark yok', async () => {
      await pushSales(A.branchId, [
        {
          soldAt: ist(D1, '10:00').toISOString(),
          total: 100,
          items: [{ name: 'Simit', quantity: 5, unitPrice: 20 }],
          payments: [{ method: 'CASH', amount: 100 }],
        },
        { soldAt: ist(D1, '11:00').toISOString(), total: 50, payments: [{ method: 'CARD', amount: 50 }] },
      ]);
      const res = await api(ali)
        .post('/counts')
        .send({ templateId, branchId: A.branchId, businessDate: D1, entries: entries({ kasa: 590, cikis: [{ amount: 20, note: 'Tedarikçi' }], sut: 10, simit: 20, pecete: 3 }) })
        .expect(201);
      expect(Object.keys(res.body).sort()).toEqual(['businessDate', 'id', 'items', 'submittedAt']);
      firstId = res.body.id;
      await api(ali)
        .post('/counts')
        .send({ templateId, branchId: A.branchId, businessDate: D1, entries: entries({ kasa: 1, sut: 1, simit: 1, pecete: 1 }) })
        .expect(409);
      const my = await api(ali).get('/counts/my').expect(200);
      expect(my.body.branches[0].templates[0].counts).toEqual([
        expect.objectContaining({ id: firstId, businessDate: D1, countedByName: 'Ali Merkez', mine: true }),
      ]);
    });

    it('eksik, yabancı ya da tekrar eden kalem, yanlış tür ve izin dışı gün reddedilir', async () => {
      service.now = () => ist(D2, '22:00');
      const full = entries({ kasa: 1, sut: 1, simit: 1, pecete: 1 });
      const post = (body: object) => api(ali).post('/counts').send({ templateId, branchId: A.branchId, businessDate: D2, ...body });
      await post({ entries: full.slice(1) }).expect(400);
      await post({ entries: [...full, { itemId: full[0].itemId, counted: 2 }] }).expect(400);
      await post({ entries: [...full.slice(1), { itemId: '00000000-0000-4000-8000-000000000000', counted: 1 }] }).expect(400);
      await post({ entries: [{ ...full[0], received: 3 }, ...full.slice(1)] }).expect(400);
      await post({ entries: [full[0], { ...full[1], cashOuts: [{ amount: 1, note: 'x' }] }, ...full.slice(2)] }).expect(400);
      await post({ businessDate: istDay(10), entries: full }).expect(400);
    });

    it('başka şubenin personeli bu şubede sayım giremez, yönetici uçlarını göremez', async () => {
      await api(cem)
        .post('/counts')
        .send({ templateId, branchId: A.branchId, businessDate: D2, entries: entries({ kasa: 1, sut: 1, simit: 1, pecete: 1 }) })
        .expect(403);
      await api(ali).get('/counts').expect(403);
      await api(ali).get(`/counts/${firstId}`).expect(403);
    });

    it('ikinci gün: farklar çıkar, şube müdürü bildirim alır, sayan almaz', async () => {
      await pushSales(A.branchId, [
        {
          soldAt: ist(D2, '09:00').toISOString(),
          total: 200,
          items: [{ name: 'SİMİT', quantity: 8, unitPrice: 25 }],
          payments: [{ method: 'CASH', amount: 200 }],
        },
        {
          soldAt: ist(D2, '12:00').toISOString(),
          total: -30,
          type: 'RETURN',
          items: [{ name: 'Simit tost', code: 'SMT-1', quantity: -1, unitPrice: 30 }],
          payments: [{ method: 'CASH', amount: -30 }],
        },
        { soldAt: ist(D2, '13:00').toISOString(), total: 40, status: 'CANCELLED', payments: [{ method: 'CASH', amount: 40 }] },
        { soldAt: ist(D2, '23:30').toISOString(), total: 999, payments: [{ method: 'CASH', amount: 999 }] },
      ]);
      const res = await api(ali)
        .post('/counts')
        .send({ templateId, branchId: A.branchId, entries: entries({ kasa: 600, sut: 25, sutGelen: 20, simit: 13, pecete: 4 }), note: 'Kapanış' })
        .expect(201);
      expect(res.body.businessDate).toBe(D2);
      secondId = res.body.id;
      const notes = (await api(mgr).get('/notifications?limit=50').expect(200)).body.items.filter((n: any) => n.kind === 'COUNT_VARIANCE');
      expect(notes).toHaveLength(1);
      expect(notes[0].title).toMatch(/Sayımda fark/);
      expect(notes[0].body).toMatch(/Kasa −70,00 TL/);
      expect(notes[0].body).toMatch(/Süt −5 lt/);
      expect(notes[0].body).not.toMatch(/Simit/);
      const mine = (await api(ali).get('/notifications?limit=50').expect(200)).body.items.filter((n: any) => n.kind === 'COUNT_VARIANCE');
      expect(mine).toHaveLength(0);
    });
  });

  describe('yönetici raporu', () => {
    it('beklenen, fark ve işaretler doğru hesaplanır', async () => {
      const res = await api(A).get(`/counts?from=${D1}&to=${D2}`).expect(200);
      expect(res.body.salesModuleOn).toBe(true);
      expect(res.body.sessions.map((s: any) => s.id)).toEqual([secondId, firstId]);
      expect(res.body.totals).toEqual({ sessions: 2, flaggedSessions: 1, flaggedItems: 2, cashDifference: -60 });

      const [second, first] = res.body.sessions;
      const by = (s: any) => Object.fromEntries(s.entries.map((e: any) => [e.name, e]));
      const f = by(first);
      // 500 açılış + 100 nakit satış − 20 kasadan çıkan = 580; sayılan 590, tolerans 10.
      expect(f.Kasa).toMatchObject({ expected: 580, difference: 10, flagged: false, cashOutTotal: 20, counted: 590 });
      expect(f.Kasa.sales).toMatchObject({ value: 100, receipts: 2, missingPayment: 0 });
      expect(f['Süt']).toMatchObject({ expected: null, reason: 'NO_PREVIOUS', flagged: false });
      expect(f['Peçete']).toMatchObject({ expected: null, reason: 'NOT_TRACKED' });
      expect(first.summary).toEqual({ items: 4, flagged: 0, cashDifference: 10 });

      const s = by(second);
      // 500 + 200 − 30 (iade); iptal ve sayımdan sonraki satış sayılmaz.
      expect(s.Kasa).toMatchObject({ expected: 670, difference: -70, flagged: true });
      expect(s['Süt']).toMatchObject({ expected: 30, difference: -5, flagged: true, received: 20, previous: { value: 10 } });
      // 20 önceki − 8 satılan + 1 iade = 13.
      expect(s.Simit).toMatchObject({ expected: 13, difference: 0, flagged: false });
      expect(s.Simit.sales).toMatchObject({ value: 7, receipts: 2 });
      expect(s['Peçete'].expected).toBeNull();
      expect(second).toMatchObject({ note: 'Kapanış', countedBy: { name: 'Ali Merkez' }, status: 'ACTIVE' });
    });

    it('yalnızca farklı olanlar süzülür; şube müdürü yalnızca kendi şubesini görür', async () => {
      const flagged = await api(A).get(`/counts?from=${D1}&to=${D2}&flagged=true`).expect(200);
      expect(flagged.body.sessions.map((s: any) => s.id)).toEqual([secondId]);
      const other = await api(A).get(`/counts?from=${D1}&to=${D2}&branchId=${kadikoyId}`).expect(200);
      expect(other.body.sessions).toEqual([]);
      const m = await api(mgr).get(`/counts?from=${D1}&to=${D2}`).expect(200);
      expect(m.body.sessions).toHaveLength(2);
      await api(A).get(`/counts?from=${istDay(100)}&to=${D2}`).expect(400);
    });

    it('başka hesap sayımları göremez', async () => {
      expect((await api(B, B).get(`/counts?from=${D1}&to=${D2}`).expect(200)).body.sessions).toEqual([]);
      await api(B, B).get(`/counts/${firstId}`).expect(404);
      await api(B, B).post(`/counts/${firstId}/void`).send({ reason: 'Sızma denemesi' }).expect(404);
    });

    it('geçersiz sayılan sayım rapordan düşer ve aynı gün yeniden sayılır', async () => {
      const v = await api(mgr).post(`/counts/${secondId}/void`).send({ reason: 'Yanlış sayıldı' }).expect(201);
      expect(v.body).toMatchObject({ status: 'VOIDED', voided: { byName: 'Müdür Merkez', reason: 'Yanlış sayıldı' } });
      await api(mgr).post(`/counts/${secondId}/void`).send({ reason: 'Tekrar' }).expect(409);
      const list = await api(A).get(`/counts?from=${D1}&to=${D2}`).expect(200);
      expect(list.body.sessions.map((s: any) => s.id)).toEqual([firstId]);
      const withVoided = await api(A).get(`/counts?from=${D1}&to=${D2}&includeVoided=true`).expect(200);
      expect(withVoided.body.sessions).toHaveLength(2);
      expect(withVoided.body.totals.sessions).toBe(1);
      const again = await api(ali)
        .post('/counts')
        .send({ templateId, branchId: A.branchId, businessDate: D2, entries: entries({ kasa: 670, sut: 30, sutGelen: 20, simit: 13, pecete: 4 }) })
        .expect(201);
      const d = await api(A).get(`/counts/${again.body.id}`).expect(200);
      expect(d.body.summary).toEqual({ items: 4, flagged: 0, cashDifference: 0 });
    });

    it('şablon değişse de geçmiş sayımın ayarı değişmez', async () => {
      const t = (await api(A).get('/counts/templates').expect(200)).body.find((x: any) => x.id === templateId);
      const dto = ({ id, kind, name, unit, expectation, productMatch, openingAmount, tolerance }: any) => ({
        id,
        kind,
        name,
        unit: unit ?? undefined,
        expectation,
        productMatch,
        openingAmount: openingAmount ?? undefined,
        tolerance: tolerance ?? undefined,
      });
      const changed = t.items.map(dto).map((i: any) => (i.name === 'Kasa' ? { ...i, openingAmount: 1000 } : i)).filter((i: any) => i.name !== 'Peçete');
      const up = await api(A).put(`/counts/templates/${templateId}`).send({ items: changed }).expect(200);
      expect(up.body.items.map((i: any) => i.name)).toEqual(['Kasa', 'Süt', 'Simit']);
      await api(A)
        .put(`/counts/templates/${templateId}`)
        .send({ items: [{ ...changed[0], kind: 'ITEM' }, ...changed.slice(1)] })
        .expect(400);
      const d = await api(A).get(`/counts/${firstId}`).expect(200);
      expect(d.body.entries.find((e: any) => e.name === 'Kasa')).toMatchObject({ openingAmount: 500, expected: 580 });
      expect(d.body.entries).toHaveLength(4);
    });

    it('satış modülü kapanınca nakitte beklenen hesaplanmaz, ürünlerde önceki sayım sürer', async () => {
      await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
      const res = await api(A).get(`/counts?from=${D1}&to=${D2}`).expect(200);
      expect(res.body.salesModuleOn).toBe(false);
      const latest = Object.fromEntries(res.body.sessions[0].entries.map((e: any) => [e.name, e]));
      expect(latest.Kasa).toMatchObject({ expected: null, reason: 'SALES_MODULE_OFF', reasonText: expect.any(String) });
      expect(latest.Simit).toMatchObject({ expected: null, reason: 'SALES_MODULE_OFF' });
      expect(latest['Süt']).toMatchObject({ expected: 30, difference: 0 });
      expect(res.body.totals.cashDifference).toBeNull();
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    });
  });
});
