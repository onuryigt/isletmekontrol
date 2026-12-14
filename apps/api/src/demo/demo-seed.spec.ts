import { demoInternals } from './demo-seed';

describe('Demo mesai çıkışı', () => {
  const { demoClockOut } = demoInternals;
  const endAt = new Date('2026-12-14T19:00:00+03:00');

  it('vardiya bitse de gelecekteki çıkışı yazmaz', () => {
    const now = Date.parse('2026-12-14T19:01:00+03:00');
    expect(demoClockOut(endAt, 22, now)).toBeNull();
    expect(demoClockOut(endAt, 2, now)).toBeNull();
  });

  it('çıkış anı geldiğinde gecikmeyi, erken çıkışta gerçek saati korur', () => {
    const now = Date.parse('2026-12-14T19:22:00+03:00');
    expect(demoClockOut(endAt, 22, now)).toEqual(new Date('2026-12-14T16:22:00Z'));
    expect(demoClockOut(endAt, -4, now)).toEqual(new Date('2026-12-14T15:56:00Z'));
  });
});
