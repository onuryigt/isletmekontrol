import { BillFact, billJumps } from './bill-jumps';

const DAY = 86_400_000;
const today = '2027-01-10';
const ago = (n: number) => new Date(Date.parse(today) - n * DAY).toISOString().slice(0, 10);
const from = ago(45);
let n = 0;
const bill = (days: number, amount: number, over: Partial<BillFact> = {}): BillFact => ({ id: `e${(n += 1)}`, categoryId: 'elektrik', supplierId: null, supplierName: 'Gediz', note: null, amount, day: ago(days), checkedAmount: null, ...over });
/** Son fatura 5 gün önce; öncekiler 30'ar gün geride, en yenisi önce verilir. */
const monthly = (last: number, prior: number[], over: Partial<BillFact> = {}) => [bill(5, last, over), ...prior.map((a, i) => bill(35 + i * 30, a, over))];
const flat = [800_000, 790_000, 810_000, 805_000, 795_000, 800_000];
const short = (list: BillFact[]) => billJumps(list, from).map((j) => [j.bill.amount, j.usual, j.reason]);

describe('bu kez yüksek gelen fatura', () => {
  it('olağanından belirgin yüksek geleni, olağanı ve öncekileriyle söyler; olağan artış sorulmaz', () => {
    const [j] = billJumps(monthly(1_240_000, flat), from);
    expect(j).toMatchObject({ usual: 800_000, reason: 'HIGH', gapDays: 30, lastYear: null });
    expect(j.previous.map((e) => e.amount)).toEqual(flat);
    expect(short(monthly(950_000, flat))).toEqual([]);
    expect(short(monthly(60_000, flat.map(() => 52_000)))).toEqual([]);
    // Farkı küçük: telefon 200'den 290'a.
    expect(short(monthly(29_000, flat.map(() => 20_000)))).toEqual([]);
  });

  it('dört kaydı olmayan, düzensiz ya da her gün yazılan gidere bakmaz', () => {
    expect(short(monthly(1_240_000, flat.slice(0, 3)))).toEqual([]);
    expect(short([bill(5, 900_000), bill(20, 100_000), bill(90, 110_000), bill(97, 100_000), bill(180, 120_000), bill(181, 100_000)])).toEqual([]);
    expect(short(Array.from({ length: 60 }, (_, i) => bill(i + 1, i ? 100_000 : 300_000)))).toEqual([]);
  });

  it('zaten oynak gider, en yükseğini azıcık geçti diye sorulmaz', () => {
    expect(short(monthly(1_350_000, [600_000, 1_200_000, 700_000, 1_150_000, 650_000, 1_000_000]))).toEqual([]);
  });

  it('geçen yıl bu zamanlarda da böyle yükseldiyse sorulmaz; ondan da fazlaysa geçen yılla sorulur', () => {
    const year = (last: number) => [...monthly(last, flat), ...[950_000, 500_000, 510_000, 490_000, 500_000].map((a, i) => bill(365 + i * 30, a))];
    expect(short(year(1_240_000))).toEqual([]);
    expect(billJumps(year(2_400_000), from)[0]).toMatchObject({ reason: 'HIGH', lastYear: { amount: 950_000 } });
  });

  it('geçen yılın olağanı bilinmese de geçen yılın tutarıyla kıyaslanır', () => {
    // İkinci yılına giren işletme: gaz yazın düşük, geçen kışın ilk kaydı 17.000.
    const gas = (last: number) => monthly(last, [600_000, 500_000, 480_000, 470_000, 490_000, 500_000, 510_000, 520_000, 900_000, 1_400_000, 1_650_000, 1_700_000]);
    expect(short(gas(1_700_000))).toEqual([]);
    expect(short(gas(2_200_000))).toEqual([]);
    expect(billJumps(gas(2_900_000), from)[0]).toMatchObject({ reason: 'HIGH', lastYear: { amount: 1_700_000 } });
  });

  it('bir yılı yeni geçen işletmede zamlanan kış gazı, geçen yılın olağanı yalnız güz ve kıştan bilinse de sorulmaz', () => {
    // Ağustostan başlayan 15-17 ay: geçen ocağın öncesi güz ve kış.
    const full = [1_950_000, 1_500_000, 700_000, 500_000, 480_000, 470_000, 490_000, 500_000, 700_000, 1_200_000, 1_650_000, 1_700_000, 1_600_000, 1_300_000, 900_000, 600_000];
    for (const months of [14, 15, 16]) expect(short(monthly(2_210_000, full.slice(0, months)))).toEqual([]);
    expect(short(monthly(4_000_000, full))).toHaveLength(1);
  });

  it('iki ayda bir gelen faturada da eski işletmenin artışı sorulur, yeni işletmede bir yılın zammı düşülür', () => {
    const water = (list: number[]) => list.map((a, i) => bill(5 + i * 61, a));
    const old = [300_000, 200_000, 205_000, 195_000, 200_000, 198_000, 202_000, 200_000, 196_000, 199_000];
    expect(short(water(old))).toEqual([[300_000, 200_000, 'HIGH']]);
    expect(short(water(old.slice(0, 8)))).toEqual([]);
  });

  it('her yaz on katına çıkan gider fazladan sıfır sayılmaz; gerçek fazladan sıfır yine söylenir', () => {
    const sea = (last: number) => monthly(last, [...Array(10).fill(100_000), 950_000, 1_000_000, ...Array(6).fill(100_000)]);
    expect(short(sea(1_000_000))).toEqual([]);
    expect(short(sea(10_500_000))).toEqual([[10_500_000, 100_000, 'ZERO']]);
  });

  it('fazladan sıfırı ve iki dönemi birden kapsayabilecek olanı ayırır', () => {
    expect(short(monthly(8_050_000, flat))).toEqual([[8_050_000, 800_000, 'ZERO']]);
    const skipped = [bill(5, 1_610_000), ...flat.slice(0, 5).map((a, i) => bill(66 + i * 30, a))];
    expect(short(skipped)).toEqual([[1_610_000, 800_000, 'LONG']]);
    // Birkaç gün geç kesilen fatura da o kadar fazladır.
    expect(short([bill(5, 1_040_000), ...flat.slice(0, 5).map((a, i) => bill(44 + i * 30, a))])).toEqual([]);
  });

  it('"Baktım, doğru" denen sorulmaz, sonraki benzeri de; tutarı değişirse yeniden sorulur', () => {
    const list = monthly(1_240_000, flat);
    expect(short([{ ...list[0], checkedAmount: 1_240_000 }, ...list.slice(1)])).toEqual([]);
    expect(short([{ ...list[0], checkedAmount: 1_100_000 }, ...list.slice(1)])).toHaveLength(1);
    expect(short(monthly(1_260_000, [1_240_000, ...flat.slice(1)])).map((x) => x[0])).toEqual([1_240_000]);
    // Fazladan sıfırlı eski kayıt yenisini örtmez.
    expect(short(monthly(1_260_000, [8_000_000, ...flat.slice(1)]))).toContainEqual([1_260_000, 802_500, 'HIGH']);
  });

  it('tedarikçisi yazılmayanlar açıklamasından ayrılır; karttaki ve elle yazılan aynı tedarikçi birdir', () => {
    const none = { supplierName: null };
    const elektrik = monthly(1_240_000, flat, none).map((e, i) => ({ ...e, note: ['Ocak elektrik', 'Elektrik faturası', 'ELEKTRİK', 'elektrik kasım', 'Elektrik', 'Ekim ayı elektriği', 'Elektrik'][i] }));
    const su = monthly(210_000, flat.map(() => 200_000), none).map((e) => ({ ...e, note: 'Su' }));
    expect(short([...elektrik, ...su])).toEqual([[1_240_000, 800_000, 'HIGH']]);
    expect(short([...elektrik, ...su].map((e) => ({ ...e, note: null })))).toEqual([]);
    const card = monthly(1_240_000, flat).map((e, i) => (i % 2 ? { ...e, supplierId: 's1', supplierName: 'GEDİZ' } : e));
    expect(short(card)).toHaveLength(1);
  });
});
