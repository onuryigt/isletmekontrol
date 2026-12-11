import { branchWindow, personalWindow, quietDecision } from './quiet';

const IST = 'Europe/Istanbul';
const pref = (over: Partial<Parameters<typeof personalWindow>[0] & object> = {}) => ({
  quietEnabled: true,
  quietStart: 1320,
  quietEnd: 480,
  quietTimeZone: IST,
  quietMode: 'DIGEST' as const,
  ...over,
});

describe('sessiz saat kararı', () => {
  const night = new Date('2026-12-11T21:30:00Z'); // İstanbul 00:30
  const noon = new Date('2026-12-12T09:00:00Z'); // İstanbul 12:00

  it('kapalıysa ya da aralık dışındaysa hemen gönderilir', () => {
    expect(quietDecision(night, [personalWindow(pref({ quietEnabled: false }))])).toEqual({ quiet: false });
    expect(quietDecision(noon, [personalWindow(pref())])).toEqual({ quiet: false });
    expect(quietDecision(night, [personalWindow(null)])).toEqual({ quiet: false });
  });

  it('gece yarısından sonra: aynı sabah 08:00e bekletilir', () => {
    const d = quietDecision(night, [personalWindow(pref())]);
    expect(d).toEqual({ quiet: true, mode: 'DIGEST', releaseAt: new Date('2026-12-12T05:00:00Z') });
  });

  it('kipi "atla" olan bir aralık varsa hiç gönderilmez', () => {
    const d = quietDecision(night, [personalWindow(pref()), branchWindow({ enabled: true, useOpenHours: false, start: 0, end: 360, mode: 'SKIP' }, null, IST)]);
    expect(d.quiet && d.mode).toBe('SKIP');
  });

  it('iki aralık sessizse en geç biteni bekler', () => {
    const branch = branchWindow({ enabled: true, useOpenHours: false, start: 1380, end: 600, mode: 'DIGEST' }, null, IST);
    const d = quietDecision(night, [personalWindow(pref()), branch]);
    expect(d.quiet && d.releaseAt.toISOString()).toBe('2026-12-12T07:00:00.000Z');
  });

  it('şube çalışma saatleri dışı: gece yarısını geçen şube 02:00–18:00 sessiz', () => {
    const row = { enabled: true, useOpenHours: true, start: 1380, end: 480, mode: 'DIGEST' as const };
    const w = branchWindow(row, { openHour: 18, closeHour: 2 }, IST);
    expect(w).toMatchObject({ start: 120, end: 1080 });
    // İstanbul 01:30: şube açık, sessiz değil
    expect(quietDecision(new Date('2026-12-11T22:30:00Z'), [w])).toEqual({ quiet: false });
    // İstanbul 10:00: kapalı, 18:00e kadar bekler
    const d = quietDecision(new Date('2026-12-12T07:00:00Z'), [w]);
    expect(d.quiet && d.releaseAt.toISOString()).toBe('2026-12-12T15:00:00.000Z');
  });

  it('çalışma saati girilmemişse sabit aralık, 24 saat açıksa sessiz saat yok', () => {
    const row = { enabled: true, useOpenHours: true, start: 1380, end: 480, mode: 'DIGEST' as const };
    expect(branchWindow(row, null, IST)).toMatchObject({ start: 1380, end: 480 });
    expect(branchWindow(row, { openHour: 0, closeHour: 24 }, IST)).toBeNull();
    expect(branchWindow({ ...row, enabled: false }, null, IST)).toBeNull();
  });

  it('kişinin saat dilimi kullanılır', () => {
    // 21:30 UTC: İstanbul 00:30 (sessiz), Londra 21:30 (sessiz değil)
    expect(quietDecision(night, [personalWindow(pref({ quietTimeZone: 'Europe/London' }))])).toEqual({ quiet: false });
  });
});
