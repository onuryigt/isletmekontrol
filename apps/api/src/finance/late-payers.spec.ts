import { latePayer, type SaleInvoice } from './late-payers';
import { plusDays } from './finance';

const TODAY = '2026-12-01';
let n = 0;
/** `back` gün önce kesilmiş fatura; `after` gün sonra ödendi (boşsa açık). */
const inv = (back: number, after: number | null, over: Partial<SaleInvoice> = {}): SaleInvoice => {
  const day = plusDays(TODAY, -back);
  return { id: `f${++n}`, documentNo: `F-${n}`, day, dueDate: null, total: 1000, payments: after === null ? [] : [{ day: plusDays(day, after), amount: 1000 }], excused: null, ...over };
};
const habit = () => [inv(200, 9), inv(170, 10), inv(140, 11), inv(110, 10)];

describe('bu kez geç kalan müşteri', () => {
  it('genelde 10 günde ödeyenin 18 gündür açık faturası söylenir, 17. gün söylenmez', () => {
    expect(latePayer([...habit(), inv(18, null)], 1000, TODAY)).toMatchObject({ usualDays: 10, settled: 4, count: 1, amount: 1000, oldest: { daysOpen: 18 } });
    expect(latePayer([...habit(), inv(17, null)], 1000, TODAY)).toBeNull();
  });

  it('hep geç ödeyen firma alışkanlığını aşmadıkça söylenmez', () => {
    const slow = [inv(300, 45), inv(260, 44), inv(220, 46), inv(180, 45)];
    expect(latePayer([...slow, inv(50, null, { dueDate: plusDays(TODAY, -20) })], 1000, TODAY)).toBeNull();
    expect(latePayer([...slow, inv(53, null)], 1000, TODAY)?.usualDays).toBe(45);
  });

  it('düzensiz ödeyende ödemelerin çoğunun bittiği gün esas alınır', () => {
    const mixed = [inv(300, 5), inv(270, 5), inv(240, 5), inv(210, 30), inv(180, 30)];
    expect(latePayer([...mixed, inv(30, null)], 1000, TODAY)).toBeNull();
    expect(latePayer([...mixed, inv(31, null)], 1000, TODAY)).not.toBeNull();
  });

  it('yıllar önceki geç ödemeler bugün 10 günde ödeyeni peşinci saydırmaz', () => {
    const weekly = Array.from({ length: 50 }, (_, i) => inv(25 + i * 7, 10));
    const old = [inv(800, 45), inv(770, 45), inv(740, 45)];
    expect(latePayer([...old, ...weekly, inv(18, null)], 1000, TODAY)).toMatchObject({ usualDays: 10, oldest: { daysOpen: 18 } });
  });

  it('son bir yılda 45 günden 10 güne inen firma yeni alışkanlığına göre söylenir; küçük peşin alışlar bunu değiştirmez', () => {
    const slow = [330, 300, 270, 240].map((b) => inv(b, 45));
    const fast = (total: number, wait = 10) => Array.from({ length: 24 }, (_, i) => inv(25 + i * 7, wait, { total, payments: [{ day: plusDays(TODAY, wait - 25 - i * 7), amount: total }] }));
    expect(latePayer([...slow, ...fast(1000), inv(18, null)], 1000, TODAY)).toMatchObject({ usualDays: 10, oldest: { daysOpen: 18 } });
    expect(latePayer([...slow, ...fast(1000), inv(17, null)], 1000, TODAY)).toBeNull();
    expect(latePayer([...slow, ...fast(400), inv(50, null)], 1000, TODAY)).toBeNull();
    expect(latePayer([...slow, ...fast(400), inv(53, null)], 1000, TODAY)?.usualDays).toBe(45);
  });

  it('her hafta peşin, üç ayda bir veresiye alan firmanın alışkanlığı değişmiş sayılmaz', () => {
    const cash = Array.from({ length: 50 }, (_, i) => inv(8 + i * 7, 0, { total: 600, payments: [{ day: plusDays(TODAY, -8 - i * 7), amount: 600 }] }));
    const credit = [360, 270, 180, 100].map((b) => inv(b, 40));
    expect(latePayer([...credit, ...cash, inv(8, null)], 1000, TODAY)).toBeNull();
    expect(latePayer([...credit, ...cash, inv(48, null)], 1000, TODAY)?.usualDays).toBe(40);
  });

  it('kuruş farkı kalan fatura ödenmiş sayılır', () => {
    const cents = inv(90, null, { total: 100_000, payments: [{ day: plusDays(TODAY, -80), amount: 99_950 }] });
    expect(latePayer([...habit(), cents], 50, TODAY)).toBeNull();
    expect(latePayer([...habit().slice(1), cents, inv(40, null, { total: 5_000 })], 5_050, TODAY)).toMatchObject({ settled: 4, count: 1, amount: 5_000 });
    // Para gelmediyse küçük fatura kapanmış sayılmaz; yine de bunun için aranmaz.
    expect(latePayer([...habit(), inv(40, null, { total: 90 })], 90, TODAY)).toBeNull();
  });

  it('dörtten az ödenmiş faturayla yorum yapılmaz; tamamı iade edilen fatura sayılmaz', () => {
    expect(latePayer([...habit().slice(1), inv(90, null)], 1000, TODAY)).toBeNull();
    expect(latePayer([...habit().slice(1), inv(100, null, { total: 0 }), inv(90, null)], 1000, TODAY)).toBeNull();
  });

  it('parça ödenen fatura son parçayla kapanır; kalanı olan fatura yalnız kalanıyla sayılır', () => {
    const parts = inv(80, null, { payments: [{ day: plusDays(TODAY, -79), amount: 400 }] });
    const r = latePayer([...habit(), parts], 600, TODAY)!;
    expect(r).toMatchObject({ amount: 600, count: 1 });
    const late = inv(140, null, { payments: [{ day: plusDays(TODAY, -100), amount: 600 }, { day: plusDays(TODAY, -139), amount: 400 }] });
    expect(latePayer([late, inv(139, 40), inv(138, 40), inv(137, 40), inv(60, null)], 1000, TODAY)?.usualDays).toBe(40);
  });

  it('faturaya eşlenmeyen tahsilat en eski faturadan düşülür', () => {
    const open = [inv(60, null), inv(40, null)];
    expect(latePayer([...habit(), ...open], 1000, TODAY)).toMatchObject({ count: 1, amount: 1000, oldest: { daysOpen: 40 } });
    expect(latePayer([...habit(), ...open], 0, TODAY)).toBeNull();
  });

  it('ödeme planındaki ya da itirazlı fatura söylenmez', () => {
    expect(latePayer([...habit(), inv(60, null, { excused: 'PLAN' })], 1000, TODAY)).toBeNull();
  });

  it('haftalık faturaları ertesi ayın 5’inde topluca ödeyen firma, yıl boyunca hiçbir gün geç sayılmaz; ödemezse söylenir', () => {
    const weekly = Array.from({ length: 78 }, (_, i) => plusDays('2025-06-02', i * 7));
    const payday = (day: string) => `${day.slice(5, 7) === '12' ? Number(day.slice(0, 4)) + 1 : day.slice(0, 4)}-${String((Number(day.slice(5, 7)) % 12) + 1).padStart(2, '0')}-05`;
    const on = (today: string, lastPaid = '9999') => {
      const list = weekly.filter((d) => d <= today).map((day, i): SaleInvoice => ({ id: `h${i}`, documentNo: `H-${String(i).padStart(3, '0')}`, day, dueDate: null, total: 1000, excused: null, payments: payday(day) <= today && payday(day) <= lastPaid ? [{ day: payday(day), amount: 1000 }] : [] }));
      return latePayer(list, list.filter((x) => !x.payments.length).length * 1000, today);
    };
    const wrong = Array.from({ length: 365 }, (_, i) => plusDays('2025-11-01', i)).filter((d) => on(d));
    expect(wrong).toEqual([]);
    const r = on('2026-11-16', '2026-10-31')!;
    expect(r.oldest.day).toBe('2026-10-05');
    expect(r.usualDays).toBeGreaterThanOrEqual(30);
  });

  it('ayda bir ödeyen firma arada peşin de alırsa peşin alışlar alışkanlığı sıfıra indirmez', () => {
    const payday = (day: string) => `${day.slice(5, 7) === '12' ? Number(day.slice(0, 4)) + 1 : day.slice(0, 4)}-${String((Number(day.slice(5, 7)) % 12) + 1).padStart(2, '0')}-05`;
    const wrong = ([cashEvery, after]: number[]) => {
      const all = Array.from({ length: 78 }, (_, i) => plusDays('2025-06-02', i * 7)).map((day) => ({ day, paid: payday(day) }));
      for (let d = 3; d < 540; d += cashEvery) all.push({ day: plusDays('2025-06-02', d), paid: plusDays('2025-06-02', d + after) });
      return Array.from({ length: 365 }, (_, i) => plusDays('2025-11-01', i)).filter((today) => {
        const list = all.filter((x) => x.day <= today).map((x, i): SaleInvoice => ({ id: `p${i}`, documentNo: `P-${String(i).padStart(3, '0')}`, day: x.day, dueDate: null, total: 1000, excused: null, payments: x.paid <= today ? [{ day: x.paid, amount: 1000 }] : [] }));
        return latePayer(list, list.filter((x) => !x.payments.length).length * 1000, today);
      }).length;
    };
    expect([[7, 0], [15, 0], [7, 2], [7, 3], [15, 3]].map(wrong)).toEqual([0, 0, 0, 0, 0]);
  });

  it('veresiyesi üç ödemeden az olan peşinci firmada en uzun bekleyiş sınırdır', () => {
    const cash = [300, 280, 260, 240, 220].map((b) => inv(b, 0));
    expect(latePayer([...cash, inv(200, 30), inv(25, null)], 1000, TODAY)).toBeNull();
    expect(latePayer([...cash, inv(200, 30), inv(31, null)], 1000, TODAY)).not.toBeNull();
    expect(latePayer([...cash, inv(8, null)], 1000, TODAY)).not.toBeNull();
    // Tam üç veresiye ödemesi dört faturayı karşılamaz: bütün ödemelere bakılır.
    expect(latePayer([...cash, inv(200, 30), inv(150, 30), inv(100, 30), inv(60, null)], 1000, TODAY)).not.toBeNull();
  });

  it('hepsi bir iki günde ödenmişse alışkanlık bilinmez', () => {
    expect(latePayer([inv(200, 50), inv(190, 40), inv(180, 30), inv(170, 20), inv(90, null)], 1000, TODAY)).toBeNull();
  });

  it('fatura seçilmeden yapılan ödeme planının kalanı en eski faturadan düşülür', () => {
    const open = [inv(60, null), inv(40, null)];
    expect(latePayer([...habit(), ...open], 2000, TODAY, 2000)).toBeNull();
    expect(latePayer([...habit(), ...open], 2000, TODAY, 1000)).toMatchObject({ count: 1, amount: 1000, oldest: { daysOpen: 40 } });
  });

  it('eşlenmemiş tahsilat itirazdaki faturadan önce ötekini kapatır', () => {
    expect(latePayer([...habit(), inv(60, null, { excused: 'DISPUTE' }), inv(40, null)], 1000, TODAY)).toBeNull();
  });
});
