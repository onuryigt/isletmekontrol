import { edgePeople, JobDays, solePerson } from './sole-person';

const job = (n: number, who: (i: number) => string[]): JobDays => new Map(Array.from({ length: n }, (_, i) => [`g${i}`, new Set(who(i))]));

describe('yedeği olmayan iş', () => {
  it('hep aynı kişi yapıyorsa kişiyi ve en çok yardım edeni söyler', () => {
    expect(solePerson(job(20, (i) => (i < 2 ? ['b'] : ['a'])))).toEqual({ membershipId: 'a', days: 20, own: 18, others: [{ membershipId: 'b', days: 2 }] });
    expect(solePerson(job(12, () => ['a']))).toEqual({ membershipId: 'a', days: 12, own: 12, others: [] });
  });
  it('az gün varsa, iş paylaşılıyorsa ya da yanında biri öğreniyorsa söylemez', () => {
    expect(solePerson(job(11, () => ['a']))).toBeNull();
    expect(solePerson(job(20, (i) => (i < 3 ? ['b'] : ['a'])))).toBeNull();
    expect(solePerson(job(20, (i) => (i < 5 ? ['a', 'b'] : ['a'])))).toBeNull();
  });
  it('on beş dakika içinde gelen ya da çıkan birlikte sayılır', () => {
    const m = (membershipId: string, minute: number) => ({ membershipId, at: minute * 60_000 });
    expect([...edgePeople([m('a', 0), m('b', 15), m('c', 16)], 'first')]).toEqual(['a', 'b']);
    expect([...edgePeople([m('a', 0), m('b', 40), m('c', 50)], 'last')]).toEqual(['b', 'c']);
  });
});
