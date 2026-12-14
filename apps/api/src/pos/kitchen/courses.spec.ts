import { checkSkip, checkUnskip, courseName, CourseError, firePlan, sendPlan } from './courses';

const err = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof CourseError ? [e.code, e.status] : e;
  }
  return null;
};

describe('marş durum makinesi', () => {
  it('kapalıyken ya da marşsız kalemde her şey hemen gider', () => {
    const off = sendPlan({ enabled: false, hold: true, existing: [], courses: [1, 2] });
    expect([off.statusOf(1), off.statusOf(2), off.fire, off.hold]).toEqual(['SENT', 'SENT', [], []]);
    const none = sendPlan({ enabled: true, hold: true, existing: [], courses: [null] });
    expect(none.statusOf(null)).toBe('SENT');
  });

  it('kısmi gönderimde seçili bileşen giderken mevcut marşları ateşlemez', () => {
    const existing = [{ number: 2, status: 'HELD' }, { number: 3, status: 'SKIPPED' }];
    const plan = sendPlan({ enabled: true, hold: false, selectedOnly: true, courses: [2, 3, 4], existing });
    expect(plan.fire).toEqual([4]);
    expect(plan.statusOf(2)).toBe('SENT');
    expect(plan.statusOf(3)).toBe('SENT');
  });

  it('ilk gönderimde en düşük marş ateşlenir, sonrakiler bekler', () => {
    const p = sendPlan({ enabled: true, hold: true, existing: [], courses: [null, 2, 1, 3, 2] });
    expect([p.statusOf(null), p.statusOf(1), p.statusOf(2), p.statusOf(3)]).toEqual(['SENT', 'SENT', 'HELD', 'HELD']);
    expect(p.fire).toEqual([1]);
    expect(p.hold).toEqual([2, 3]);
  });

  it('ateşlenmiş marşa eklenen kalem hemen gider; bekleyen marşa eklenen bekler', () => {
    const existing = [
      { number: 1, status: 'FIRED' },
      { number: 2, status: 'HELD' },
    ];
    const p = sendPlan({ enabled: true, hold: true, existing, courses: [1, 2, 3] });
    expect([p.statusOf(1), p.statusOf(2), p.statusOf(3)]).toEqual(['SENT', 'HELD', 'HELD']);
    expect(p.fire).toEqual([]);
    expect(p.hold).toEqual([3]);
  });

  it('bekletmesiz gönderim kalemlerin marşlarını ateşler', () => {
    const p = sendPlan({ enabled: true, hold: false, existing: [{ number: 1, status: 'FIRED' }], courses: [1, 2] });
    expect([p.statusOf(2), p.fire]).toEqual(['SENT', [2]]);
  });

  it('ateşleme: numara zorunlu, boş marş 400, çift ateşleme 409, sıra dışı uyarısı, atlanan marş birlikte gider', () => {
    expect(err(() => firePlan({ course: undefined, existing: [], hasItems: true }))).toEqual(['POS_COURSE_REQUIRED', 400]);
    expect(err(() => firePlan({ course: 3, existing: [], hasItems: false }))).toEqual(['POS_COURSE_EMPTY', 400]);
    expect(err(() => firePlan({ course: 2, existing: [{ number: 2, status: 'FIRED' }], hasItems: true }))).toEqual(['POS_COURSE_FIRED', 409]);
    expect(firePlan({ course: 3, existing: [{ number: 1, status: 'FIRED' }, { number: 2, status: 'HELD' }, { number: 3, status: 'HELD' }], hasItems: true })).toEqual({ fire: [3], outOfOrder: true });
    expect(firePlan({ course: 3, existing: [{ number: 2, status: 'SKIPPED' }, { number: 3, status: 'HELD' }], hasItems: true })).toEqual({ fire: [2, 3], outOfOrder: false });
    // Kendi kalemi yok ama atlanmış marşın kalemleri var: ateşleme geçerli.
    expect(firePlan({ course: 3, existing: [{ number: 2, status: 'SKIPPED' }], hasItems: false }).fire).toEqual([2, 3]);
  });

  it('atlama ve 10 sn içinde geri alma', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    expect(err(() => checkSkip({ course: 2, existing: [{ number: 2, status: 'HELD' }] }))).toBeNull();
    expect(err(() => checkSkip({ course: 2, existing: [] }))).toEqual(['POS_COURSE_EMPTY', 400]);
    expect(err(() => checkSkip({ course: 2, existing: [{ number: 2, status: 'FIRED' }] }))).toEqual(['POS_COURSE_FIRED', 409]);
    expect(err(() => checkSkip({ course: 2, existing: [{ number: 2, status: 'SKIPPED' }] }))).toEqual(['POS_COURSE_SKIPPED', 409]);
    const skipped = (ms: number) => [{ number: 2, status: 'SKIPPED', skippedAt: new Date(now.getTime() - ms) }];
    expect(err(() => checkUnskip({ course: 2, existing: skipped(9_000), now }))).toBeNull();
    expect(err(() => checkUnskip({ course: 2, existing: skipped(11_000), now }))).toEqual(['POS_UNSKIP_EXPIRED', 409]);
    expect(err(() => checkUnskip({ course: 2, existing: [{ number: 2, status: 'HELD' }], now }))).toEqual(['POS_COURSE_NOT_SKIPPED', 409]);
  });

  it('marş adı', () => {
    expect([courseName(1, ['Başlangıç']), courseName(2, ['Başlangıç']), courseName(null, [])]).toEqual(['Başlangıç', '2. Marş', null]);
  });
});
