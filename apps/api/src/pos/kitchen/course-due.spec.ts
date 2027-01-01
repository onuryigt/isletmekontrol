import { courseDue, usualGap } from './course-due';

const at = (m: number) => new Date(Date.UTC(2027, 0, 1, 12, m));
const item = (course: number | null, status: string, over: object = {}) => ({ ticketId: 't', course, status, sentAt: null, readyAt: null, servedAt: null, ...over });
const held = (number: number, status = 'HELD') => ({ ticketId: 't', number, status });

describe('courseDue', () => {
  it('önceki marş bittikten sonra süre başlar; servis anı hazır anından önce gelir', () => {
    const rows = [item(1, 'READY', { readyAt: at(5) }), item(1, 'SERVED', { readyAt: at(3), servedAt: at(8) }), item(2, 'HELD')];
    expect(courseDue([held(1, 'FIRED'), held(2)], rows, 15)).toEqual(new Map([['t', at(23)]]));
  });

  it('önceki marşın bir kalemi bile hazırlanıyorsa söylenmez; iptal edilen ve marşsız kalem beklenmez', () => {
    const done = item(1, 'READY', { readyAt: at(5) });
    expect(courseDue([held(2)], [done, item(1, 'PREPARING'), item(2, 'HELD')], 15).size).toBe(0);
    expect(courseDue([held(2)], [done, item(1, 'VOIDED'), item(null, 'SENT'), item(2, 'HELD')], 15).size).toBe(1);
  });

  it('bekleyen kalem yoksa, marş atlandıysa ya da önceki marş hiç işaretlenmediyse söylenmez', () => {
    const done = item(1, 'READY', { readyAt: at(5) });
    expect(courseDue([held(2)], [done, item(2, 'VOIDED')], 15).size).toBe(0);
    expect(courseDue([held(2, 'SKIPPED')], [done, item(2, 'HELD')], 15).size).toBe(0);
    expect(courseDue([held(2)], [item(1, 'SENT'), item(2, 'HELD')], 15).size).toBe(0);
    expect(courseDue([held(2)], [item(2, 'HELD')], 15).size).toBe(0);
  });
});

describe('usualGap', () => {
  const visit = (i: number, gap: number) => [
    { ...item(1, 'SERVED', { sentAt: at(0), readyAt: at(5), servedAt: at(10) }), ticketId: `t${i}` },
    { ...item(2, 'SERVED', { sentAt: at(10 + gap), readyAt: at(30 + gap) }), ticketId: `t${i}` },
  ];
  const many = (n: number, gap: (i: number) => number) => Array.from({ length: n }, (_, i) => visit(i, gap(i))).flat();

  it('geçişlerin dörtte üçünün tamamlandığı süredir; 10 ile 45 dakika arasında kalır', () => {
    expect(usualGap(many(20, (i) => i + 5))).toBe(19);
    expect(usualGap(many(20, () => 2))).toBe(10);
    expect(usualGap(many(20, () => 90))).toBe(45);
  });

  it('20 geçişten az kayıtta 20 dakikadır', () => {
    expect(usualGap(many(19, () => 12))).toBe(20);
    expect(usualGap([])).toBe(20);
  });
});
