import {
  answerError,
  AnswerValue,
  bucketOf,
  completionGap,
  describeSchedule,
  grainFor,
  nextOccurrence,
  normalizeSchedule,
  passes,
  previousRange,
  QuestionDef,
  scheduleOccursOn,
  scoreAnswer,
  summarize,
  weekStart,
} from './inspection';

const q = (over: Partial<QuestionDef> = {}): QuestionDef => ({
  answerType: 'YES_NO',
  weight: 2,
  critical: false,
  photoRule: 'NONE',
  noteOnFail: false,
  allowNa: true,
  numberMin: null,
  numberMax: null,
  ...over,
});
const a = (over: Partial<AnswerValue> = {}): AnswerValue => ({ answered: true, na: false, yes: null, scale: null, number: null, textValue: null, note: null, ...over });

describe('denetim puanı', () => {
  it('evet/hayır: evet ağırlığın tamamı, hayır sıfır', () => {
    expect(scoreAnswer(q(), a({ yes: true }))).toEqual({ scored: true, earned: 2, possible: 2, passed: true });
    expect(scoreAnswer(q(), a({ yes: false }))).toEqual({ scored: true, earned: 0, possible: 2, passed: false });
  });

  it('1-5 ölçek doğrusal; 3 ve üstü uygun', () => {
    const s = q({ answerType: 'SCALE', weight: 4 });
    expect(scoreAnswer(s, a({ scale: 1 }))).toMatchObject({ earned: 0, passed: false });
    expect(scoreAnswer(s, a({ scale: 3 }))).toMatchObject({ earned: 2, passed: true });
    expect(scoreAnswer(s, a({ scale: 5 }))).toMatchObject({ earned: 4, passed: true });
    expect(scoreAnswer(s, a({ scale: 2 }))).toMatchObject({ earned: 1, passed: false });
  });

  it('sayısal soru aralıkla puanlanır; aralıksız sayı ve metin puana girmez', () => {
    const fridge = q({ answerType: 'NUMBER', numberMin: 0, numberMax: 4, weight: 3 });
    expect(scoreAnswer(fridge, a({ number: 3.5 }))).toMatchObject({ scored: true, earned: 3, passed: true });
    expect(scoreAnswer(fridge, a({ number: 6 }))).toMatchObject({ scored: true, earned: 0, passed: false });
    expect(scoreAnswer(q({ answerType: 'NUMBER' }), a({ number: 6 }))).toMatchObject({ scored: false, passed: null });
    expect(scoreAnswer(q({ answerType: 'TEXT' }), a({ textValue: 'iyi' }))).toMatchObject({ scored: false, passed: null });
  });

  it('uygulanmaz ve yanıtsız soru paydaya girmez', () => {
    expect(scoreAnswer(q(), a({ na: true }))).toMatchObject({ scored: false });
    expect(scoreAnswer(q(), a({ answered: false }))).toMatchObject({ scored: false });
  });

  it('özet: yüzde, bölümler, kritik uygunsuzluk', () => {
    const s = summarize([
      { ...q({ weight: 3 }), ...a({ yes: true }), sectionName: 'Hijyen' },
      { ...q({ weight: 1, critical: true }), ...a({ yes: false }), sectionName: 'Hijyen' },
      { ...q({ weight: 2 }), ...a({ na: true }), sectionName: 'Servis' },
      { ...q({ answerType: 'TEXT' }), ...a({ textValue: 'not' }), sectionName: null },
    ]);
    expect(s).toMatchObject({ earned: 3, possible: 4, pct: 75, answered: 4, total: 4, passedCount: 1, failedCount: 1, naCount: 1, criticalFailed: 1 });
    expect(s.sections.map((x) => [x.name, x.pct])).toEqual([
      ['Hijyen', 75],
      ['Servis', null],
      ['Genel', null],
    ]);
    expect(passes(s, 70)).toBe(false);
    expect(passes({ pct: 75, criticalFailed: 0 }, 70)).toBe(true);
    expect(passes({ pct: 69.9, criticalFailed: 0 }, 70)).toBe(false);
    expect(passes({ pct: null, criticalFailed: 0 }, 70)).toBe(true);
  });

  it('yanıt doğrulama ve tamamlama eksikleri', () => {
    expect(answerError(q({ allowNa: false }), a({ na: true }))).toMatch(/Uygulanmaz/);
    expect(answerError(q(), a({}))).toMatch(/Evet ya da Hayır/);
    expect(answerError(q({ answerType: 'SCALE' }), a({ scale: 6 }))).toMatch(/1 ile 5/);
    expect(answerError(q({ answerType: 'TEXT' }), a({ textValue: '  ' }))).toMatch(/yazın/);
    expect(completionGap(q(), a({ answered: false }), 0)).toBe('UNANSWERED');
    expect(completionGap(q({ photoRule: 'ALWAYS' }), a({ yes: true }), 0)).toBe('PHOTO');
    expect(completionGap(q({ photoRule: 'ON_FAIL' }), a({ yes: true }), 0)).toBeNull();
    expect(completionGap(q({ photoRule: 'ON_FAIL' }), a({ yes: false }), 0)).toBe('PHOTO');
    expect(completionGap(q({ noteOnFail: true }), a({ yes: false }), 0)).toBe('NOTE');
    expect(completionGap(q({ noteOnFail: true }), a({ yes: false, note: 'kirli' }), 0)).toBeNull();
    expect(completionGap(q({ photoRule: 'ALWAYS' }), a({ na: true }), 0)).toBeNull();
  });
});

describe('zamanlama', () => {
  it('haftalık ve aylık; kısa ayda son güne düşer', () => {
    const weekly = normalizeSchedule({ frequency: 'WEEKLY', weekdays: [5, 1, 1] });
    expect(weekly).toEqual({ frequency: 'WEEKLY', weekdays: [1, 5], monthDays: [] });
    expect(scheduleOccursOn(weekly as never, '2026-12-14')).toBe(true); // pazartesi
    expect(scheduleOccursOn(weekly as never, '2026-12-15')).toBe(false);
    const monthly = normalizeSchedule({ frequency: 'MONTHLY', monthDays: [31] }) as never;
    expect(scheduleOccursOn(monthly, '2027-02-28')).toBe(true);
    expect(scheduleOccursOn(monthly, '2027-02-27')).toBe(false);
    expect(normalizeSchedule({ frequency: 'WEEKLY', weekdays: [] })).toMatch(/en az bir/);
    expect(normalizeSchedule({ frequency: 'MONTHLY', monthDays: [32] })).toMatch(/1 ile 31/);
    expect(nextOccurrence(weekly as never, '2026-12-15')).toBe('2026-12-18');
  });

  it('açıklama', () => {
    expect(describeSchedule({ frequency: 'WEEKLY', weekdays: [1, 2, 3, 4, 5], monthDays: [], dueTime: '18:00' })).toBe("Hafta içi her gün · 18:00'e kadar");
    expect(describeSchedule({ frequency: 'MONTHLY', weekdays: [], monthDays: [1, 15] })).toBe('Her ayın 1, 15. günü');
    expect(describeSchedule({ frequency: 'WEEKLY', weekdays: [3], monthDays: [] })).toBe('Her Çarşamba');
  });

  it('dönemler', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(bucketOf('2026-12-13', 'month')).toBe('2026-12-01');
    expect(grainFor('2026-12-01', '2026-12-31')).toBe('week');
    expect(grainFor('2026-01-01', '2026-12-31')).toBe('month');
    expect(previousRange('2026-12-01', '2026-12-31')).toEqual({ from: '2026-10-31', to: '2026-11-30' });
  });
});
