import { IssueAnswer, sortIssues, surveyIssue } from './survey-issues';

const TODAY = '2027-01-20';
const a = (day: number, yes: boolean, who = 'Ali', reason?: string, hour = 9): IssueAnswer => {
  const d = `2027-01-${String(day).padStart(2, '0')}`;
  return { day: d, at: new Date(`${d}T${String(hour).padStart(2, '0')}:00:00Z`), membershipId: who, personName: who, yes, reason };
};
const task = (done: number | null, hour = 12) => ({ createdAt: new Date('2027-01-05T10:00:00Z'), completedAt: done ? new Date(`2027-01-${String(done).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`) : null, done: !!done });

describe('ankette tekrar eden sorun', () => {
  it('ardışık yanıtlanan günleri sayar; yanıt verilmeyen gün zinciri bozmaz', () => {
    const i = surveyIssue([a(20, false, 'Ali', 'Conta yırtık'), a(18, false, 'Veli', 'conta YIRTIK'), a(17, false), a(16, true), a(10, false)], null, TODAY)!;
    expect(i).toMatchObject({ state: 'REPEATING', streak: 3, since: '2027-01-17', noDays: 4, answeredDays: 5, lastDay: '2027-01-20', lastNo: 1, lastYes: 0, after: null });
    // Aynı gerekçe bir kez, en yenisiyle yazılır.
    expect(i.reasons).toEqual([{ day: '2027-01-20', personName: 'Ali', reason: 'Conta yırtık' }]);
  });

  it('tek "Hayır" ya da düzelmiş soru sorun değildir; iki haftada geri dönen sorundur', () => {
    expect(surveyIssue([a(20, false), a(19, true)], null, TODAY)).toBeNull();
    expect(surveyIssue([a(20, true), a(19, false), a(18, false)], null, TODAY)).toBeNull();
    expect(surveyIssue([], null, TODAY)).toBeNull();
    expect(surveyIssue([a(20, false), a(15, true), a(12, false)], null, TODAY)).toMatchObject({ state: 'REPEATING', streak: 1, noDays: 2 });
    expect(surveyIssue([a(20, false), a(15, true), a(3, false)], null, TODAY)).toBeNull();
  });

  it('yalnız bir kişi "Hayır" derken başkası "Evet" diyorsa söyler', () => {
    expect(surveyIssue([a(20, false), a(20, true, 'Veli'), a(19, false)], null, TODAY)).toMatchObject({ onlyPerson: 'Ali', lastNo: 1, lastYes: 1 });
    expect(surveyIssue([a(20, false), a(19, false)], null, TODAY)!.onlyPerson).toBeNull();
    expect(surveyIssue([a(20, false), a(20, false, 'Veli'), a(19, false)], null, TODAY)!.onlyPerson).toBeNull();
  });

  it('açık görev: sorun sürüyorsa takipte, son yanıtlar "Evet"se kapatılabilir', () => {
    expect(surveyIssue([a(20, false), a(19, false)], task(null), TODAY)!.state).toBe('TASKED');
    expect(surveyIssue([a(20, true), a(19, false)], task(null), TODAY)!.state).toBe('CLEARED');
  });

  it('görev bitince sonraki yanıtlara bakar; aynı günün önceki yanıtı sayılmaz', () => {
    expect(surveyIssue([a(18, false), a(17, false)], task(18), TODAY)).toMatchObject({ state: 'CHECKING', after: { days: 0, noDays: 0 } });
    // Anket haftalarca doldurulmadıysa sorun "görevi yok"a dönmez.
    expect(surveyIssue([a(18, false), a(17, false)], task(18), '2027-02-15')?.state).toBe('CHECKING');
    expect(surveyIssue([a(20, true), a(19, true), a(18, false)], task(18), TODAY)).toMatchObject({ state: 'FIXED', after: { days: 2, noDays: 0 } });
    expect(surveyIssue([a(20, false), a(19, true), a(18, false)], task(18), TODAY)).toMatchObject({ state: 'RETURNED', after: { days: 2, noDays: 1 } });
    // Biten görev iki haftadan sonra listeden düşer.
    expect(surveyIssue([a(20, true)], task(5), TODAY)).toBeNull();
  });

  it('önce geri dönen ve sahipsiz, sonra uzun süren, sonra ağır soru', () => {
    const x = (text: string, weight: number, i: ReturnType<typeof surveyIssue>) => ({ ...i!, text, weight });
    const two = [a(20, false), a(19, false)];
    const out = sortIssues([x('görevli', 9, surveyIssue(two, task(null), TODAY)), x('hafif', 1, surveyIssue(two, null, TODAY)), x('ağır', 5, surveyIssue(two, null, TODAY)), x('uzun', 1, surveyIssue([...two, a(18, false)], null, TODAY)), x('dönen', 1, surveyIssue(two, task(19, 8), TODAY))]);
    expect(out.map((i) => i.text)).toEqual(['dönen', 'uzun', 'ağır', 'hafif', 'görevli']);
  });

  it('görev günü önce Hayır sonra Evet dendiyse iki hafta sonra sorun yeniden açılmaz', () => {
    const answers = [a(18, false, 'Ali', undefined, 9), a(18, true, 'Veli', undefined, 15), a(17, false), a(16, false)];
    expect(surveyIssue(answers, task(18), TODAY)?.state).toBe('FIXED');
    expect(surveyIssue(answers, task(18), '2027-02-05')).toBeNull();
  });
});
