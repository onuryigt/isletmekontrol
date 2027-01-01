import { missedShifts, planForRecords, type PlanRecord, type PlanShift } from './attendance-plan';

const t = (hm: string, day = '2026-12-12') => new Date(`${day}T${hm}:00Z`);
const shift = (id: string, start: string, end: string, membershipId = 'm1'): PlanShift => ({ id, membershipId, branchId: 'b1', startsAt: t(start), endsAt: t(end) });
const rec = (id: string, inAt: string, outAt: string | null, membershipId = 'm1', missingClockOut = false): PlanRecord => ({
  id,
  membershipId,
  clockInAt: t(inAt),
  clockOutAt: outAt ? t(outAt) : null,
  missingClockOut,
});
const now = t('23:00');

describe('kayıtların vardiyayla eşleşmesi', () => {
  it('geç giriş ve erken çıkış; tolerans içindeki sapma sayılmaz', () => {
    const plans = planForRecords([rec('r1', '09:12', '16:30'), rec('r2', '09:03', '16:58', 'm2')], [shift('s1', '09:00', '17:00'), shift('s2', '09:00', '17:00', 'm2')], { graceMinutes: 5, now });
    expect(plans.get('r1')).toMatchObject({ shiftId: 's1', lateMinutes: 12, earlyLeaveMinutes: 30 });
    expect(plans.get('r2')).toMatchObject({ shiftId: 's2', lateMinutes: 0, earlyLeaveMinutes: 0 });
  });

  it('bölünmüş vardiyada geç giriş ilk, erken çıkış son kayda yazılır', () => {
    const plans = planForRecords([rec('a', '09:20', '12:00'), rec('b', '13:00', '16:00')], [shift('s1', '09:00', '17:00')], { graceMinutes: 5, now });
    expect(plans.get('a')).toMatchObject({ lateMinutes: 20, earlyLeaveMinutes: 0 });
    expect(plans.get('b')).toMatchObject({ lateMinutes: 0, earlyLeaveMinutes: 60 });
  });

  it('art arda iki vardiyada kayıt başlangıcı yakın olana gider; vardiyasız kayıt eşleşmez', () => {
    const plans = planForRecords(
      [rec('a', '08:55', '12:00'), rec('b', '12:58', '17:00'), rec('c', '20:00', '21:00')],
      [shift('s1', '09:00', '12:00'), shift('s2', '13:00', '17:00')],
      { graceMinutes: 5, now },
    );
    expect(plans.get('a')?.shiftId).toBe('s1');
    expect(plans.get('b')?.shiftId).toBe('s2');
    expect(plans.has('c')).toBe(false);
  });

  it('açık ya da çıkışı unutulmuş kayıtta, bitmemiş vardiyada erken çıkış yok', () => {
    expect(planForRecords([rec('a', '09:00', null)], [shift('s1', '09:00', '17:00')], { graceMinutes: 5, now }).get('a')?.earlyLeaveMinutes).toBe(0);
    expect(planForRecords([rec('a', '09:00', '09:00', 'm1', true)], [shift('s1', '09:00', '17:00')], { graceMinutes: 5, now }).get('a')?.earlyLeaveMinutes).toBe(0);
    expect(planForRecords([rec('a', '09:00', '15:00')], [shift('s1', '09:00', '17:00')], { graceMinutes: 5, now: t('16:00') }).get('a')?.earlyLeaveMinutes).toBe(0);
  });
});

describe('gelmeyen vardiyalar', () => {
  const shifts = [shift('done', '09:00', '17:00'), shift('live', '20:00', '23:30', 'm2'), shift('soon', '22:58', '23:59', 'm3'), shift('came', '10:00', '18:00', 'm4'), shift('leave', '09:00', '17:00', 'm5')];
  const records = [{ membershipId: 'm4', clockInAt: t('07:30'), clockOutAt: null }];
  const res = missedShifts(shifts, records, { graceMinutes: 5, now, onLeave: (s) => s.membershipId === 'm5' });

  it('bitmiş: gelmedi, sürüyor: henüz gelmedi; tolerans içi, gelen ve izinli dönmez', () => {
    expect(res.map((r) => [r.shift.id, r.state])).toEqual([
      ['done', 'ABSENT'],
      ['live', 'NOT_ARRIVED'],
    ]);
  });
});
