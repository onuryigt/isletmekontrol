import { repeatFail, type ScoredAnswer } from './repeat-fails';

const at = (d: number, h = 12) => new Date(Date.UTC(2026, 10, d, h));
const a = (d: number, passed: boolean, task: ScoredAnswer['task'] = null, note: string | null = null): ScoredAnswer => ({ inspectionId: `d${d}`, at: at(d), day: `2026-11-${String(d).padStart(2, '0')}`, passed, note, task });
const done = (id: string, d: number) => ({ id, completedAt: at(d) });

describe('denetimde düzelmeyen madde', () => {
  it('yalnız son denetimlerde üst üste kalan sayılır; arada geçen diziyi keser', () => {
    expect(repeatFail([a(1, false), a(8, true), a(15, false)])).toBeNull();
    expect(repeatFail([a(15, false), a(1, false), a(8, false, null, 'x')])).toMatchObject({ streak: 3, since: '2026-11-01', last: { inspectionId: 'd15' }, state: 'NONE', failedFixes: 0 });
    expect(repeatFail([a(1, false), a(8, false), a(15, true)])).toBeNull();
  });

  it('görev bittiği hâlde kalan madde geri gelmiş sayılır', () => {
    expect(repeatFail([a(1, false, done('g1', 4)), a(8, false)])).toMatchObject({ state: 'RETURNED', failedFixes: 1 });
    expect(repeatFail([a(1, false, done('g1', 4)), a(8, false, done('g2', 10)), a(15, false)])).toMatchObject({ state: 'RETURNED', failedFixes: 2 });
  });

  it('görev sürüyorsa ya da son denetimden sonra bittiyse öyle söylenir', () => {
    expect(repeatFail([a(1, false, done('g1', 4)), a(8, false, { id: 'g2', completedAt: null })])).toMatchObject({ state: 'OPEN', failedFixes: 1 });
    expect(repeatFail([a(1, false), a(8, false, done('g2', 9))])).toMatchObject({ state: 'CHECKING', failedFixes: 0 });
  });

  it('yeniden açılıp bitirilen denetimin kendi görevi düzeltmemiş sayılmaz', () => {
    expect(repeatFail([a(1, false), { ...a(8, false, done('g2', 9)), at: at(12) }])).toMatchObject({ state: 'CHECKING', failedFixes: 0 });
  });

  it('aynı görev iki denetime bağlıysa bir kez sayılır', () => {
    expect(repeatFail([a(1, false, done('g1', 9)), a(8, false, done('g1', 9)), a(15, false)])).toMatchObject({ failedFixes: 1, streak: 3 });
  });
});
