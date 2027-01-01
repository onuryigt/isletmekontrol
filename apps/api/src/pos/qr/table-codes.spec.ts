import { rarelyScanned } from './table-codes';

const t = (id: string, seated: number, scans: number) => ({ id, name: id, area: 'Salon', seated, scans });

describe('karekodu az okutulan masalar', () => {
  it('öteki masaların olağan oranına göre beklenenin çok altında kalan masa yazar, en çok kaçan önce', () => {
    const rows = [t('M1', 40, 32), t('M2', 40, 28), t('M3', 20, 0), t('M4', 40, 2), t('M5', 30, 12)];
    expect(rarelyScanned(rows).map((r) => [r.id, r.usual])).toEqual([['M4', 22], ['M3', 10]]);
  });

  it('az kullanılan masa ve karekodun hiç okutulmadığı şube yazılmaz', () => {
    expect(rarelyScanned([t('M1', 40, 32), t('M2', 40, 30), t('M3', 5, 0)])).toEqual([]);
    expect(rarelyScanned([t('M1', 40, 0), t('M2', 40, 1)])).toEqual([]);
    expect(rarelyScanned([t('M1', 40, 0)])).toEqual([]);
  });
});
