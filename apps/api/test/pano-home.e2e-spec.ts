/**
 * Anasayfa kartları: stok nabzının tüketim kırılımı (satış / zayi / ikram /
 * personel tüketimi), reçeteli maliyet ve kapsama; izinler ve doğum günleri
 * (yıl ve yaş verilmez); son muhasebe kayıtları. Yetkisiz kişi ve ikinci
 * hesap birinci hesabın satırlarını göremez.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { productKeyOf } from '../src/sales/normalized';
import { as, createTestApp, signup, SignedUp, uniqueEmail, secretScan } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));

interface Person {
  token: string;
  membershipId: string;
}

describe('anasayfa kartları: stok nabzı, izinler, doğum günleri, son muhasebe kayıtları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let staff: Person;
  let n = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: { name: string }) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('anasayfa'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Nabız Kafe');
    B = await signup(app, 'Öbür Lokanta');
    staff = await invite('Personel', 'Selin Kasa');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('stok nabzı', () => {
    beforeAll(async () => {
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const units = (await api(A).get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[];
      const adet = units.find((u) => u.abbreviation === 'adet')!.id;
      const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items as { branchId: string; id: string; isSales: boolean }[];
      const depo = (whs.find((w) => w.branchId === A.branchId && w.isSales) ?? whs.find((w) => w.branchId === A.branchId))!.id;
      const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Fırın' }).expect(201)).body.id;
      const ekmek = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Tost ekmeği', unitId: adet, type: 'RAW' }).expect(201)).body.id;
      // Birim maliyet 20 TL; tostun reçetesi 2 ekmek = 40 TL.
      await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: ekmek, quantity: 20, unitId: adet, unitPrice: 2_000 }] }).expect(201);
      await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: productKeyOf('Tost', 'T1'), name: 'Tost', lines: [{ productId: ekmek, quantity: 2, unitId: adet }] }).expect(201);
      const reasons = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items as { id: string }[];
      await api(A).post('/stock/wastes').send({ warehouseId: depo, lines: [{ productId: ekmek, quantity: 2, unitId: adet, reasonId: reasons[0].id }] }).expect(201);

      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
      const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
      await request(app.getHttpServer())
        .post('/integrations/sales')
        .set('Authorization', `Bearer ${key.body.key}`)
        .send({
          sales: [
            {
              externalId: `nabiz-${++n}`,
              soldAt: new Date(Date.now() - 60_000).toISOString(),
              total: 230,
              items: [
                { name: 'Tost', code: 'T1', quantity: 3, unitPrice: 50 },
                { name: 'Kumru', quantity: 1, unitPrice: 80 },
                { name: 'Tost', code: 'T1', quantity: 1, unitPrice: 50, treat: true },
                { name: 'Çay', quantity: 2, unitPrice: 10, treat: true, discountName: 'Personel tüketimi' },
              ],
            },
          ],
        })
        .expect(200);
    });

    it('dört satır: liste değeri, reçeteli maliyet ve kapsama', async () => {
      const res = await api(A).get('/overview/stock-pulse').query({ preset: 'today' }).expect(200);
      const by = Object.fromEntries((res.body.lines as { kind: string }[]).map((l) => [l.kind, l]));
      expect(res.body.costAvailable).toBe(true);
      expect(Object.keys(by)).toEqual(['sale', 'waste', 'treat', 'staff']);
      expect(by.sale).toMatchObject({ label: 'Satış', quantity: 4, value: 23_000, revenue: 23_000, cost: 12_000, items: 2, knownItems: 1, unknown: ['Kumru'] });
      expect(by.treat).toMatchObject({ label: 'İkram', quantity: 1, value: 5_000, cost: 4_000, items: 1, knownItems: 1 });
      expect(by.staff).toMatchObject({ label: 'Personel tüketimi', quantity: 2, value: 2_000, cost: 0, items: 1, knownItems: 0, unknown: ['Çay'] });
      expect(by.waste).toMatchObject({ quantity: 1, value: null, cost: 4_000, items: 1, knownItems: 1 });
      // Tost satışta ve ikramda bir kalem sayılır: tost, kumru, çay, ekmek.
      expect(res.body.coverage).toEqual({ items: 4, known: 2 });
    });

    it('dönem dışı ve başka hesap: satır boş; yetkisiz personel 403', async () => {
      const old = await api(A).get('/overview/stock-pulse').query({ preset: 'custom', from: istDay(40), to: istDay(35) }).expect(200);
      expect(old.body.lines.every((l: { quantity: number }) => l.quantity === 0)).toBe(true);
      await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
      const other = await api(B, B).get('/overview/stock-pulse').query({ preset: 'today' }).expect(200);
      expect(other.body.lines.every((l: { quantity: number }) => l.quantity === 0)).toBe(true);
      await api(staff).get('/overview/stock-pulse').expect(403);
      await api(A).get('/overview/stock-pulse').query({ preset: 'custom', from: istDay(200), to: istDay(0) }).expect(400);
    });

    it('stok modülü kapalıyken uç kapanır (kart görünmez)', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: false }).expect(200);
      await api(A).get('/overview/stock-pulse').query({ preset: 'today' }).expect(403);
      await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(A).get('/overview/stock-pulse').query({ preset: 'today' }).expect(200);
    });
  });

  describe('izinler ve doğum günleri', () => {
    it('bu haftanın onaylı izni ve bekleyen talep; yalnız gün ve ay', async () => {
      const today = istDay(0);
      const later = istDay(-20);
      const first = await api(staff).post('/leaves').send({ type: 'ANNUAL', startDate: today, endDate: today }).expect(201);
      await api(A).post(`/leaves/${first.body.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      await api(staff).post('/leaves').send({ type: 'ANNUAL', startDate: later, endDate: later }).expect(201);
      await api(A).put(`/personnel/people/${staff.membershipId}/profile`).send({ birthDate: `1990-${today.slice(5)}` }).expect(200);

      const res = await api(A).get('/overview/people').expect(200);
      expect(res.body.birthdays).toMatchObject({ from: today, to: istDay(-29) });
      expect(res.body.leaves.approvedCount).toBe(1);
      expect(res.body.leaves.onLeaveToday).toBe(1);
      expect(res.body.leaves.approved[0]).toMatchObject({ personName: 'Selin Kasa', typeLabel: 'Yıllık izin', startDate: today });
      expect(res.body.leaves.pendingCount).toBe(1);
      expect(res.body.birthdays.items).toEqual([{ membershipId: staff.membershipId, personName: 'Selin Kasa', date: today, monthDay: today.slice(5), inDays: 0, canCelebrate: true, celebrated: false }]);
      expect(secretScan(res.body)).not.toContain('1990');

      const own = await api(staff).get('/overview/people').expect(200);
      expect(own.body).toMatchObject({ leaves: null, birthdays: null });
      const other = await api(B, B).get('/overview/people').expect(200);
      expect(other.body.leaves.approvedCount).toBe(0);
      expect(other.body.birthdays.items).toEqual([]);
    });

    it('u-pano: bekleyen talepte karar yetkisi kartta; karar izin ucunda', async () => {
      const res = await api(A).get('/overview/people').expect(200);
      const pending = res.body.leaves.pending[0];
      expect(pending).toMatchObject({ personName: 'Selin Kasa', canDecide: true });
      await api(staff).post(`/leaves/${pending.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
      await api(A).post(`/leaves/${pending.id}/decide`).send({ decision: 'REJECTED', note: 'Kadro dar' }).expect(201);
      const after = await api(A).get('/overview/people').expect(200);
      expect(after.body.leaves.pendingCount).toBe(0);
    });

    it('u-pano: doğum günü kutlaması; günde bir kez, yalnız bugün, yetkiyle', async () => {
      const before = await api(A).get('/overview/people').expect(200);
      expect(before.body.birthdays.items[0]).toMatchObject({ membershipId: staff.membershipId, canCelebrate: true, celebrated: false });
      const url = `/overview/birthdays/${staff.membershipId}/celebrate`;
      await api(staff).post(url).send({}).expect(403);
      await api(B, B).post(url).send({}).expect(404);
      await api(A).post(url).send({ message: 'x'.repeat(201) }).expect(400);
      const sent = await api(A).post(url).send({ message: 'İyi ki doğdun' }).expect(200);
      expect(sent.body).toEqual({ delivered: true });
      await api(A).post(url).send({}).expect(409);
      const inbox = await api(staff).get('/notifications').expect(200);
      const items = (inbox.body.items ?? inbox.body) as { kind: string; title: string; body: string }[];
      expect(items.find((x) => x.kind === 'ANNOUNCEMENT_BIRTHDAY')).toMatchObject({ title: 'Doğum gününüz kutlu olsun!' });
      expect(items.find((x) => x.kind === 'ANNOUNCEMENT_BIRTHDAY')!.body).toContain('İyi ki doğdun');
      const after = await api(A).get('/overview/people').expect(200);
      expect(after.body.birthdays.items[0]).toMatchObject({ celebrated: true });
      // Doğum günü bugün olmayan kişiye gönderilmez.
      await api(A).put(`/personnel/people/${staff.membershipId}/profile`).send({ birthDate: `1990-${istDay(-3).slice(5)}` }).expect(200);
      await api(A).post(url).send({}).expect(400);
    });
  });

  describe('son muhasebe kayıtları', () => {
    it('gider kaydı listede; yetkisiz personel 403; başka hesap görmez', async () => {
      await api(A).get('/overview/recent-entries').expect(403); // Finans modülü kapalı.
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const cats = await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200);
      await api(A)
        .post('/finance/expenses')
        .send({ branchId: A.branchId, categoryId: cats.body.items[0].id, businessDate: istDay(0), amount: 12_500, paymentMethod: 'CASH', description: 'Kırtasiye' })
        .expect(201);
      const res = await api(A).get('/overview/recent-entries').expect(200);
      expect(res.body).toMatchObject({ canInvoices: true, canExpenses: true });
      expect(res.body.items[0]).toMatchObject({ source: 'EXPENSE', kindLabel: 'Gider', title: 'Kırtasiye', amount: 12_500, direction: 'out', date: istDay(0) });
      expect(res.body.kinds).toEqual(['PURCHASE', 'SALES', 'PAYMENT', 'COLLECTION', 'DISPATCH', 'EXPENSE']);
      await api(staff).get('/overview/recent-entries').expect(403);
      await api(staff).get('/overview/recent-entries').query({ kind: 'EXPENSE' }).expect(403);
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const other = await api(B, B).get('/overview/recent-entries').expect(200);
      expect(other.body.items.find((e: { title: string }) => e.title === 'Kırtasiye')).toBeUndefined();
    });

    it('tür seçilince son kayıtlar o türden gelir; listeye sığmayan eski fatura da bulunur', async () => {
      const partyId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal', isSupplier: true }).expect(201)).body.id;
      const lines = [{ productName: 'Nakliye', quantity: 1, unit: 'adet', unitPrice: 100, vatRate: 20 }];
      await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId, documentNo: 'ESKI1', documentDate: istDay(0), lines }).expect(201);
      const categoryId = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
      for (let i = 0; i < 8; i++) {
        await api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: istDay(0), amount: 100 + i, paymentMethod: 'CASH', description: 'Küçük ' + i }).expect(201);
      }
      const list = async (kind?: string) => (await api(A).get('/overview/recent-entries').query(kind ? { kind } : {}).expect(200)).body.items as { kind: string; documentNo: string | null }[];
      expect((await list()).some((e) => e.documentNo === 'ESKI1')).toBe(false);
      expect(await list('PURCHASE')).toEqual([expect.objectContaining({ kind: 'PURCHASE', documentNo: 'ESKI1' })]);
      expect(new Set((await list('EXPENSE')).map((e) => e.kind))).toEqual(new Set(['EXPENSE']));
      expect(await list('SALES')).toEqual([]);
      await api(A).get('/overview/recent-entries').query({ kind: 'BASKA' }).expect(400);
      // Silinen fatura son kayıtlardan da kalkar; dokununca "belge bulunamadı" çıkmasın.
      const [inv] = (await list('PURCHASE')) as unknown as { id: string }[];
      await api(A).delete(`/finance/invoices/${inv.id}`);
      await api(A).get(`/finance/invoices/${inv.id}`).expect(404);
      expect(await list('PURCHASE')).toEqual([]);
    });
  });
});
