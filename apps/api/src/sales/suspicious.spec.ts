import { alertMessage, DEFAULT_RULES, discountPct, flagsOf } from './suspicious';

const sale = (o: Partial<Parameters<typeof flagsOf>[0]> = {}) => ({ type: 'SALE' as const, status: 'COMPLETED' as const, total: 10_000, discountTotal: 0, ...o });

describe('şüpheli işlem kuralları', () => {
  it('sıradan satış şüpheli değildir', () => {
    expect(flagsOf(sale())).toEqual([]);
  });

  it('iptal ve kapandıktan sonra iptal ayrılır', () => {
    expect(flagsOf(sale({ status: 'CANCELLED' }))).toEqual(['CANCELLED']);
    expect(flagsOf(sale({ status: 'CANCELLED', cancelledAfterClose: true }))).toEqual(['CANCELLED_AFTER_CLOSE']);
  });

  it('iptal edilmiş fişte indirim ya da iade ayrıca sayılmaz', () => {
    expect(flagsOf(sale({ status: 'CANCELLED', type: 'RETURN', discountTotal: 9_000 }))).toEqual(['CANCELLED']);
  });

  it('iade şüphelidir; en az tutarın altındaysa değildir', () => {
    expect(flagsOf(sale({ type: 'RETURN' }))).toEqual(['RETURN']);
    expect(flagsOf(sale({ type: 'RETURN', total: 4_999 }), { ...DEFAULT_RULES, returnMinTotal: 5_000 })).toEqual([]);
    expect(flagsOf(sale({ type: 'RETURN', total: 5_000 }), { ...DEFAULT_RULES, returnMinTotal: 5_000 })).toEqual(['RETURN']);
  });

  it('indirim oranı indirimsiz tutara göre hesaplanır', () => {
    expect(discountPct(8_000, 2_000)).toBe(20);
    expect(discountPct(10_000, 0)).toBe(0);
    expect(discountPct(0, 5_000)).toBe(100);
    expect(discountPct(6_667, 3_333)).toBe(33.3);
  });

  it('yüksek indirim: eşik dahil, altı değil', () => {
    expect(flagsOf(sale({ total: 8_000, discountTotal: 2_000 }))).toEqual(['HIGH_DISCOUNT']);
    expect(flagsOf(sale({ total: 8_001, discountTotal: 1_999 }))).toEqual([]);
    expect(flagsOf(sale({ total: 0, discountTotal: 5_000 }))).toEqual(['HIGH_DISCOUNT']);
  });

  it('yüksek indirimde en az indirim tutarı da aranır', () => {
    const rules = { ...DEFAULT_RULES, discountMinTotal: 5_000 };
    expect(flagsOf(sale({ total: 8_000, discountTotal: 2_000 }), rules)).toEqual([]);
    expect(flagsOf(sale({ total: 5_000, discountTotal: 5_000 }), rules)).toEqual(['HIGH_DISCOUNT']);
  });

  it('kapatılan tür hiç işaretlenmez', () => {
    const off = { ...DEFAULT_RULES, cancelEnabled: false, returnEnabled: false, discountEnabled: false };
    expect(flagsOf(sale({ status: 'CANCELLED' }), off)).toEqual([]);
    expect(flagsOf(sale({ type: 'RETURN' }), off)).toEqual([]);
    expect(flagsOf(sale({ total: 1_000, discountTotal: 9_000 }), off)).toEqual([]);
  });

  it('iade fişinde indirim kuralı çalışmaz', () => {
    expect(flagsOf(sale({ type: 'RETURN', total: 1_000, discountTotal: 9_000 }))).toEqual(['RETURN']);
  });
});

describe('ikram ve ödenmez kuralı', () => {
  const on = { ...DEFAULT_RULES, treatEnabled: true, treatMinTotal: 5_000, unpaidEnabled: true, unpaidMinTotal: 3_000 };

  it('kapalı başlar; açılınca eşiğe ulaşan tutar şüphelidir', () => {
    expect(flagsOf(sale({ treatValue: 90_000, unpaidValue: 90_000 }))).toEqual([]);
    expect(flagsOf(sale({ treatValue: 4_999, unpaidValue: 2_999 }), on)).toEqual([]);
    expect(flagsOf(sale({ treatValue: 5_000 }), on)).toEqual(['TREAT']);
    expect(flagsOf(sale({ unpaidValue: 3_000 }), on)).toEqual(['UNPAID']);
    expect(flagsOf(sale(), { ...on, treatMinTotal: 0, unpaidMinTotal: 0 })).toEqual([]);
  });

  it('var olan tür başta kalır; iptal, iade ve açık adisyonda çalışmaz', () => {
    expect(flagsOf(sale({ total: 5_000, discountTotal: 5_000, treatValue: 9_000, unpaidValue: 9_000 }), on)).toEqual(['HIGH_DISCOUNT', 'UNPAID', 'TREAT']);
    expect(flagsOf(sale({ status: 'CANCELLED', treatValue: 9_000 }), on)).toEqual(['CANCELLED']);
    expect(flagsOf(sale({ status: 'OPEN', treatValue: 9_000 }), on)).toEqual([]);
    expect(flagsOf(sale({ type: 'RETURN', treatValue: 9_000 }), on)).toEqual(['RETURN']);
  });

  it('bildirim ikramın ve ödenmezin tutarını yazar', () => {
    const e = { receipt: '7', total: 0, discountTotal: 0, staffName: 'Ali' };
    expect(alertMessage('Kadıköy', [{ ...e, kind: 'TREAT', amount: 30_000 }])).toEqual({ title: 'Kadıköy: ikram yapıldı', body: 'Fiş 7 · 0 TL · ikram 300 TL · Ali' });
    expect(alertMessage('Kadıköy', [{ ...e, kind: 'UNPAID', amount: 5_000 }])).toEqual({ title: 'Kadıköy: fiş ödenmez olarak kapatıldı', body: 'Fiş 7 · 0 TL · ödenmez 50 TL · Ali' });
    expect(alertMessage('Kadıköy', [{ ...e, kind: 'TREAT', amount: 30_000 }, { ...e, kind: 'UNPAID', amount: 5_000 }]).body).toBe('1 ödenmez, 1 ikram · toplam 350 TL');
  });
});

describe('şüpheli işlem bildirimi metni', () => {
  it('tek işlemde fişi, tutarı ve kişiyi söyler', () => {
    const m = alertMessage('Kadıköy', [{ kind: 'CANCELLED', receipt: 'A-12', total: 12_500, discountTotal: 0, staffName: 'Ayşe' }]);
    expect(m.title).toBe('Kadıköy: fiş iptal edildi');
    expect(m.body).toBe('Fiş A-12 · 125 TL · Ayşe');
  });

  it('yüksek indirimde tutarı ve oranı söyler', () => {
    const m = alertMessage('Kadıköy', [{ kind: 'HIGH_DISCOUNT', receipt: 'A-13', total: 7_500, discountTotal: 2_500, staffName: null }]);
    expect(m.title).toBe('Kadıköy: yüksek indirim yapıldı');
    expect(m.body).toBe('Fiş A-13 · 75 TL · indirim 25 TL (%25)');
  });

  it('birden çok işlemi tek bildirimde özetler', () => {
    const m = alertMessage('Kadıköy', [
      { kind: 'CANCELLED', receipt: '1', total: 10_000, discountTotal: 0, staffName: null },
      { kind: 'CANCELLED', receipt: '2', total: 5_000, discountTotal: 0, staffName: null },
      { kind: 'RETURN', receipt: '3', total: 2_000, discountTotal: 0, staffName: null },
      { kind: 'HIGH_DISCOUNT', receipt: '4', total: 6_000, discountTotal: 4_000, staffName: null },
    ]);
    expect(m.title).toBe('Kadıköy: 4 şüpheli işlem');
    expect(m.body).toBe('2 iptal, 1 iade, 1 yüksek indirim · toplam 210 TL');
  });

  it('bir fişin birden çok türü tek işlemdir; aynı para iki kez toplanmaz', () => {
    const coupon = (saleId: string) => (['HIGH_DISCOUNT', 'TREAT'] as const).map((kind) => ({ kind, saleId, receipt: saleId, total: 10_000, discountTotal: 8_000, staffName: 'Ali', ...(kind === 'TREAT' ? { amount: 8_000 } : {}) }));
    expect(alertMessage('Kadıköy', coupon('A1'))).toEqual({ title: 'Kadıköy: yüksek indirim yapıldı', body: 'Fiş A1 · 100 TL · indirim 80 TL (%44,4) · ikram 80 TL · Ali' });
    expect(alertMessage('Kadıköy', [...coupon('A1'), ...coupon('A2')])).toEqual({ title: 'Kadıköy: 2 şüpheli işlem', body: '2 yüksek indirim, 2 ikram' });
  });

  it('tutarı satışın para birimiyle yazar; iki birimde toplam yazmaz', () => {
    const e = (kind: 'CANCELLED' | 'RETURN', currency: string) => ({ kind, receipt: '1', total: 10_000, discountTotal: 0, staffName: null, currency });
    expect(alertMessage('Kadıköy', [e('RETURN', 'EUR')]).body).toBe('Fiş 1 · 100 EUR');
    expect(alertMessage('Kadıköy', [e('RETURN', 'EUR'), e('RETURN', 'EUR')]).body).toBe('2 iade · toplam 200 EUR');
    expect(alertMessage('Kadıköy', [e('RETURN', 'EUR'), e('CANCELLED', 'TRY')]).body).toBe('1 iptal, 1 iade');
  });
});
