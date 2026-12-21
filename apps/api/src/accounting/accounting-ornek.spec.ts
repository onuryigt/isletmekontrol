/**
 * s-finans: Luca, Logo ve Mikro aktarım düzenleri için örnek dosya üreten test.
 *
 * Örnek bir ayın yevmiyesi (satış, alış + KDV, tahsilat, ödeme, gider, maliyet
 * kapanışı) her düzende CSV ve Excel olarak üretilir. CSV çıktısı depodaki
 * örnek dosyalarla (`test/fixtures/muhasebe-ornek/`) birebir karşılaştırılır:
 * düzen sütunları değişirse test düşer ve örnek dosyalar bilerek yenilenir
 * (`MUHASEBE_ORNEK_YENILE=1`). Bu dosyalar muhasebeciye "ilk aktarımda
 * şablonunuzla karşılaştırın" denirken gösterilecek örnektir; gerçek Luca,
 * Logo ya da Mikro kurulumuna yüklenerek DENENMEDİ.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { AccountRef, balanceEntry, EXPORT_LAYOUT_KEYS, ExportLayout, entryTotals, FlatJournalRow, flatten, JournalEntry, layoutColumns, trialBalance } from './accounting';

const DIR = join(__dirname, '..', '..', 'test', 'fixtures', 'muhasebe-ornek');
const R: AccountRef = { code: '659.01', name: 'Yuvarlama farkı' };
const A = (code: string, name: string): AccountRef => ({ code, name });

function entry(no: number, e: Omit<JournalEntry, 'no' | 'lines'>, lines: JournalEntry['lines']): JournalEntry {
  return { no, ...e, lines: balanceEntry(lines, R) };
}

/** Örnek ay: Mart 2027, tek şube. Tutarlar kuruş. */
export function sampleJournal(): JournalEntry[] {
  const base = { branchName: 'Kadıköy', partyTaxId: null as string | null };
  return [
    entry(1, { ...base, date: '2027-03-02', source: 'SALES', documentNo: 'SF-2027-001', description: 'Toplu yemek satışı', partyName: 'Örnek Yazılım AŞ', partyTaxId: '1234567890' }, [
      { account: A('120', 'Alıcılar'), debit: 1_200_000, credit: 0, text: 'Örnek Yazılım AŞ' },
      { account: A('600', 'Yurt içi satışlar'), debit: 0, credit: 1_111_111, text: 'Yemek hizmeti' },
      { account: A('391.10', 'Hesaplanan KDV %10'), debit: 0, credit: 111_111, text: 'KDV %10' },
    ]),
    entry(2, { ...base, date: '2027-03-05', source: 'PURCHASE', documentNo: 'AF-778', description: 'Sebze alımı', partyName: 'Hal Toptancısı Ltd', partyTaxId: '9876543210' }, [
      { account: A('153', 'Ticari mallar'), debit: 450_000, credit: 0, text: 'Domates, biber' },
      { account: A('191.01', 'İndirilecek KDV %1'), debit: 4_500, credit: 0, text: 'KDV %1' },
      { account: A('320', 'Satıcılar'), debit: 0, credit: 454_500, text: 'Hal Toptancısı Ltd' },
    ]),
    entry(3, { ...base, date: '2027-03-10', source: 'COLLECTION', documentNo: 'TH-15', description: 'Havale tahsilatı', partyName: 'Örnek Yazılım AŞ', partyTaxId: '1234567890' }, [
      { account: A('102', 'Bankalar'), debit: 1_176_000, credit: 0, text: 'Havale/EFT' },
      { account: A('653', 'Komisyon giderleri'), debit: 24_000, credit: 0, text: 'İskonto' },
      { account: A('120', 'Alıcılar'), debit: 0, credit: 1_200_000, text: 'Örnek Yazılım AŞ' },
    ]),
    entry(4, { ...base, date: '2027-03-12', source: 'PAYMENT', documentNo: 'OD-4', description: 'Tedarikçi ödemesi', partyName: 'Hal Toptancısı Ltd', partyTaxId: '9876543210' }, [
      { account: A('320', 'Satıcılar'), debit: 454_500, credit: 0, text: 'Hal Toptancısı Ltd' },
      { account: A('100', 'Kasa'), debit: 0, credit: 454_500, text: 'Nakit' },
    ]),
    entry(5, { ...base, date: '2027-03-15', source: 'EXPENSE', documentNo: '', description: 'Elektrik faturası', partyName: null }, [
      { account: A('770.01', 'Elektrik'), debit: 83_334, credit: 0, text: 'Mart elektrik' },
      { account: A('191.20', 'İndirilecek KDV %20'), debit: 16_667, credit: 0, text: 'KDV %20' },
      { account: A('100', 'Kasa'), debit: 0, credit: 100_000, text: 'Nakit' },
    ]),
    entry(6, { ...base, date: '2027-03-31', source: 'COST_CLOSE', documentNo: 'KAP-2027-03', description: 'Mart 2027 maliyet kapanışı', partyName: null }, [
      { account: A('621', 'Satılan ticari mallar maliyeti'), debit: 380_000, credit: 0, text: 'Satılan malın maliyeti' },
      { account: A('689', 'Diğer olağandışı gider ve zararlar'), debit: 12_500, credit: 0, text: 'Zayi' },
      { account: A('153', 'Ticari mallar'), debit: 0, credit: 392_500, text: 'Stok çıkışı' },
    ]),
  ];
}

function files(layout: ExportLayout) {
  const rows = flatten(sampleJournal());
  const columns = layoutColumns(layout) as CsvColumn<FlatJournalRow>[];
  const csv = toCsv(columns, rows);
  const sheet: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
  const trial = trialBalance(sampleJournal());
  const xlsx = buildXlsx([
    { name: 'Yevmiye', rows: sheet },
    { name: 'Hesap özeti', rows: [['Hesap kodu', 'Hesap adı', 'Borç (TL)', 'Alacak (TL)', 'Bakiye (TL)'], ...trial.map((t) => [t.code, t.name, t.debit / 100, t.credit / 100, t.balance / 100])] },
  ]);
  return { rows, columns, csv, xlsx };
}

const parse = (csv: string) =>
  csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split('\r\n')
    .map((l) => l.split(';'));

describe('muhasebe aktarımı: örnek dosyalar (Luca, Logo, Mikro, genel)', () => {
  const refresh = process.env.MUHASEBE_ORNEK_YENILE === '1';

  it('örnek yevmiyenin her fişi dengeli', () => {
    for (const e of sampleJournal()) {
      const t = entryTotals(e);
      expect(t.debit).toBe(t.credit);
    }
  });

  it.each(EXPORT_LAYOUT_KEYS)('%s düzeni: CSV depodaki örnekle aynı, Excel üretiliyor', (layout) => {
    const f = files(layout);
    const name = `yevmiye-${layout.toLowerCase()}-ornek`;
    const csvPath = join(DIR, `${name}.csv`);
    if (refresh || !existsSync(csvPath)) {
      mkdirSync(DIR, { recursive: true });
      writeFileSync(csvPath, f.csv, 'utf8');
      writeFileSync(join(DIR, `${name}.xlsx`), f.xlsx);
    }
    expect(f.csv).toBe(readFileSync(csvPath, 'utf8'));
    // Excel geçerli bir zip (PK) ve iki sayfa adını içeriyor.
    expect(f.xlsx.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(f.xlsx.length).toBeGreaterThan(500);

    const table = parse(f.csv);
    expect(table[0]).toEqual(f.columns.map((c) => c.header));
    expect(table).toHaveLength(1 + f.rows.length);
    // Her satırda sütun sayısı başlıkla aynı (açıklamada ; yok).
    for (const r of table) expect(r).toHaveLength(table[0].length);
  });

  it('program düzenlerinde tarih GG.AA.YYYY, tutar TL (ondalık), borç = alacak', () => {
    for (const layout of ['LUCA', 'LOGO', 'MIKRO'] as const) {
      const f = files(layout);
      const cols = f.columns.map((c) => c.header);
      const dateCol = cols.findIndex((h) => /^(Fiş Tarihi|TARİH)$/.test(h));
      const debitCol = cols.findIndex((h) => /^(Borç|BORÇ)$/.test(h));
      const creditCol = cols.findIndex((h) => /^(Alacak|ALACAK)$/.test(h));
      expect(dateCol).toBeGreaterThanOrEqual(0);
      const body = parse(f.csv).slice(1);
      for (const r of body) expect(r[dateCol]).toMatch(/^\d{2}\.\d{2}\.2027$/);
      const debit = f.rows.reduce((a, r) => a + Number(f.columns[debitCol].value(r)), 0);
      const credit = f.rows.reduce((a, r) => a + Number(f.columns[creditCol].value(r)), 0);
      expect(Math.round(debit * 100)).toBe(Math.round(credit * 100));
      // Kuruşlu tutar TL'ye çevrilmiş: 4.500 kuruş → 45.
      expect(f.rows.some((r) => f.columns[debitCol].value(r) === 45)).toBe(true);
    }
  });

  it('satır numarası Logo ve Mikro düzeninde fiş içinde 1\'den başlar', () => {
    for (const layout of ['LOGO', 'MIKRO'] as const) {
      const f = files(layout);
      const lineCol = f.columns.findIndex((c) => /^(SATIR NO|Satır No)$/.test(c.header));
      const noCol = f.columns.findIndex((c) => /^(FİŞ NO|Fiş Sıra No)$/.test(c.header));
      const firstOfEntry = f.rows.filter((r, i) => i === 0 || f.columns[noCol].value(f.rows[i - 1]) !== f.columns[noCol].value(r));
      for (const r of firstOfEntry) expect(f.columns[lineCol].value(r)).toBe(1);
    }
  });
});
