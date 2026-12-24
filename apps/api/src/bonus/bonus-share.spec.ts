import { apportion, distribute, ShareInput, weightOf, workedMinutes } from './bonus-share';

const p = (o: Partial<ShareInput> & { membershipId: string }): ShareInput => ({ name: o.membershipId, roleId: null, minutes: 0, excluded: false, manualPercent: null, ...o });

describe('prim paylaşımı', () => {
  it('kuruş kalanını en büyük küsurattan dağıtır, toplam havuza eşit', () => {
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(apportion(1001, [2, 1]).reduce((a, b) => a + b, 0)).toBe(1001);
    expect(apportion(10, [0, 0])).toEqual([0, 0]);
    expect(apportion(7, [3, 0, 1])).toEqual([5, 0, 2]);
  });

  it('eşit kuralda herkes aynı payı alır', () => {
    const d = distribute({ pool: 30000, method: 'EQUAL', minMinutes: 0, roleWeights: {}, people: [p({ membershipId: 'a' }), p({ membershipId: 'b' }), p({ membershipId: 'c' })] });
    expect(d.lines.map((l) => l.amount)).toEqual([10000, 10000, 10000]);
  });

  it('saate göre kural süreyle orantılı; en az süreyi doldurmayan paya girmez', () => {
    const d = distribute({
      pool: 90000,
      method: 'HOURS',
      minMinutes: 600,
      roleWeights: {},
      people: [p({ membershipId: 'a', minutes: 1200 }), p({ membershipId: 'b', minutes: 600 }), p({ membershipId: 'c', minutes: 300 })],
    });
    expect(d.lines.map((l) => l.amount)).toEqual([60000, 30000, 0]);
    expect(d.lines[2].skipped).toBe('MIN_HOURS');
  });

  it('saat × rol katsayısı; katsayısı tanımsız rol 1 sayılır', () => {
    const w = { chef: 2 };
    expect(weightOf('HOURS_ROLE', p({ membershipId: 'a', minutes: 60, roleId: 'chef' }), w)).toBe(120);
    expect(weightOf('HOURS_ROLE', p({ membershipId: 'b', minutes: 60, roleId: 'waiter' }), w)).toBe(60);
    const d = distribute({ pool: 3000, method: 'ROLE', minMinutes: 0, roleWeights: w, people: [p({ membershipId: 'a', roleId: 'chef' }), p({ membershipId: 'b', roleId: 'waiter' })] });
    expect(d.lines.map((l) => l.amount)).toEqual([2000, 1000]);
  });

  it('elle çıkarılan kişi pay almaz, payı diğerlerine kalır', () => {
    const d = distribute({ pool: 1000, method: 'EQUAL', minMinutes: 0, roleWeights: {}, people: [p({ membershipId: 'a', excluded: true }), p({ membershipId: 'b' })] });
    expect(d.lines.map((l) => [l.amount, l.skipped])).toEqual([
      [0, 'EXCLUDED'],
      [1000, null],
    ]);
  });

  it('elle yüzde: süre eşiği uygulanmaz, yüzde toplamı bildirilir', () => {
    const d = distribute({
      pool: 10000,
      method: 'MANUAL',
      minMinutes: 9999,
      roleWeights: {},
      people: [p({ membershipId: 'a', manualPercent: 70 }), p({ membershipId: 'b', manualPercent: 30 }), p({ membershipId: 'c' })],
    });
    expect(d.lines.map((l) => l.amount)).toEqual([7000, 3000, 0]);
    expect(d.lines[2].skipped).toBe('NO_WEIGHT');
    expect(d.percentTotal).toBe(100);
  });

  it('çalışma süresi molalar düşülerek hesaplanır; açık kayıt sayılmaz', () => {
    const t = (h: number, m = 0) => new Date(Date.UTC(2027, 0, 4, h, m));
    expect(workedMinutes([{ clockInAt: t(9), clockOutAt: t(17), breaks: [{ startedAt: t(12), endedAt: t(12, 30) }, { startedAt: t(15), endedAt: null }] }])).toBe(450);
    expect(workedMinutes([{ clockInAt: t(9), clockOutAt: null, breaks: [] }])).toBe(0);
  });

  it('çalışma süresi çalışma saatleri raporuyla aynıdır: toplam yuvarlanır, kaydın dışındaki mola düşülmez', () => {
    const t = (h: number, m = 0, s = 0) => new Date(Date.UTC(2027, 0, 4, h, m, s));
    expect(workedMinutes([8, 10, 12].map((h) => ({ clockInAt: t(h), clockOutAt: t(h + 1, 0, 20), breaks: [] })))).toBe(181);
    expect(workedMinutes([{ clockInAt: t(9), clockOutAt: t(17), breaks: [{ startedAt: t(16, 30), endedAt: t(17, 30) }] }])).toBe(450);
  });
});
