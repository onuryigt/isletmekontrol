import { isSavedStep, markDone, markSkipped, progress } from './steps';

const base = { emailVerified: false, completed: [] as string[], skipped: [] as string[], dismissed: false };

describe('kurulum adımları', () => {
  it('yeni hesapta ilk adım işletme bilgileri ve sihirbaz kendiliğinden açılır', () => {
    const p = progress(base);
    expect(p.steps.map((s) => s.key)).toEqual(['EMAIL', 'BUSINESS', 'BRANCH', 'TEAM', 'SALES']);
    expect(p.nextStep).toBe('BUSINESS');
    expect(p.autoOpen).toBe(true);
    expect(p.doneCount).toBe(0);
    expect(p.total).toBe(5);
    expect(p.finished).toBe(false);
  });

  it('kaldığı yerden devam: ilk yapılmamış adım, yoksa ilk atlanan', () => {
    expect(progress({ ...base, completed: ['BUSINESS'], skipped: ['BRANCH'] }).nextStep).toBe('TEAM');
    const p = progress({ ...base, completed: ['BUSINESS', 'TEAM', 'SALES'], skipped: ['BRANCH'] });
    expect(p.nextStep).toBe('BRANCH');
    expect(p.finished).toBe(true);
    expect(p.complete).toBe(false);
  });

  it('bir adıma dokunulunca ya da kart kapatılınca kendiliğinden açılmaz', () => {
    expect(progress({ ...base, skipped: ['BUSINESS'] }).autoOpen).toBe(false);
    expect(progress({ ...base, dismissed: true }).autoOpen).toBe(false);
  });

  it('her şey yapılıp e-posta doğrulanınca kurulum tamamdır', () => {
    const p = progress({ ...base, emailVerified: true, completed: ['BUSINESS', 'BRANCH', 'TEAM', 'SALES'] });
    expect(p.complete).toBe(true);
    expect(p.nextStep).toBeNull();
    expect(p.doneCount).toBe(5);
  });

  it('e-posta adımı sihirbazın sıradaki adımı olmaz', () => {
    const p = progress({ ...base, completed: ['BUSINESS', 'BRANCH', 'TEAM', 'SALES'] });
    expect(p.nextStep).toBeNull();
    expect(p.finished).toBe(true);
    expect(p.complete).toBe(false);
  });

  it('tamamlanan adım atlananlardan çıkar; tamamlanmış adım atlanmaz', () => {
    expect(markDone({ completed: [], skipped: ['TEAM'] }, 'TEAM')).toEqual({ completed: ['TEAM'], skipped: [] });
    expect(markSkipped({ completed: ['TEAM'], skipped: [] }, 'TEAM')).toEqual({ completed: ['TEAM'], skipped: [] });
    expect(markSkipped({ completed: [], skipped: ['TEAM'] }, 'TEAM')).toEqual({ completed: [], skipped: ['TEAM'] });
  });

  it('adım adı denetlenir', () => {
    expect(isSavedStep('SALES')).toBe(true);
    expect(isSavedStep('EMAIL')).toBe(false);
    expect(isSavedStep('x')).toBe(false);
  });
});
