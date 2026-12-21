/**
 * Paket kanal raporu (CSV) başlıkları istek dilinde; Türkçe dosya eskisiyle
 * bayt bayt aynı.
 */
import { t, TRANSLATED_LANGUAGES } from '../../i18n/dictionary';
import { toCsv } from '../../reports/csv';
import { deliveryChannelCsv, deliveryChannelCsvColumns } from './reports';

type Rows = Parameters<typeof deliveryChannelCsv>[0];

const rows = [
  { channel: 'GETIR', count: 3, shareBp: 6000, gross: 12000, commission: 1500, net: 10500, profit: 4000, acceptSeconds: 40, rejected: 0, cancelled: 1, cancelBp: 3333 },
  { channel: 'TAKEAWAY', count: 2, shareBp: 4000, gross: 8000, commission: 0, net: 8000, profit: 3000, acceptSeconds: 10, rejected: 1, cancelled: 0, cancelBp: 0 },
] as unknown as Rows;

describe('paket kanal CSV', () => {
  it('Türkçe: eski sütunlarla bayt bayt aynı, dosya adı değişmez', () => {
    const old = toCsv(deliveryChannelCsvColumns, rows);
    const tr = deliveryChannelCsv(rows, '2026-12-01', '2026-12-07');
    expect(tr.body).toBe(old);
    expect(deliveryChannelCsv(rows, '2026-12-01', '2026-12-07', 'tr')).toEqual(tr);
    expect(tr.filename).toBe('teslimat_kanal_2026-12-01_2026-12-07.csv');
    expect(tr.body).toContain('Kanal');
    expect(tr.body).toContain('Gel-al');
  });

  it.each(TRANSLATED_LANGUAGES)('%s: başlıklar ve kanal adları çevrilir', (lang) => {
    const out = deliveryChannelCsv(rows, '2026-12-01', '2026-12-07', lang);
    expect(out.filename).toBe('teslimat_kanal_2026-12-01_2026-12-07.csv');
    expect(out.body).not.toContain('Tahmini komisyon');
    expect(out.body).not.toContain('Gel-al');
    expect(out.body).toContain(t(lang, 'Tahmini komisyon (kuruş)').replace(/"/g, '""'));
    expect(out.body).toContain('Getir');
    // Sayılar dile göre değişmez.
    expect(out.body.split('\n')[1]).toContain('12000');
  });
});
