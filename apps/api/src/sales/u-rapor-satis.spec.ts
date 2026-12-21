import { averageBasis, DEVIATION_MARK, staffDeviation } from './sales-depth.service';
import { branchChange, treatLimits } from './network-reports';
import { discountAlert, feeOf, netCollection } from './sales-report-settings';

describe('u-rapor-satis: saf hesaplar', () => {
  it('kesinti oranı etiketle büyük/küçük harf ve boşluktan bağımsız eşleşir; net tahsilat kuruşa yuvarlanır', () => {
    const fees = [{ label: 'Kredi  Kartı', rateBp: 175 }];
    expect(feeOf(fees, 'kredi kartı')).toBe(175);
    expect(feeOf(fees, 'KREDI KARTI')).toBe(175);
    expect(feeOf(fees, 'Nakit')).toBeNull();
    expect(netCollection(10_001, 175)).toEqual({ fee: 175, net: 9_826 });
    expect(netCollection(5_000, null)).toEqual({ fee: null, net: 5_000 });
  });

  it('indirim eşiği: oran ya da tutar; ikisi de yoksa uyarı yok', () => {
    expect(discountAlert({ discountStaffRateBp: 2_000, discountStaffAmount: null }, 300, 1_300)).toContain('Oran %23');
    expect(discountAlert({ discountStaffRateBp: 2_000, discountStaffAmount: null }, 100, 1_300)).toBeNull();
    expect(discountAlert({ discountStaffRateBp: null, discountStaffAmount: 500 }, 500, 0)).toContain('Tutar');
    expect(discountAlert({ discountStaffRateBp: null, discountStaffAmount: null }, 10_000, 10_000)).toBeNull();
  });

  it('personel sapması: sütun ortalamasına göre yüzde; tek garsonda kıyas yok', () => {
    const rows = [{ c_0: 10 }, { c_0: 1 }, { c_0: 1 }];
    expect(staffDeviation(rows, ['c_0'])).toBe(3);
    expect(rows.map((r: any) => r.dev_c_0)).toEqual([150, -75, -75]);
    expect(staffDeviation([{ c_0: 5 }], ['c_0'])).toBe(0);
    expect(DEVIATION_MARK).toBe(25);
  });

  it('ortalama tabanı cümlesi', () => {
    expect(averageBasis(0, 2)).toContain('bütün');
    expect(averageBasis(2, 2)).toContain('hariç');
    expect(averageBasis(1, 3)).toContain('3 işletmenin 1 tanesinde');
  });

  it('olağandışı ikram eşiği: süzgeç > ayar > varsayılan', () => {
    expect(treatLimits({}, undefined)).toEqual({ factor: 2, minTreat: 5_000 });
    expect(treatLimits({}, { treatFactorBp: 35_000, treatMin: 0 })).toEqual({ factor: 3.5, minTreat: 0 });
    expect(treatLimits({ factor: 4, minTreat: 10 }, { treatFactorBp: 35_000, treatMin: 0 })).toEqual({ factor: 4, minTreat: 1_000 });
  });

  it('şube değişimi: önceki dönem sıfırsa değişim boş', () => {
    const s = branchChange([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], { b_a: 5, b_b: 3 }, [{ br: 'a', quantity: 2, revenue: 0 }], 'quantity', { fromDay: '2026-12-01', toDay: '2026-12-02' });
    expect(s.rows).toEqual([
      { branch: 'A', current: 5, previous: 2, diff: 3, change: 150 },
      { branch: 'B', current: 3, previous: 0, diff: 3, change: null },
    ]);
  });
});
