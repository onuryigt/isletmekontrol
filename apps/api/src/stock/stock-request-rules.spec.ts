import { dec } from './stock';
import type { UnitRow } from './stock-common';
import { checkOrder, deliveryDays, isoWeekday, OrderLine, OrderRule, violationText } from './stock-request-rules';

const unit = (id: string, family: UnitRow['family'], ratio: number): UnitRow => ({ id, name: id, abbreviation: id, family, ratio: dec(ratio), archivedAt: null });
const kg = unit('kg', 'WEIGHT', 1000);
const g = unit('g', 'WEIGHT', 1);
const IST = 'Europe/Istanbul';
const rule = (r: Partial<OrderRule> = {}): OrderRule => ({ mode: 'BLOCK', weekdays: [], leadDays: 0, cutoffMinute: null, minAmount: null, ...r });
const line = (l: Partial<OrderLine> = {}): OrderLine => ({ productId: 'p', productName: 'Un', quantity: dec(1), unit: kg, stockUnit: kg, cost: dec(1000), pack: null, ...l });

describe('ürün talebi: sipariş kuralları', () => {
  // 1 Mart 2027 Pazartesi; İstanbul UTC+3.
  const monday = '2027-03-01';
  const at = (hhmm: string, day = monday) => new Date(`${day}T${hhmm}:00+03:00`);

  it('son saat: bir dakika önce yetişir, saatinde geçmiştir; gün şubenin saatine göredir', () => {
    expect(isoWeekday(monday)).toBe(1);
    const r = rule({ weekdays: [2, 5], leadDays: 1, cutoffMinute: 17 * 60 });
    const check = (now: Date, neededDate: string | null = '2027-03-02', tz = IST) => checkOrder(r, { neededDate, now, tz, currency: 'TRY', lines: [line()] });
    expect(check(at('16:59')).violations).toEqual([]);
    expect(check(at('17:00')).violations).toEqual([{ code: 'CUTOFF', blocking: true, neededDate: '2027-03-02', cutoffAt: '2027-03-01T14:00:00.000Z', cutoffLocal: '2027-03-01 17:00', nextDate: '2027-03-05' }]);
    expect(check(at('17:00'), '2027-03-02', 'Europe/London').violations).toEqual([]);
    expect(check(at('17:00'), null).neededDate).toBe('2027-03-05');
    expect(check(at('12:00'), '2027-03-03').violations).toEqual([{ code: 'DELIVERY_DAY', blocking: true, neededDate: '2027-03-03', nextDate: '2027-03-02' }]);
  });

  it('yaz saatine geçilen günde son saat yerel saattir', () => {
    // Berlin 28 Mart 2027'de UTC+1'den UTC+2'ye geçer.
    expect(deliveryDays(rule({ cutoffMinute: 10 * 60 }), new Date('2027-03-27T05:00:00Z'), 'Europe/Berlin', 2)).toEqual([
      { date: '2027-03-27', cutoffAt: '2027-03-27T09:00:00.000Z' },
      { date: '2027-03-28', cutoffAt: '2027-03-28T08:00:00.000Z' },
    ]);
  });

  it('takvim koymayan kural boş günü doldurmaz; uzun hazırlık süresinde de gün bulunur', () => {
    expect(checkOrder(rule({ minAmount: 1 }), { neededDate: null, now: at('12:00'), tz: IST, currency: 'TRY', lines: [line()] })).toMatchObject({ neededDate: null, violations: [] });
    expect(deliveryDays(rule({ weekdays: [1], leadDays: 30 }), at('12:00'), IST, 3).map((d) => d.date)).toEqual(['2027-04-05', '2027-04-12', '2027-04-19']);
    expect(checkOrder(null, { neededDate: null, now: at('12:00'), tz: IST, currency: 'TRY', lines: [line({ pack: dec(5) })] }).violations).toEqual([]);
  });

  it('en düşük tutar sınırda geçer; maliyeti bilinmeyen ürün varken engellemez', () => {
    const amount = (min: number, lines: OrderLine[]) => checkOrder(rule({ minAmount: min }), { neededDate: null, now: at('12:00'), tz: IST, currency: 'TRY', lines }).violations;
    const half = line({ quantity: dec(500), unit: g });
    expect(amount(500, [half])).toEqual([]);
    expect(amount(501, [half])).toEqual([{ code: 'MIN_AMOUNT', blocking: true, minAmount: 501, amount: 500, unpricedCount: 0, currency: 'TRY' }]);
    expect(amount(501, [half, line({ cost: null })])).toEqual([{ code: 'MIN_AMOUNT', blocking: false, minAmount: 501, amount: null, unpricedCount: 1, currency: 'TRY' }]);
  });

  it('koli katı stok biriminde ölçülür, öneri satırın birimiyle yukarı yuvarlanır', () => {
    const pack = (l: Partial<OrderLine>) => checkOrder(rule({ mode: 'WARN' }), { neededDate: null, now: at('12:00'), tz: IST, currency: 'TRY', lines: [line(l)] }).violations;
    expect(pack({ quantity: dec(7500), unit: g, pack: dec(2.5) })).toEqual([]);
    expect(pack({ quantity: dec(6000), unit: g, pack: dec(2.5) })).toEqual([expect.objectContaining({ code: 'PACK', blocking: false, suggestedQuantity: 7500, packQuantity: 2.5 })]);
    expect(pack({ quantity: dec(0.3), pack: dec(0.1) })).toEqual([]);
  });

  it('cümleler altı dilde vardır, değerler korunur', () => {
    const all = [
      { code: 'DELIVERY_DAY', blocking: true, neededDate: '2027-03-03', nextDate: '2027-03-05' },
      { code: 'CUTOFF', blocking: true, neededDate: '2027-03-03', cutoffAt: '', cutoffLocal: '2027-03-02 17:00', nextDate: '2027-03-05' },
      { code: 'MIN_AMOUNT', blocking: true, minAmount: 100_000, amount: 5_000, unpricedCount: 0, currency: 'TRY' },
      { code: 'MIN_AMOUNT', blocking: true, minAmount: 100_000, amount: null, unpricedCount: 0, currency: 'TRY' },
      { code: 'MIN_AMOUNT', blocking: false, minAmount: 100_000, amount: null, unpricedCount: 2, currency: 'TRY' },
      { code: 'PACK', blocking: true, productId: 'p', productName: 'Un', quantity: 6, unit: 'kg', packQuantity: 2.5, packUnit: 'kg', suggestedQuantity: 7.5 },
    ] as const;
    expect(violationText('tr', all[1])).toBe('03.03.2027 teslimi için son sipariş saati (02.03.2027 17:00) geçti. İlk uygun teslim günü: 05.03.2027.');
    expect(violationText('tr', all[2])).toBe('Talebin tutarı 50,00 TL; en düşük tutar 1.000,00 TL.');
    expect(violationText('en', { ...all[2], currency: 'EUR' })).toBe('The request totals 50,00 EUR; the minimum is 1.000,00 EUR.');
    for (const v of all) {
      const tr = violationText('tr', v);
      expect(tr).not.toMatch(/[{}]/);
      for (const lang of ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const) {
        const other = violationText(lang, v);
        expect(other).not.toBe(tr);
        for (const n of tr.match(/\d[\d.,:]*\d|\d/g)!) expect(other).toContain(n);
      }
    }
  });
});
