import { plusDays } from './finance';
import { missingInvoice } from './missing-invoices';

const TODAY = '2026-12-20';
const back = (...n: number[]) => n.map((d) => ({ day: plusDays(TODAY, -d), amount: 10_000 }));

describe('girilmesi unutulan düzenli fatura', () => {
  it('her 30 günde bir gelen fatura, tanınan süre dolunca söylenir', () => {
    expect(missingInvoice(back(129, 99, 69, 39), TODAY)).toEqual({ everyDays: 30, monthly: false, lastDay: plusDays(TODAY, -39), expectedDay: plusDays(TODAY, -9), throughDay: plusDays(TODAY, -9), missed: 1, usualAmount: 10_000 });
    expect(missingInvoice(back(128, 98, 68, 38), TODAY)).toBeNull();
  });

  it('haftalık faturada süre kısadır; iki hafta yoksa iki eksik sayılır', () => {
    expect(missingInvoice(back(32, 25, 18, 11), TODAY)).toMatchObject({ everyDays: 7, missed: 1 });
    expect(missingInvoice(back(31, 24, 17, 10), TODAY)).toBeNull();
    expect(missingInvoice(back(39, 32, 25, 18), TODAY)).toMatchObject({ missed: 2 });
  });

  it('üç faturadan, günlük alımdan ve düzensiz gelenden sonuç çıkarmaz', () => {
    expect(missingInvoice(back(100, 70, 40), TODAY)).toBeNull();
    expect(missingInvoice(back(16, 14, 12, 10), TODAY)).toBeNull();
    expect(missingInvoice(back(300, 180, 170, 60), TODAY)).toBeNull();
  });

  it('üç dönemden uzun süredir yoksa iş bitmiştir', () => {
    expect(missingInvoice(back(218, 188, 158, 128), TODAY)).toMatchObject({ missed: 3, expectedDay: plusDays(TODAY, -98), throughDay: plusDays(TODAY, -38) });
    expect(missingInvoice(back(249, 219, 189, 159), TODAY)).toBeNull();
  });

  it('geçmişte unutulmuş bir ay düzeni bozmaz; aynı günün faturaları toplanır', () => {
    const list = [...back(279, 249, 219, 189, 129, 99, 69, 39), { day: plusDays(TODAY, -39), amount: 5_000 }];
    expect(missingInvoice(list, TODAY)).toMatchObject({ everyDays: 30, missed: 1, usualAmount: 10_000 });
  });

  it('iki hattın birkaç gün arayla gelen faturası tek dönemdir', () => {
    expect(missingInvoice(back(131, 129, 101, 99, 71, 69, 41, 39), TODAY)).toMatchObject({ everyDays: 30, monthly: false, lastDay: plusDays(TODAY, -39), missed: 1, usualAmount: 20_000 });
  });

  it('ileri tarihli yazılmış fatura son fatura sayılmaz', () => {
    expect(missingInvoice([...back(129, 99, 69, 39), { day: plusDays(TODAY, 40), amount: 1 }], TODAY)).toMatchObject({ lastDay: plusDays(TODAY, -39) });
  });

  describe('ayda birkaç kez, aralıksız gelen', () => {
    const month = (m: string, ...days: string[]) => days.map((d) => ({ day: `2026-${m}-${d}`, amount: 1_000 }));
    const list = [...month('08', '02', '04', '20'), ...month('09', '03', '05'), ...month('10', '05', '06', '28'), ...month('11', '01', '03')];

    it('hiç boş ay yokken bu ay yoksa, en geç başladığı günden sonra söylenir', () => {
      expect(missingInvoice(list, '2026-12-14')).toEqual({ everyDays: 30, monthly: true, lastDay: '2026-11-03', expectedDay: '2026-12-05', throughDay: '2026-12-05', missed: 1, usualAmount: 2_500 });
      expect(missingInvoice(list, '2026-12-13')).toBeNull();
    });

    it('ayın son günlerinde gelen fatura kısa ayda ay sonunda beklenir; bir ay atlanınca yalnız o ay susar', () => {
      const end = [...month('09', '30'), ...month('10', '12', '31'), ...month('11', '04', '30'), ...month('12', '31'), { day: '2027-01-31', amount: 1_000 }];
      const m = missingInvoice(end, '2027-03-12')!;
      expect(m).toMatchObject({ monthly: true, expectedDay: '2027-02-28', throughDay: '2027-02-28', missed: 1 });
      expect(missingInvoice(end, '2027-03-12', m.throughDay)).toBeNull();
      expect(missingInvoice(end, '2027-04-10', m.throughDay)).toMatchObject({ missed: 1, expectedDay: '2027-03-31' });
    });

    it('arada boş ay varsa düzen sayılmaz', () => {
      expect(missingInvoice(list.filter((i) => !i.day.startsWith('2026-09')), '2026-12-20')).toBeNull();
    });
  });

  it('"bu dönem gelmeyecek" yalnız o dönemi susturur; sonraki dönem tek eksik sayılır', () => {
    const list = back(129, 99, 69, 39);
    const through = missingInvoice(list, TODAY)!.throughDay;
    expect(missingInvoice(list, TODAY, through)).toBeNull();
    expect(missingInvoice(list, plusDays(through, 38), through)).toBeNull();
    expect(missingInvoice(list, plusDays(through, 39), through)).toMatchObject({ missed: 1, expectedDay: plusDays(through, 30) });
  });
});
