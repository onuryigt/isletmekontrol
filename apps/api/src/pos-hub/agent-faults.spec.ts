import { faultMinutes, summarizeFaults } from './agent-faults';

const at = (min: number) => new Date(Date.UTC(2027, 0, 1, 0, min));

describe('ajan arıza özeti (F12)', () => {
  it('süre kesintinin başından kapanışa; açık arıza şimdiye kadar', () => {
    expect(faultMinutes({ downSince: at(0), closedAt: at(45) }, at(100))).toBe(45);
    expect(faultMinutes({ downSince: at(0), closedAt: null }, at(100))).toBe(100);
  });

  it('şube bazında sayı, açık, toplam, ortalama ve en uzun; en çok arızalı önde', () => {
    const now = at(500);
    const out = summarizeFaults(
      [
        { branchId: 'a', downSince: at(0), closedAt: at(30) },
        { branchId: 'a', downSince: at(100), closedAt: at(190) },
        { branchId: 'a', downSince: at(300), closedAt: null },
        { branchId: 'b', downSince: at(50), closedAt: at(60) },
      ],
      now,
    );
    expect(out.map((b) => b.branchId)).toEqual(['a', 'b']);
    expect(out[0]).toEqual({ branchId: 'a', count: 3, open: 1, totalMinutes: 120, avgMinutes: 60, longestMinutes: 200, lastAt: at(300) });
    expect(out[1]).toMatchObject({ count: 1, open: 0, avgMinutes: 10 });
  });

  it('yalnız açık arızada ortalama yok', () => {
    expect(summarizeFaults([{ branchId: 'a', downSince: at(0), closedAt: null }], at(10))[0]).toMatchObject({ avgMinutes: null, totalMinutes: 0, longestMinutes: 10 });
  });
});
