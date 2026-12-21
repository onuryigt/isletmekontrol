import { daysBetween, matchAnswers, pct, summarize } from './daily-survey';

describe('günlük anket (u-personel)', () => {
  const qs = [
    { id: 'a', text: 'Üniforma temiz mi?' },
    { id: 'b', text: 'Bone takılı mı?' },
  ];

  it('her soru tam bir kez yanıtlanmalı', () => {
    expect(matchAnswers(qs, [{ questionId: 'a', yes: true }])).toMatch(/1 soru boş/);
    expect(matchAnswers(qs, [{ questionId: 'a', yes: true }, { questionId: 'a', yes: false }])).toMatch(/iki kez/);
    expect(matchAnswers(qs, [{ questionId: 'a', yes: true }, { questionId: 'x', yes: true }])).toMatch(/olmayan/);
    expect(matchAnswers(qs, [{ questionId: 'b', yes: false }, { questionId: 'a', yes: true }])).toEqual([
      { questionId: 'a', text: 'Üniforma temiz mi?', yes: true },
      { questionId: 'b', text: 'Bone takılı mı?', yes: false },
    ]);
  });

  it('gün listesi ve yüzde', () => {
    expect(daysBetween('2027-02-27', '2027-03-02')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01', '2027-03-02']);
    expect(daysBetween('2027-03-02', '2027-03-01')).toEqual([]);
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(0, 0)).toBeNull();
  });

  it('tarih, soru ve kişi özeti; en çok hayır alan soru önce', () => {
    const row = (day: string, m: string, a: boolean, b: boolean) => ({
      day,
      membershipId: m,
      personName: m === 'm1' ? 'Ayşe' : 'Burak',
      branchId: 'x',
      answers: [
        { questionId: 'a', text: 'Üniforma temiz mi?', yes: a },
        { questionId: 'b', text: 'Bone takılı mı?', yes: b },
      ],
      yesCount: Number(a) + Number(b),
      total: 2,
    });
    const s = summarize(['2027-03-01', '2027-03-02'], [row('2027-03-01', 'm1', true, false), row('2027-03-01', 'm2', true, true), row('2027-03-02', 'm1', false, false)]);
    expect(s.days).toEqual([
      { day: '2027-03-01', responses: 2, yesPct: 75, noCount: 1 },
      { day: '2027-03-02', responses: 1, yesPct: 0, noCount: 2 },
    ]);
    expect(s.questions.map((q) => [q.questionId, q.no, q.yesPct])).toEqual([
      ['b', 2, 33.3],
      ['a', 1, 66.7],
    ]);
    expect(s.people).toEqual([
      { membershipId: 'm1', personName: 'Ayşe', responses: 2, yesPct: 25 },
      { membershipId: 'm2', personName: 'Burak', responses: 1, yesPct: 100 },
    ]);
    expect(s.totals).toEqual({ responses: 3, yesPct: 50 });
  });
});
