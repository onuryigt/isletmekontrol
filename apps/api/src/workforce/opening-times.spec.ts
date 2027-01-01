import { addDays } from '../common/clock';
import { dayGap, type EdgeDay, edgeIssues } from './opening-times';

const MON = '2026-11-02';
const day = (n: number, o: Partial<EdgeDay> = {}): EdgeDay => ({ day: addDays(MON, n), weekday: n % 7, open: 540, close: 1380, stays: [{ in: 530, out: 1385 }], marks: [], shifts: [], ...o });
const month = (f: (n: number) => Partial<EdgeDay>) => Array.from({ length: 56 }, (_, n) => day(n, f(n)));
const FROM = addDays(MON, 28);

describe('şube zamanında açılıyor mu', () => {
  it('ilk giriş ve son çıkış yazılı saatle kıyaslanır; on dakika sayılmaz', () => {
    expect(dayGap(day(0))).toEqual({ late: 0, early: 0 });
    expect(dayGap(day(0, { stays: [{ in: 550, out: 1370 }] }))).toEqual({ late: 0, early: 0 });
    expect(dayGap(day(0, { stays: [{ in: 565, out: 1000 }, { in: 900, out: 1350 }] }))).toEqual({ late: 25, early: 30 });
  });

  it('kaydı olmayan biri içerideyse ya da kayıt eksikse o gün bilinmez', () => {
    const late = { stays: [{ in: 600, out: 1300 }] };
    expect(dayGap(day(0, { ...late, marks: [545, 1375] }))).toEqual({ late: 0, early: 0 }); // kasa zamanında açılmış
    expect(dayGap(day(0, { ...late, marks: [580, 1320] }))).toEqual({ late: null, early: null });
    expect(dayGap(day(0, { stays: [] }))).toEqual({ late: null, early: null });
    expect(dayGap(day(0, { stays: [{ in: 600, out: 1385 }, { in: 700, out: null }] }))).toEqual({ late: 60, early: null });
    expect(dayGap(day(0, { stays: [{ in: 840, out: 1100 }] }))).toEqual({ late: null, early: null }); // açan kişi giriş yapmamış
  });

  it('gece yarısını geçen kapanış, geceyi içeride geçiren kişi ve hiç kapanmayan şube', () => {
    expect(dayGap(day(0, { close: 1560, stays: [{ in: 540, out: 1530 }] }))).toEqual({ late: 0, early: 30 });
    expect(dayGap(day(0, { stays: [{ in: 300, out: 700 }, { in: 690, out: 1700 }] }))).toEqual({ late: 0, early: 0 });
    expect(dayGap(day(0, { open: 0, close: 1440 }))).toEqual({ late: null, early: null });
  });

  it('üç günden az söylenmez; belli güne toplanırsa gün, hep böyleyse saat söylenir', () => {
    const late = { stays: [{ in: 570, out: 1385 }] };
    expect(edgeIssues(month((n) => (n === 30 || n === 40 ? late : {})), FROM)).toEqual([]);
    const sunday = edgeIssues(month((n) => (n % 7 === 6 && n >= 28 ? late : {})), FROM);
    expect(sunday).toMatchObject([{ side: 'OPEN', days: 28, times: 4, minutes: 30, weekdays: [6], always: false }]);
    expect(sunday[0].recent[0]).toEqual({ day: addDays(MON, 55), minutes: 30 });
    expect(sunday[0].gaps[0]).toEqual({ day: addDays(MON, 34), from: 540, to: 570, peers: [6, 13, 20, 27].map((n) => addDays(MON, n)) });
    expect(edgeIssues(month(() => late), FROM)).toMatchObject([{ times: 28, always: true, weekdays: [] }]);
    expect(edgeIssues(month(() => late), FROM)[0].gaps[0].peers).toEqual([]);
  });

  it('şubeyi giriş yapmayan biri açıyorsa geç açıldı denmez; bir iki unutulan giriş engel değildir', () => {
    // Patron 09.00'da açar ama giriş yapmaz; ilk çalışan 09.55'te gelir. Dört günün üçünde ilk saatte fiş var.
    const owner = (quiet: (n: number) => boolean) => month((n) => ({ stays: [{ in: 595, out: 1385 }], marks: quiet(n) ? [620, 1370] : [552, 1370] }));
    expect(edgeIssues(owner((n) => n % 4 === 0), FROM)).toEqual([]);
    expect(edgeIssues(owner((n) => n !== 30 && n !== 40), FROM)).toMatchObject([{ side: 'OPEN', times: 26 }]);
    // Önceki dört haftada unutulan girişler bugünkü sonucu susturmaz.
    expect(edgeIssues(owner((n) => n >= 28 || n % 4 > 0), FROM)).toMatchObject([{ side: 'OPEN', times: 28 }]);
    // Kapanışta da: son çalışan 21.30'da çıkar, kasayı patron 23.00'te kapatır.
    const night = month((n) => ({ stays: [{ in: 540, out: 1290 }], marks: n % 3 ? [1375] : [1280] }));
    expect(edgeIssues(night, FROM)).toEqual([]);
  });

  it('o saate vardiya yazılmamış gün ayrıca sayılır', () => {
    const issues = edgeIssues(month((n) => (n < 28 || n > 32 ? {} : { stays: [{ in: 540, out: 1320 }], shifts: n === 32 ? [] : [{ from: 540, to: n < 30 ? 1320 : 1380 }] })), FROM);
    expect(issues).toMatchObject([{ side: 'CLOSE', times: 5, minutes: 60, planned: 4, uncovered: 2 }]);
  });
});
