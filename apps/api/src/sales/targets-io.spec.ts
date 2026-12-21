import { ImportBranch, parseTl, planImport } from './targets-io';

const header = ['İşletme', 'Şube', 'Şube kimliği', 'Pazartesi (TL)', 'Salı (TL)', 'Çarşamba (TL)', 'Perşembe (TL)', 'Cuma (TL)', 'Cumartesi (TL)', 'Pazar (TL)', 'Bildirim eşiği (%)'];
const branch = (id: string, name: string, businessName = 'Kafe', canManage = true, current: ImportBranch['current'] = null): ImportBranch => ({ id, name, businessName, canManage, current });

describe('ciro hedefi içe aktarma', () => {
  it('Türkçe ve noktalı tutarları okur', () => {
    expect(parseTl('18.450,50')).toBe(1_845_050);
    expect(parseTl('18.450')).toBe(1_845_000);
    expect(parseTl('18450.5')).toBe(1_845_050);
    expect(parseTl('12.000 TL')).toBe(1_200_000);
    expect(parseTl(null)).toBe(0);
    expect(parseTl('abc')).toBeNull();
    expect(parseTl(-5)).toBeNull();
  });
  it('aynı ad iki işletmede varsa işletme sütunu ister; yetkisiz ve yinelenen şube hatalı', () => {
    const list = [branch('a', 'Merkez', 'Kafe'), branch('b', 'Merkez', 'Lokanta'), branch('c', 'Sahil', 'Kafe', false)];
    const days = [1, 1, 1, 1, 1, 1, 1];
    const { rows } = planImport([header, ['', 'Merkez', '', ...days, 100], ['Lokanta', 'Merkez', '', ...days, 100], ['', '', 'b', ...days, 100], ['', 'Sahil', '', ...days, 100]], list);
    expect(rows.map((r) => r.status)).toEqual(['ERROR', 'NEW', 'ERROR', 'ERROR']);
    expect(rows[2].error).toContain('birden çok kez');
    expect(rows[3].error).toContain('yetkiniz yok');
  });
  it('mevcut hedefle aynıysa SAME, farklıysa CHANGED; eşik boşsa eskisi kalır', () => {
    const cur = { dailyAmounts: [100, 100, 100, 100, 100, 100, 100], alertThresholdPct: 80 };
    const list = [branch('a', 'Merkez', 'Kafe', true, cur)];
    expect(planImport([header, ['', 'Merkez', '', 1, 1, 1, 1, 1, 1, 1, '']], list).rows[0]).toMatchObject({ status: 'SAME', alertThresholdPct: 80 });
    expect(planImport([header, ['', 'Merkez', '', 2, 1, 1, 1, 1, 1, 1, '']], list).rows[0].status).toBe('CHANGED');
    expect(planImport([header, ['', 'Merkez', '', 1, 1, 1, 1, 1, 1, 1, 150]], list).rows[0].status).toBe('ERROR');
  });
  it('eksik gün sütununu bildirir', () => {
    expect(planImport([['Şube', 'Pazartesi']], []).missingColumns).toContain('Salı');
  });
});
