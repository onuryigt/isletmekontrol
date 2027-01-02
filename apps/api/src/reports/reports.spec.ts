import { csvCell, toCsv } from './csv';
import { dayStartIn, overlapDays, reportPeriod, tzOffsetMinutes } from './period';
import { evaluateShift, type RecordIn, workedMinutesWithin } from './punctuality';

const d = (s: string) => new Date(s);

describe('CSV', () => {
  it('Excel için BOM, noktalı virgül ve CRLF kullanır', () => {
    const out = toCsv([{ header: 'Ad', value: (r: { a: string }) => r.a }, { header: 'Saat', value: () => 7.5 }], [{ a: 'Ayşe' }]);
    expect(out).toBe('﻿Ad;Saat\r\nAyşe;7,50\r\n');
  });

  it('ayırıcı, tırnak ve satır sonu içeren hücreleri tırnaklar', () => {
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('5" ekran')).toBe('"5"" ekran"');
    expect(csvCell('iki\nsatır')).toBe('"iki\nsatır"');
  });

  it('formül gibi başlayan metni etkisizleştirir', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+90 555')).toBe("'+90 555");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    // Sayılar dokunulmadan yazılır.
    expect(csvCell(-1)).toBe('-1');
    expect([csvCell(-0.0375, 4), csvCell(1.5, 4), csvCell(2, 4), csvCell(1.5)]).toEqual(['-0,0375', '1,5', '2', '1,50']);
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('Evet');
  });
});

describe('rapor dönemi', () => {
  it('İstanbul günleri UTC+3 ile başlar', () => {
    expect(tzOffsetMinutes(d('2026-07-01T12:00:00Z'), 'Europe/Istanbul')).toBe(180);
    expect(dayStartIn(d('2026-12-01T00:00:00Z'), 'Europe/Istanbul').toISOString()).toBe('2026-11-30T21:00:00.000Z');
  });

  it('yaz saati olan dilimde gün başlangıcı doğru hesaplanır', () => {
    // Berlin 29 Mart 2026'da yaz saatine geçer: o gün 00:00 hâlâ UTC+1.
    expect(dayStartIn(d('2026-03-29T00:00:00Z'), 'Europe/Berlin').toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(dayStartIn(d('2026-03-30T00:00:00Z'), 'Europe/Berlin').toISOString()).toBe('2026-03-29T22:00:00.000Z');
  });

  it('varsayılan son 30 gün; bitiş günü dahil', () => {
    const p = reportPeriod(undefined, undefined, 'Europe/Istanbul', d('2026-12-11T10:00:00Z'));
    expect(p).toMatchObject({ fromDay: '2026-11-12', toDay: '2026-12-11' });
    expect(p.start.toISOString()).toBe('2026-11-11T21:00:00.000Z');
    expect(p.end.toISOString()).toBe('2026-12-11T21:00:00.000Z');
  });

  it('geçersiz aralıkları reddeder', () => {
    expect(() => reportPeriod('2026-12-10', '2026-12-01')).toThrow('önce');
    expect(() => reportPeriod('2025-01-01', '2026-06-01')).toThrow('366');
    expect(() => reportPeriod('2026-02-30', '2026-03-01')).toThrow('geçersiz');
    expect(() => reportPeriod(undefined, undefined, 'Mars/Olympus')).toThrow('Saat dilimi');
  });

  it('gün kesişimi', () => {
    expect(overlapDays(d('2026-12-01'), d('2026-12-05'), d('2026-12-04'), d('2026-12-10'))).toBe(2);
    expect(overlapDays(d('2026-12-01'), d('2026-12-02'), d('2026-12-04'), d('2026-12-10'))).toBe(0);
  });
});

describe('vardiya ve giriş eşleştirme', () => {
  const shift = { id: 's', membershipId: 'm', startsAt: d('2026-12-10T09:00:00Z'), endsAt: d('2026-12-10T17:00:00Z') };
  const now = d('2026-12-11T00:00:00Z');
  const rec = (inAt: string, outAt: string | null, membershipId = 'm') => ({ membershipId, clockInAt: d(inAt), clockOutAt: outAt ? d(outAt) : null });

  it('saatlik izin: yalnız kendi saatinde beklenmez', () => {
    const w = (from: string, to: string) => ({ from: d(`2026-12-10T${from}:00Z`), to: d(`2026-12-10T${to}:00Z`) });
    const run = (away: { from: Date; to: Date }[], recs: RecordIn[], at = now) => evaluateShift(shift, recs, { graceMinutes: 5, now: at, onLeave: away });
    // Başta: izin bitince gelen zamanında, bir saat daha geciken o kadar geçtir.
    expect(run([w('09:00', '10:00')], [rec('2026-12-10T10:03:00Z', '2026-12-10T17:00:00Z')])).toMatchObject({ outcome: 'ON_TIME', lateMinutes: 0 });
    expect(run([w('09:00', '10:00')], [rec('2026-12-10T11:00:00Z', '2026-12-10T17:00:00Z')])).toMatchObject({ outcome: 'LATE', lateMinutes: 60 });
    // Sonda: izne çıkan erken çıkmış sayılmaz. Ortadaki izin bir şeyi değiştirmez.
    expect(run([w('15:00', '17:00')], [rec('2026-12-10T09:00:00Z', '2026-12-10T15:00:00Z')]).earlyLeave).toBe(false);
    expect(run([w('12:00', '13:00')], [rec('2026-12-10T09:30:00Z', '2026-12-10T17:00:00Z')]).lateMinutes).toBe(30);
    // Hiç gelmeyen: izinden kalan saat varsa gelmedi, izin vardiyayı kaplıyorsa izinli.
    expect(run([w('09:00', '10:00')], []).outcome).toBe('ABSENT');
    expect(run([w('09:00', '12:00'), w('12:00', '16:50')], []).outcome).toBe('ON_LEAVE');
    expect(run([w('09:00', '10:00')], [], d('2026-12-10T09:30:00Z')).outcome).toBe('PENDING');
    // İzin en geç 23.59'a yazılır: vardiyanın sonuna bir dakika kalsa da sona kadar izinlidir.
    expect(run([w('14:00', '16:59')], [rec('2026-12-10T09:00:00Z', '2026-12-10T14:00:00Z')]).earlyLeaveMinutes).toBe(0);
  });

  it('tanınan süre içinde gelen zamanında sayılır', () => {
    const r = evaluateShift(shift, [rec('2026-12-10T09:04:00Z', '2026-12-10T17:00:00Z')], { graceMinutes: 5, now, onLeave: false });
    expect(r).toMatchObject({ outcome: 'ON_TIME', lateMinutes: 0, earlyLeave: false });
  });

  it('geç gelme ve erken çıkma dakikası', () => {
    const r = evaluateShift(shift, [rec('2026-12-10T09:30:00Z', '2026-12-10T16:00:00Z')], { graceMinutes: 5, now, onLeave: false });
    expect(r).toMatchObject({ outcome: 'LATE', lateMinutes: 30, earlyLeave: true, earlyLeaveMinutes: 60 });
  });

  it('kayıt yoksa: bitti ise gelmedi, izinliyse izinli, sürüyorsa bekliyor', () => {
    expect(evaluateShift(shift, [], { graceMinutes: 5, now, onLeave: false }).outcome).toBe('ABSENT');
    expect(evaluateShift(shift, [], { graceMinutes: 5, now, onLeave: true }).outcome).toBe('ON_LEAVE');
    expect(evaluateShift(shift, [], { graceMinutes: 5, now: d('2026-12-10T10:00:00Z'), onLeave: false }).outcome).toBe('PENDING');
    // Bölünmüş gün: sabah giren kişi beş saat sonraki vardiyasına henüz gelmemiştir.
    expect(evaluateShift(shift, [rec('2026-12-10T04:00:00Z', null)], { graceMinutes: 5, now: d('2026-12-10T05:00:00Z'), onLeave: false }).outcome).toBe('PENDING');
  });

  it('başka kişinin ya da pencere dışındaki kaydı sayılmaz; ara verip dönen tek giriş sayılır', () => {
    expect(evaluateShift(shift, [rec('2026-12-10T09:00:00Z', null, 'x')], { graceMinutes: 5, now, onLeave: false }).outcome).toBe('ABSENT');
    expect(evaluateShift(shift, [rec('2026-12-10T05:00:00Z', '2026-12-10T06:00:00Z')], { graceMinutes: 5, now, onLeave: false }).outcome).toBe('ABSENT');
    const r = evaluateShift(
      shift,
      [rec('2026-12-10T13:00:00Z', '2026-12-10T17:00:00Z'), rec('2026-12-10T08:50:00Z', '2026-12-10T12:00:00Z')],
      { graceMinutes: 5, now, onLeave: false },
    );
    expect(r).toMatchObject({ outcome: 'ON_TIME', earlyLeave: false });
  });

  it('açık kayıt erken çıkış sayılmaz; çalışılan süre aralıkla sınırlanır', () => {
    const open = rec('2026-12-10T09:00:00Z', null);
    expect(evaluateShift(shift, [open], { graceMinutes: 5, now, onLeave: false }).earlyLeave).toBe(false);
    expect(evaluateShift(shift, [{ ...open, clockOutAt: open.clockInAt, clockOutMissing: true }], { graceMinutes: 5, now, onLeave: false })).toMatchObject({ earlyLeave: false, lastClockOut: null });
    expect(workedMinutesWithin(open, d('2026-12-10T00:00:00Z'), d('2026-12-10T12:00:00Z'), d('2026-12-10T20:00:00Z'))).toBe(180);
    // 14 saati geçen açık kayıt "çıkışı unutulmuş" sayılır: yönetici düzeltene kadar süre yazılmaz.
    expect(workedMinutesWithin(open, d('2026-12-10T00:00:00Z'), d('2026-12-10T12:00:00Z'), now)).toBe(0);
    expect(workedMinutesWithin(open, d('2026-12-10T00:00:00Z'), d('2026-12-12T00:00:00Z'), d('2026-12-10T10:00:00Z'))).toBe(60);
  });
});
