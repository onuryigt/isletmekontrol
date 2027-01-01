/** Son dört haftada hep aynı gün atılan ürün: süzgeç, iptal, yetki ve hesap sınırı. */
import { merkezKit, MerkezKit } from './merkez-kit';

const DAY = 86_400_000;

describe('her hafta aynı gün atılan ürün', () => {
  let k: MerkezKit;
  let depo: string;
  let ekmek: string;
  let skt: string;
  let kg: string;
  // Dün ve ondan önceki aynı hafta günleri; bugünün kaydı pencereye girmez.
  const gun = (geri: number) => new Date(Date.now() + 3 * 3_600_000 - geri * DAY).toISOString().slice(0, 10);
  const at = async (geri: number, quantity: number) =>
    (await k.api(k.A).post('/stock/wastes').send({ warehouseId: depo, wasteDate: gun(geri), force: true, lines: [{ productId: ekmek, quantity, unitId: kg, reasonId: skt }] }).expect(201)).body.items[0].id as string;
  const oku = async (qs = '', kim: { token: string } = k.A) => (await k.api(kim).get(`/stock/wastes/weekdays${qs}`).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('Zayi Günü');
    await k.api(k.A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    depo = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId).id;
    kg = (await k.api(k.A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const cat = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Fırın' }).expect(201)).body.id;
    ekmek = (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name: 'Ekmek', type: 'RAW', unitId: kg }).expect(201)).body.id;
    skt = (await k.api(k.A).get(`/stock/waste-reasons?businessId=${k.A.businessId}`).expect(200)).body.items.find((r: any) => r.name === 'Son kullanma tarihi geçti').id;
    await k.api(k.A).post('/stock/entries').send({ warehouseId: depo, lines: [{ productId: ekmek, quantity: 100, unitId: kg, unitPrice: 1000 }] }).expect(201);
  });
  afterAll(() => k.kapat());

  it('üçüncü haftada görünür; bugün ve dört haftadan eskisi sayılmaz', async () => {
    await at(1, 3);
    await at(8, 5);
    await at(0, 9);
    await at(29, 9);
    expect((await oku()).items).toEqual([]);
    await at(15, 4);
    const r = await oku();
    expect(r).toMatchObject({ from: gun(28), to: gun(1), weeks: 4, more: 0 });
    const weekday = new Date(`${gun(1)}T00:00:00Z`).getUTCDay() || 7;
    expect(r.items).toEqual([expect.objectContaining({ productName: 'Ekmek', branchName: expect.any(String), reasonName: 'Son kullanma tarihi geçti', surplus: true, canAssign: true, weeklyCost: 3000, days: [{ weekday, hits: 3, usual: 4, least: 3, reasonId: skt, reasonName: 'Son kullanma tarihi geçti', surplus: true }] })]);
  });

  it('şube ve neden süzgecine uyar, tarih ve durum süzgecine bakmaz', async () => {
    expect((await oku(`?branchId=${k.sube2}`)).items).toEqual([]);
    expect((await oku(`?branchId=${k.A.branchId}&reasonId=${skt}&from=2026-01-01&to=2026-01-02&status=CANCELLED`)).items).toHaveLength(1);
  });

  it('maliyeti görmeyen kişiye tutar gitmez; başka şubenin ve hesabın kişisi hiçbir şey görmez', async () => {
    const sorumlu = await k.davet('Vardiya Sorumlusu', 'Sorumlu', [{ branchId: k.A.branchId }]);
    await k.api(k.A).put(`/members/${sorumlu.membershipId}/permission-overrides/STOCK_WASTE`).send({ effect: 'GRANT', scope: 'BRANCH' });
    const [satir] = (await oku('', sorumlu)).items;
    expect(satir.days[0].hits).toBe(3);
    expect(satir.weeklyCost).toBeNull();
    const oteki = await k.davet('Şube Müdürü', 'Öteki Müdür', [{ branchId: k.sube2 }]);
    expect((await oku('', oteki)).items).toEqual([]);
    const personel = await k.davet('Personel', 'Personel', [{ branchId: k.A.branchId }]);
    await k.api(personel).get('/stock/wastes/weekdays').expect(403);
    await k.api(k.B, k.B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    expect((await k.api(k.B, k.B).get('/stock/wastes/weekdays').expect(200)).body.items).toEqual([]);
  });

  it('iptal edilen kayıt sayılmaz', async () => {
    const id = (await k.api(k.A).get(`/stock/wastes?from=${gun(8)}&to=${gun(8)}`).expect(200)).body.items[0].id;
    await k.api(k.A).post(`/stock/wastes/${id}/cancel`).send({ reason: 'Yanlış yazıldı' }).expect(200);
    expect((await oku()).items).toEqual([]);
  });
});
