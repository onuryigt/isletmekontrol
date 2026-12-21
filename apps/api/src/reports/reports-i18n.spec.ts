import { TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { ReportsService } from './reports.service';

/** Rapor dışa aktarımı başlıkları istek dilinde; Türkçe dosya eskisiyle aynı. */
const rows = {
  from: '2026-12-01',
  to: '2026-12-07',
  rows: [{ personName: 'Ayşe', daysWorked: 5, records: 6, grossMinutes: 2700, unpaidBreakMinutes: 150, workedMinutes: 2550, plannedMinutes: 2400, differenceMinutes: 150, openRecords: 0, editedRecords: 1 }],
} as unknown as Parameters<ReportsService['attendanceCsv']>[0];

const csv = (lang?: Parameters<ReportsService['attendanceCsv']>[1]) => ReportsService.prototype.attendanceCsv.call({}, rows, lang);
const headerOf = (s: string) => s.replace(/^\uFEFF/, '').split('\r\n')[0];

const TR_HEADER = 'Kişi;Çalışılan gün;Kayıt sayısı;Giriş-çıkış süresi (saat);Ücretsiz mola (saat);Net çalışılan saat;Planlanan saat (vardiya);Fark (saat);Açık kayıt;Yönetici düzeltmesi';

describe('rapor dışa aktarımı: dil', () => {
  it('Türkçe dosya (dil verilmeden ve "tr") eskisiyle aynı', () => {
    const a = csv();
    const b = csv('tr');
    expect(a).toEqual(b);
    expect(a.filename).toBe('mesai_2026-12-01_2026-12-07.csv');
    expect(headerOf(a.csv)).toBe(TR_HEADER);
    expect(a.csv.startsWith('\uFEFF')).toBe(true);
  });

  it.each(TRANSLATED_LANGUAGES)('%s: sütun başlıkları çevrilir, dosya adı ve veri aynı kalır', (lang) => {
    const out = csv(lang);
    expect(out.filename).toBe('mesai_2026-12-01_2026-12-07.csv');
    const header = headerOf(out.csv);
    expect(header).not.toBe(TR_HEADER);
    expect(header.split(';')).toHaveLength(10);
    for (const h of header.split(';')) expect(h.trim()).not.toBe('');
    expect(out.csv.split('\r\n')[1]).toBe(csv().csv.split('\r\n')[1]);
  });
});
