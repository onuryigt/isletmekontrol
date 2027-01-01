/** İki kez yazılmış olabilecek gider: fatura ve elle yazılan, karar, silme, yetki. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('iki kez yazılmış olabilecek gider', () => {
  let k: MerkezKit;
  let personel: Kisi;
  let mudur: Kisi;
  const kalem: Record<string, string> = {};
  const gider = async (ad: string, amount: number, day: string, branchId = k.A.branchId) =>
    (await k.api(k.A).post('/finance/expenses').send({ branchId, categoryId: kalem[ad], businessDate: day, amount, paymentMethod: 'BANK_TRANSFER' }).expect(201)).body.id as string;
  const liste = async (who: { token: string } = k.A, q = '') => (await k.api(who).get(`/finance/expenses/doubles${q}`).expect(200)).body.items;
  const tut = (who: { token: string }, ids: string[], account = k.A) => k.api(who, account).post('/finance/expenses/doubles/keep').send({ ids });

  beforeAll(async () => {
    k = await merkezKit('Çift Gider');
    for (const a of [k.A, k.B]) await k.api(a, a).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    for (const name of ['Elektrik', 'Ekmek', 'Temizlik', 'Sebze', 'Manav']) kalem[name] = (await k.api(k.A).post('/finance/categories').send({ businessId: k.A.businessId, name }).expect(201)).body.id;
    mudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.A.branchId }]);
    for (let n = 1; n <= 8; n += 1) await gider('Ekmek', 50_000, ago(n));
  }, 120_000);
  afterAll(() => k.kapat());

  it('faturası da elle yazılanı da olan gider çıkar; fazlası silinince düşer; her günkü gider sorulmaz', async () => {
    const elle = await gider('Elektrik', 482_350, ago(3));
    const fatura = await gider('Elektrik', 482_350, ago(9));
    expect(await liste()).toEqual([]);
    await k.db.query(`UPDATE expenses SET source = 'INVOICE' WHERE id = $1`, [fatura]);
    const [d, ...rest] = await liste();
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ branchId: k.A.branchId, amount: 482_350, currency: 'TRY', canManage: true });
    expect(d.expenses.map((e: any) => [e.id, e.day, e.source, e.canRemove])).toEqual([[fatura, ago(9), 'INVOICE', false], [elle, ago(3), 'MANUAL', true]]);
    expect(await liste(k.A, `?branchId=${k.sube2}`)).toEqual([]);
    // Öteki kaydı başkası silmişse bu da silinmez, yoksa gider kaybolur.
    await k.db.query('UPDATE expenses SET deleted_at = now() WHERE id = $1', [fatura]);
    await k.api(k.A).delete(`/finance/expenses/${elle}?keeps=${fatura}`).expect(409);
    await k.db.query('UPDATE expenses SET deleted_at = NULL WHERE id = $1', [fatura]);
    await k.api(k.A).delete(`/finance/expenses/${elle}?keeps=${fatura}`).expect(204);
    expect(await liste()).toEqual([]);
  });

  it('ikisi de doğru denince bir daha sorulmaz; üçüncüsü yazılırsa sorulur; kayda geçer', async () => {
    const ids = [await gider('Temizlik', 20_000, ago(2)), await gider('Temizlik', 20_000, ago(2))];
    expect(await liste()).toHaveLength(1);
    await tut(personel, ids).expect(403);
    await tut(k.B, ids, k.B).expect(404);
    await tut(k.A, [ids[0], ids[0]]).expect(409);
    await tut(k.A, ids).expect(200);
    expect(await liste()).toEqual([]);
    await tut(k.A, ids).expect(409);
    expect((await k.izler('finance.expenses_not_double')).map((i) => i.meta.amount)).toEqual([20_000]);
    await gider('Temizlik', 20_000, ago(1));
    expect(await liste()).toHaveLength(1);
  });

  it('tutarı değişen her günkü alış, aynı tutar art arda gelse de sorulmaz', async () => {
    for (let n = 1; n <= 12; n += 1) await gider('Sebze', n === 4 || n === 5 ? 61_000 : 60_000 + n * 7_000, ago(n));
    expect((await liste()).filter((d: any) => d.amount === 61_000)).toEqual([]);
  });

  it('başka kategorideki gerçek çift, her günkü alışı geri getirmez', async () => {
    // Üç tutar döner, biri art arda gelir: ilk bakışta sıklığından elenir.
    const tutar = [71_000, 72_000, 73_000];
    for (let n = 1; n <= 24; n += 1) await gider('Manav', n === 5 ? tutar[1] : tutar[n % 3 === 1 ? 1 : n % 3 === 2 ? 2 : 0], ago(n));
    const d = await liste();
    expect(d.length).toBeGreaterThan(0); // Temizlik çifti duruyor
    expect(d.filter((x: any) => tutar.includes(x.amount))).toEqual([]);
  });

  it('müdür yalnız kendi şubesinin giderlerini görür, çalışan göremez', async () => {
    await gider('Temizlik', 35_000, ago(1), k.sube2);
    await gider('Temizlik', 35_000, ago(1), k.sube2);
    expect((await liste(mudur)).map((d: any) => [d.branchId, d.amount])).toEqual([[k.sube2, 35_000]]);
    await k.api(personel).get('/finance/expenses/doubles').expect(403);
  });
});
