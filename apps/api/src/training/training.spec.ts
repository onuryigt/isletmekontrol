import { inflateSync } from 'node:zlib';
import PDFDocument from 'pdfkit';

import { splitWeeks, hoursText, shiftListPdf, shiftListPdfName } from '../workforce/shift-list-pdf';
import { certificatePdf } from './training-files';
import { certificateNumber, cleanText, dueDayFor, gradeQuiz, isOverdue, percentDone, personState, safeUrl, verificationCode } from './training';

function rawText(buf: Buffer): string {
  const s = buf.toString('latin1');
  let out = s;
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    try {
      out += inflateSync(buf.subarray(start, end)).toString('latin1');
    } catch {
      /* yazı tipi akışı */
    }
  }
  return out;
}

const now = new Date('2027-03-10T10:00:00Z');
const prog = (o: Partial<{ completedLessonIds: string[]; attempts: number; passedAt: Date | null; completedAt: Date | null }> = {}) => ({ completedLessonIds: [], attempts: 0, passedAt: null, completedAt: null, ...o });

describe('eğitim: kişi durumu', () => {
  const base = { lessonIds: ['l1', 'l2'], questionCount: 2, maxAttempts: 2, certificate: null, now };

  it('başlamadı → sürüyor → sınav → kaldı', () => {
    expect(personState({ ...base, progress: null })).toBe('NOT_STARTED');
    expect(personState({ ...base, progress: prog({ completedLessonIds: ['l1'] }) })).toBe('IN_PROGRESS');
    expect(personState({ ...base, progress: prog({ completedLessonIds: ['l1', 'l2'] }) })).toBe('QUIZ');
    expect(personState({ ...base, progress: prog({ completedLessonIds: ['l1', 'l2'], attempts: 2 }) })).toBe('FAILED');
    expect(personState({ ...base, maxAttempts: 0, progress: prog({ completedLessonIds: ['l1', 'l2'], attempts: 9 }) })).toBe('QUIZ');
  });

  it('tamamladı; sertifika süresi dolunca EXPIRED', () => {
    const done = prog({ completedLessonIds: ['l1', 'l2'], passedAt: now, completedAt: now });
    expect(personState({ ...base, progress: done, certificate: { issuedAt: now, expiresAt: new Date('2027-04-01'), revokedAt: null } })).toBe('COMPLETED');
    expect(personState({ ...base, progress: done, certificate: { issuedAt: now, expiresAt: new Date('2027-03-01'), revokedAt: null } })).toBe('EXPIRED');
  });

  it('silinen ders ilerlemeyi bozmaz; yüzde sınavı adım sayar', () => {
    expect(percentDone({ lessonIds: ['l1', 'l2'], questionCount: 3, progress: prog({ completedLessonIds: ['l1', 'eski'] }) })).toBe(33);
    expect(percentDone({ lessonIds: ['l1'], questionCount: 0, progress: prog({ completedAt: now }) })).toBe(100);
  });

  it('son gün: sonradan katılana katıldığı günden sayılır; tamamlayan gecikmiş sayılmaz', () => {
    expect(dueDayFor({ dueDays: 10, publishedDay: '2027-03-01', joinedDay: '2026-01-01' })).toBe('2027-03-11');
    expect(dueDayFor({ dueDays: 10, publishedDay: '2027-03-01', joinedDay: '2027-03-05' })).toBe('2027-03-15');
    expect(dueDayFor({ dueDays: null, publishedDay: '2027-03-01', joinedDay: '2027-03-05' })).toBeNull();
    expect(isOverdue('IN_PROGRESS', '2027-03-09', '2027-03-10')).toBe(true);
    expect(isOverdue('COMPLETED', '2027-03-09', '2027-03-10')).toBe(false);
  });
});

describe('eğitim: sınav ve sertifika', () => {
  const qs = [
    { id: 'q1', options: ['a', 'b'], correctIndex: 1 },
    { id: 'q2', options: ['a', 'b', 'c'], correctIndex: 0 },
    { id: 'q3', options: ['a', 'b'], correctIndex: 0 },
  ];

  it('puan aşağı yuvarlanır; geçersiz cevap yanlış sayılır', () => {
    const g = gradeQuiz(qs, [1, 0, 7]);
    expect([g.correct, g.total, g.score]).toEqual([2, 3, 66]);
    expect(g.results[2].chosen).toBeNull();
    expect(gradeQuiz(qs, []).score).toBe(0);
  });

  it('sertifika numarası ve doğrulama kodu biçimi; kod içeriğe bağlı', () => {
    const n = certificateNumber(2027, Buffer.from([0, 1, 2, 3, 4, 5, 6, 255]));
    expect(n).toMatch(/^EGT-2027-[A-Z2-9]{8}$/);
    expect(n.slice(9)).not.toMatch(/[IO01]/);
    const c = { number: n, personName: 'Ayşe Yılmaz', courseTitle: 'Hijyen', issuedAt: now };
    expect(verificationCode(c)).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(verificationCode({ ...c, personName: 'Ayşe Yilmaz' })).not.toBe(verificationCode(c));
  });

  it('bağlantı yalnız http(s); metin temizlenir', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl(' https://ornek.com/a ')).toBe('https://ornek.com/a');
    expect(cleanText('a\u202Eb\r\n\n\n\n\nc', 100)).toBe('ab\n\n\nc');
  });

  it.each([
    ['en', 'TRAINING CERTIFICATE', 'REVOKED'],
    ['de', 'SCHULUNGSZERTIFIKAT', 'WIDERRUFEN'],
    ['fr', 'CERTIFICAT DE FORMATION', 'RÉVOQUÉ'],
    ['es', 'CERTIFICADO DE FORMACIÓN', 'REVOCADO'],
    ['ru', 'СЕРТИФИКАТ ОБ ОБУЧЕНИИ', 'АННУЛИРОВАН'],
    ['ar', 'شهادة تدريب', 'ملغاة'],
  ] as const)('%s sertifika başlığı ve yalnız iptal edilen belgedeki damga çevrilir', async (lang, title, stamp) => {
    const base = { number: 'EGT-2027-ABCDEFGH', personName: 'Ayşe Yılmaz', courseTitle: 'Gıda hijyeni', businessName: 'Kafe', issuedAt: now, expiresAt: null, score: null, verification: 'AAAA-BBBB-CCCC', timeZone: 'Europe/Istanbul', lang };
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    try {
      for (const revoked of [false, true]) {
        text.mockClear();
        await certificatePdf({ ...base, revoked });
        const lines = text.mock.calls.map(([line]) => line);
        expect(lines).toContain(title);
        expect(lines.filter((line) => line === stamp)).toHaveLength(revoked ? 1 : 0);
        expect(lines).not.toContain('İPTAL EDİLDİ');
      }
    } finally {
      text.mockRestore();
    }
  });

  it('sertifika PDF üretilir; iptal edilende damga var', async () => {
    const base = { number: 'EGT-2027-ABCDEFGH', personName: 'Ayşe Yılmaz', courseTitle: 'Gıda hijyeni', businessName: 'Kafe', issuedAt: now, expiresAt: new Date('2028-03-10'), score: 90, verification: 'AAAA-BBBB-CCCC', revoked: false, timeZone: 'Europe/Istanbul' };
    const ok = await certificatePdf(base);
    expect(ok.subarray(0, 4).toString()).toBe('%PDF');
    const revoked = await certificatePdf({ ...base, revoked: true });
    expect(revoked.length).toBeGreaterThan(ok.length);
  });
});

describe('vardiya listesi PDF', () => {
  it('günleri pazartesi başlayan haftalara böler', () => {
    expect(splitWeeks(['2027-03-06', '2027-03-07', '2027-03-08', '2027-03-09', '2027-03-15']).map((w) => w.length)).toEqual([2, 2, 1]);
    expect(hoursText(450)).toBe('7,5 sa');
    expect(hoursText(0)).toBe('');
  });

  it('PDF üretilir, dosya adı tarih aralığını taşır', async () => {
    const days = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10));
    const r = {
      from: days[0],
      to: days[13],
      timeZone: 'Europe/Istanbul',
      days,
      title: 'Merkez şube',
      rows: [{ membershipId: 'm1', personName: 'Ali Veli', roleName: 'Garson', shiftCount: 2, totalMinutes: 960, cells: { [days[0]]: { text: '09:00–17:00', minutes: 480 }, [days[8]]: { text: '09:00–17:00', minutes: 480 } } }],
      dayTotals: { [days[0]]: { people: 1, minutes: 480 }, [days[8]]: { people: 1, minutes: 480 } },
      totals: { people: 1, shiftCount: 2, totalMinutes: 960 },
    };
    const buf = await shiftListPdf(r, { now, signatures: true });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    expect(rawText(buf)).toMatch(/\/Type\s*\/Page\b/);
    expect(shiftListPdfName(r)).toBe('vardiya-listesi-merkez-sube-2027-03-01_2027-03-14.pdf');
  });
});
