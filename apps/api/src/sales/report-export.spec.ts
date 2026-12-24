import { pdfText } from '../../test/pdf-metin';
import { sheetNames } from '../timesheet/xlsx';
import { columnKeys, pickColumns } from './report-columns';
import { type ExportInput, PDF_MAX_ROWS, renderReport } from './report-export';
import { NO_UNITS } from './report-units';
import type { Col } from './sales-depth.service';

const COLS: Col[] = [{ key: 'label', label: 'Kategori', kind: 'text' }, { key: 'net', label: 'Net ciro', kind: 'money' }, { key: 'qty', label: 'Adet', kind: 'number' }];
const input = (over: Partial<ExportInput> = {}): ExportInput => ({
  title: 'Satış sayıları', labelKey: 'label', absent: [], units: NO_UNITS, currency: 'TRY', lang: 'tr', now: new Date('2026-12-24T09:00:00Z'), timeZone: 'Europe/Istanbul',
  res: { columns: COLS, rows: [{ label: 'İçecek', net: 123456, qty: 2 }, { label: 'Yiyecek', net: 100, qty: 1.5 }], totals: { net: 123556, qty: 3.5 } },
  ...over,
});
const lines = async (i: ExportInput) => String((await renderReport(i, 'csv')).body).replace(/^\uFEFF/, '').trim().split('\r\n');

describe('sütun seçme', () => {
  it('istenen sırayla ve yinelenmeden; virgüllü anahtar kodlanır', () => {
    expect(columnKeys('net,label,net,platform_A%2CB')).toEqual(['net', 'label', 'platform_A,B']);
    expect(pickColumns('sell-counts', COLS, ['net', 'label']).columns.map((c) => c.key)).toEqual(['net', 'label']);
    expect(pickColumns('sell-counts', COLS, []).columns).toBe(COLS);
    expect(() => columnKeys('%E0%A4%A')).toThrow('okunamadı');
  });

  it('bilinmeyen sütun reddedilir; dönemde çıkmayan KDV oranı atlanıp bildirilir', () => {
    expect(() => pickColumns('ledger', COLS, ['net', 'yok'])).toThrow('Bilinmeyen sütun: yok');
    expect(() => pickColumns('sell-counts', COLS, ['net', 'tax_2000'])).toThrow('tax_2000');
    expect(pickColumns('ledger', COLS, ['net', 'tax_2000'])).toEqual({ columns: [COLS[1]], absent: ['tax_2000'] });
    expect(() => pickColumns('ledger', COLS, ['tax_2000'])).toThrow('hiçbiri');
    // Kesinti oranı sonradan kaldırılınca kayıtlı abonelik durmaz.
    expect(pickColumns('register', COLS, ['net', 'fee', 'netCollected']).absent).toEqual(['fee', 'netCollected']);
  });
});

describe('dosya', () => {
  it('uzun PDF çizilirken bekleyen istekler araya girer; çok uzun açıklama çizimi uzatmaz', async () => {
    const note = 'çok uzun açıklama '.repeat(60);
    const i = input();
    i.res = { ...i.res, rows: Array.from({ length: 400 }, (_, n) => ({ label: `${n} ${note}`, net: n, qty: 1 })) };
    let turns = 0;
    let drawing = true;
    const tick = () => { turns += 1; if (drawing) setImmediate(tick); };
    setImmediate(tick);
    const pdf = await renderReport(i, 'pdf');
    drawing = false;
    expect(turns).toBeGreaterThanOrEqual(20);
    expect(pdfText(pdf.body as Buffer).filter((x) => x.startsWith('399 çok uzun') && x.endsWith('…'))).toHaveLength(1);
  });

  it('toplamın adı tutarın üstüne yazılmaz', async () => {
    expect(await lines(input())).toEqual(['Kategori;Net ciro (TL);Adet', 'İçecek;1234,56;2', 'Yiyecek;1;1,50', 'Toplam;1235,56;3,50']);
    const only = input();
    only.res = { ...only.res, columns: [COLS[1]] };
    expect(await lines(only)).toEqual(['Net ciro (TL)', '1234,56', '1', '1235,56']);
    only.res = { ...only.res, columns: [COLS[2], COLS[0]] };
    expect((await lines(only)).at(-1)).toBe('3,50;Toplam');
  });

  it('çıkarılan şube toplamın adında ve altında yazar; ilk sütun tutar olsa da', async () => {
    const i = input({ units: { regions: ['Ege'], formats: [], excluded: ['Moda', 'Kadıköy'] } });
    i.res = { ...i.res, columns: [COLS[1], COLS[0]] };
    const out = await lines(i);
    expect(out).toContain('1235,56;Toplam (çıkarılan şubeler hariç)');
    expect(out).toContain('Bölge: Ege;');
    expect(out.at(-1)).toBe('Rapordan çıkarılan şubeler toplama girmez: Moda, Kadıköy;');
  });

  it('PDF her dilde açılır; uzun rapor kesilmez, reddedilir', async () => {
    for (const lang of ['tr', 'ar', 'ru'] as const) expect((((await renderReport(input({ lang }), 'pdf')).body) as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const long = input();
    long.res = { ...long.res, rows: Array.from({ length: PDF_MAX_ROWS + 1 }, () => long.res.rows[0]) };
    await expect(renderReport(long, 'pdf')).rejects.toThrow('PDF için çok uzun');
  });

  it('PDF tutarı kesmez: rakamların genişliği farklı olsa da her sütun sığar', async () => {
    const columns: Col[] = [COLS[0], ...Array.from({ length: 19 }, (_, n): Col => ({ key: `k${n}`, label: 'Fiş', kind: n % 2 ? 'number' : 'money' }))];
    const rows = Array.from({ length: 30 }, (_, i) => Object.fromEntries(columns.map((c, j) => [c.key, j ? 12345678 * (i + j) : `Kadıköy ${i}`])));
    const body = (await renderReport(input({ res: { columns, rows, totals: null } }), 'pdf')).body as Buffer;
    const text = pdfText(body);
    expect(text).toContain('Kadıköy 29');
    expect(text).toContain('580.246.866');
    expect(text.filter((l) => l.includes('…'))).toEqual([]);
  });

  it('aynı adlı şubelerin sayfaları ayrı adla yazılır', () => {
    const long = 'Çok uzun bir şube adı olan merkez şubesi';
    const names = sheetNames(['Merkez', 'merkez', 'Merkez (2)', long, long]);
    expect(names.slice(0, 3)).toEqual(['Merkez', 'merkez (2)', 'Merkez (2) (2)']);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(5);
    expect(names.every((n) => n.length <= 31)).toBe(true);
  });
});
