/** Bu kez yüksek gelen fatura: liste, "baktım, doğru", tutarı değişen gider, kapsam ve yetki. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('bu kez yüksek gelen fatura', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let personel: Kisi;
  let elektrik: string;
  const gider = async (amount: number, day: string, over: object = {}) =>
    (await k.api(k.A).post('/finance/expenses').send({ branchId: k.A.branchId, categoryId: elektrik, businessDate: day, amount, paymentMethod: 'BANK_TRANSFER', supplierName: 'Gediz', ...over }).expect(201)).body.id as string;
  const liste = async (who: { token: string } = k.A, q = '') => (await k.api(who).get(`/finance/expenses/jumps${q}`).expect(200)).body.items;
  const tamam = (who: { token: string }, id: string, amount: number, account = k.A) => k.api(who, account).post('/finance/expenses/jumps/ok').send({ id, amount });

  beforeAll(async () => {
    k = await merkezKit('Yüksek Fatura');
    for (const a of [k.A, k.B]) await k.api(a, a).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    elektrik = (await k.api(k.A).post('/finance/categories').send({ businessId: k.A.businessId, name: 'Elektrik' }).expect(201)).body.id;
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
    for (const [i, a] of [800_000, 790_000, 810_000, 805_000, 795_000].entries()) await gider(a, ago(35 + i * 30));
  }, 120_000);
  afterAll(() => k.kapat());

  it('yüksek geleni olağanıyla verir; bakılan tutar onaylanınca düşer, tutarı değişince yeniden sorulur', async () => {
    expect(await liste()).toEqual([]);
    const id = await gider(1_240_000, ago(5));
    const [j, ...rest] = await liste();
    expect(rest).toEqual([]);
    expect(j).toMatchObject({ id, branchId: k.A.branchId, currency: 'TRY', categoryId: elektrik, categoryName: 'Elektrik', supplierName: 'Gediz', day: ago(5), amount: 1_240_000, usual: 800_000, reason: 'HIGH', gapDays: 30, lastYear: null, invoiceId: null, canManage: true, canEdit: true });
    expect(j.previous[0]).toEqual({ day: ago(35), amount: 800_000 });
    await tamam(personel, id, 1_240_000).expect(403);
    await tamam(k.B, id, 1_240_000, k.B).expect(404);
    await tamam(k.A, id, 1_200_000).expect(409);
    await tamam(k.A, id, 1_240_000).expect(200);
    expect(await liste()).toEqual([]);
    expect((await k.izler('finance.expense_checked')).map((i) => i.meta.amount)).toEqual([1_240_000]);
    await k.api(k.A).patch(`/finance/expenses/${id}`).send({ amount: 8_000_000 }).expect(200);
    expect((await liste()).map((x: any) => x.reason)).toEqual(['ZERO']);
    await k.db.query(`UPDATE expenses SET source = 'INVOICE' WHERE id = $1`, [id]);
    expect((await liste())[0]).toMatchObject({ canManage: true, canEdit: false });
    await k.db.query(`UPDATE expenses SET source = 'RECURRING' WHERE id = $1`, [id]);
    expect(await liste()).toEqual([]);
    await k.db.query(`UPDATE expenses SET source = 'MANUAL', deleted_at = now() WHERE id = $1`, [id]);
    expect(await liste()).toEqual([]);
    await tamam(k.A, id, 8_000_000).expect(404);
  });

  it('mal alışı girmez; müdür yalnız kendi şubesini görür, çalışan göremez', async () => {
    const mal = (await k.db.query(`SELECT id FROM expense_categories WHERE business_id = $1 AND system_key = 'SUPPLIES'`, [k.A.businessId])).rows[0].id;
    for (const categoryId of [elektrik, mal]) for (const [i, a] of [1_500_000, 700_000, 700_000, 700_000, 700_000].entries()) await gider(a, ago(4 + i * 30), { branchId: k.sube2, categoryId });
    expect((await liste(mudur)).map((x: any) => [x.branchId, x.categoryId, x.amount])).toEqual([[k.sube2, elektrik, 1_500_000]]);
    expect(await liste(k.A, `?branchId=${k.A.branchId}`)).toEqual([]);
    await k.api(personel).get('/finance/expenses/jumps').expect(403);
  });
});
