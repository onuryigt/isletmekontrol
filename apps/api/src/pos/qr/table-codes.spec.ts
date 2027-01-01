import { rarelyScanned } from './table-codes';

const t = (id: string, seated: number, scans: number) => ({ id, name: id, area: 'Salon', seated, scans });

describe('karekodu az okutulan masalar', () => {
  it('öteki masaların ortanca oranına göre beklenenin çok altında kalan masa yazar, en çok kaçan önce', () => {
    const rows = [t('M1', 40, 32), t('M2', 40, 28), t('M3', 30, 0), t('M4', 60, 3), t('M5', 30, 18), t('M6', 30, 12)];
    expect(rarelyScanned(rows).map((r) => [r.id, r.usual])).toEqual([['M4', 36], ['M3', 18]]);
  });

  it('ilk haftalarda az kayıtla sağlam kod gösterilmez', () => {
    expect(rarelyScanned(Array.from({ length: 30 }, (_, i) => t('M' + i, 20, i % 5)))).toEqual([]);
    expect(rarelyScanned([t('M1', 40, 32), t('M2', 40, 30), t('M3', 40, 30), t('M4', 5, 0)])).toEqual([]);
  });

  it('bağlantısı paylaşılan tek masa ötekileri listeye sokmaz; kıyas için en az üç masa gerekir', () => {
    expect(rarelyScanned([t('M0', 40, 400), ...Array.from({ length: 9 }, (_, i) => t('M' + (i + 1), 40, 8))])).toEqual([]);
    expect(rarelyScanned([t('M1', 40, 32), t('M2', 40, 30), t('M3', 40, 0)])).toEqual([]);
    expect(rarelyScanned([t('M1', 40, 0), t('M2', 40, 1), t('M3', 40, 0), t('M4', 40, 0)])).toEqual([]);
  });
});
