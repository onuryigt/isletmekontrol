import { daysBetween, matchAnswers, pct, summarize, weightOf, withWeights } from './daily-survey';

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
      { day: '2027-03-01', responses: 2, yesPct: 75, weightedYesPct: 75, noCount: 1 },
      { day: '2027-03-02', responses: 1, yesPct: 0, weightedYesPct: 0, noCount: 2 },
    ]);
    expect(s.questions.map((q) => [q.questionId, q.no, q.yesPct])).toEqual([
      ['b', 2, 33.3],
      ['a', 1, 66.7],
    ]);
    expect(s.people).toEqual([
      { membershipId: 'm1', personName: 'Ayşe', responses: 2, yesPct: 25, weightedYesPct: 25 },
      { membershipId: 'm2', personName: 'Burak', responses: 1, yesPct: 100, weightedYesPct: 100 },
    ]);
    expect(s.totals).toEqual({ responses: 3, yesPct: 50, weightedYesPct: 50 });
  });

  it('ağırlıklı yüzde: soru ağırlığı yanıttan, yoksa bugünkü sorudan (P19)', () => {
    expect(weightOf(undefined)).toBe(1);
    expect(weightOf(0)).toBe(1);
    expect(weightOf(250)).toBe(100);
    expect(weightOf(3)).toBe(3);
    // Gönderim anında ağırlık yanıta yazılır.
    expect(matchAnswers([{ id: 'a', text: 'A', weight: 4 }], [{ questionId: 'a', yes: true }])).toEqual([{ questionId: 'a', text: 'A', yes: true, weight: 4 }]);
    // Eski yanıt: ağırlık yok, bugünkü soru ağırlığı kullanılır.
    expect(withWeights([{ questionId: 'a', text: 'A', yes: true }, { questionId: 'b', text: 'B', yes: false, weight: 2 }], new Map([['a', 3], ['b', 9]]))).toEqual([
      { questionId: 'a', text: 'A', yes: true, weight: 3 },
      { questionId: 'b', text: 'B', yes: false, weight: 2 },
    ]);
    const s = summarize(
      ['2027-03-01'],
      [
        {
          day: '2027-03-01',
          membershipId: 'm1',
          personName: 'Ayşe',
          branchId: 'x',
          // Kritik soru (ağırlık 3) evet, iki küçük soru (1) hayır: düz %33,3, ağırlıklı %60.
          answers: [
            { questionId: 'a', text: 'Mutfak temiz mi?', yes: true, weight: 3 },
            { questionId: 'b', text: 'Bone takılı mı?', yes: false, weight: 1 },
            { questionId: 'c', text: 'Önlük var mı?', yes: false, weight: 1 },
          ],
          yesCount: 1,
          total: 3,
        },
      ],
    );
    expect(s.days[0]).toMatchObject({ yesPct: 33.3, weightedYesPct: 60 });
    expect(s.totals).toEqual({ responses: 1, yesPct: 33.3, weightedYesPct: 60 });
    expect(s.people[0]).toMatchObject({ yesPct: 33.3, weightedYesPct: 60 });
    expect(s.questions.find((q) => q.questionId === 'a')).toMatchObject({ weight: 3, yesPct: 100 });
  });
});
