import { AttentionItem, breakOverMinutes, countSeverity, isMissingClockOut, limitAttention, sortAttention } from './attention';

const item = (id: string, severity: AttentionItem['severity'], at: string): AttentionItem => ({
  id,
  kind: 'OPEN_SHIFT',
  severity,
  branchId: null,
  branchName: null,
  at,
  link: '/panel',
  data: {},
});

describe('dikkat isteyenler', () => {
  it('önce kritik, sonra dikkat, sonra bilgi; aynı önemde yeni olan üstte', () => {
    const list = sortAttention([
      item('a', 'info', '2026-12-12T10:00:00Z'),
      item('b', 'warning', '2026-12-12T09:00:00Z'),
      item('c', 'critical', '2026-12-11T09:00:00Z'),
      item('d', 'warning', '2026-12-12T11:00:00Z'),
    ]);
    expect(list.map((i) => i.id)).toEqual(['c', 'd', 'b', 'a']);
  });

  it('akış kesilir, toplam sayı korunur', () => {
    const many = Array.from({ length: 11 }, (_, i) => item(`x${i}`, 'info', `2026-12-12T${String(10 + i).padStart(2, '0')}:00:00Z`));
    const r = limitAttention(many, 8);
    expect(r.items).toHaveLength(8);
    expect(r.total).toBe(11);
    expect(r.items[0].id).toBe('x10');
  });

  it('birkaç şubeyi anlatan tek satır her şubede sayılır; şube listesi yanıtta dönmez', () => {
    const one = { ...item('a', 'critical', '2026-12-12T10:00:00Z'), branchId: 'm' };
    const both = { ...item('b', 'warning', '2026-12-12T10:00:00Z'), branchIds: ['m', 'k'] };
    const r = limitAttention([one, both, item('genel', 'info', '2026-12-12T10:00:00Z')]);
    expect(r.byBranch).toEqual([{ branchId: 'm', count: 2, critical: 1 }, { branchId: 'k', count: 1, critical: 0 }]);
    expect(r.items.some((i) => 'branchIds' in i)).toBe(false);
  });

  it('nakit açığı kritik, fazlası ve kalem farkı dikkat', () => {
    expect(countSeverity(-340)).toBe('critical');
    expect(countSeverity(120)).toBe('warning');
    expect(countSeverity(null)).toBe('warning');
  });

  it('çıkışı unutulan kayıt: 14 saatten uzun, bir haftadan kısa', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    expect(isMissingClockOut(new Date('2026-12-12T00:00:00Z'), now)).toBe(false);
    expect(isMissingClockOut(new Date('2026-12-11T21:00:00Z'), now)).toBe(true);
    expect(isMissingClockOut(new Date('2026-12-01T12:00:00Z'), now)).toBe(false);
  });

  it('mola aşımı dakika olarak; sınırsız molada yok', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    expect(breakOverMinutes(new Date('2026-12-12T11:20:00Z'), 30, now)).toBe(10);
    expect(breakOverMinutes(new Date('2026-12-12T11:40:00Z'), 30, now)).toBeNull();
    expect(breakOverMinutes(new Date('2026-12-12T09:00:00Z'), 0, now)).toBeNull();
  });
});
