import { nextStep, readSteps, relevantSteps, type StepRecord, suggestedServices } from './steps';

const done = (answer = {}): StepRecord => ({ status: 'DONE', answer, at: '2026-12-25T00:00:00.000Z', by: null });

describe('kurulum adımları', () => {
  it('masası olmayan işletmeye masa sorulmaz; hizmet seçilmediyse sorulur', () => {
    expect(relevantSteps({})).toContain('TABLES');
    expect(relevantSteps({ BUSINESS: done({ services: ['counter'] }) })).not.toContain('TABLES');
    expect(relevantSteps({ BUSINESS: done({ services: ['tables'] }) })).toContain('TABLES');
  });
  it('sıradaki adım ileriye bakar, sonda kalan boşluğa döner, hepsi bitince boştur', () => {
    const steps = { BUSINESS: done({ services: ['counter'] }), MENU: done() };
    expect(nextStep(steps)).toBe('HOURS');
    expect(nextStep(steps, 'MENU')).toBe('PAYMENT');
    const all = { ...steps, PAYMENT: done(), TEAM: done(), DEVICES: done(), TRIAL: done() };
    expect(nextStep(all, 'TRIAL')).toBe('HOURS');
    expect(nextStep({ ...all, HOURS: done() })).toBeNull();
  });
  it('bozuk ya da eski kayıt okunurken yanlış adım atılır', () => {
    expect(readSteps(null)).toEqual({});
    expect(readSteps([])).toEqual({});
    expect(readSteps({ ESKI: done(), MENU: done(), TEAM: null })).toEqual({ MENU: done() });
  });
  it('her türe en az bir hizmet önerilir', () => {
    for (const s of ['CAFE', 'RESTAURANT', 'KEBAB', 'PIZZERIA', 'BURGER', 'SEAFOOD', 'BREAKFAST', 'BAKERY', null]) expect(suggestedServices(s).length).toBeGreaterThan(0);
  });
});
