import { describe, expect, it } from 'vitest';

import {
  buildStatementRows,
  cleanIban,
  columnLabel,
  excelSerialToDay,
  findHeaderRow,
  guessStatementMapping,
  ibanInText,
  mappingProblem,
  parseDay,
  parseMoney,
  squareTable,
} from './bankStatement';
import { parseCsv, type Table } from './sheet';

describe('parseMoney', () => {
  it('Türkçe ve İngilizce biçimleri kuruşa çevirir', () => {
    expect(parseMoney('1.234,56')).toBe(123456);
    expect(parseMoney('-1.234,56')).toBe(-123456);
    expect(parseMoney('1.234,56 TL')).toBe(123456);
    expect(parseMoney('(1.234,56)')).toBe(-123456);
    expect(parseMoney('1.234,56-')).toBe(-123456);
    expect(parseMoney('₺ 250')).toBe(25000);
    expect(parseMoney('1,234.56', '.')).toBe(123456);
    expect(parseMoney('12.50')).toBe(1250);
    expect(parseMoney('1.234')).toBe(123400);
    expect(parseMoney('1.234.567,8')).toBe(123456780);
    expect(parseMoney(-99.9)).toBe(-9990);
    expect(parseMoney('350,00 B')).toBe(-35000);
  });

  it('okunamayanı null döner', () => {
    expect(parseMoney(null)).toBeNull();
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('12,5,3')).toBe(1253 * 100);
  });
});

describe('parseDay', () => {
  it('yaygın biçimler', () => {
    expect(parseDay('31.12.2026')).toBe('2026-12-31');
    expect(parseDay('05/01/2027')).toBe('2027-01-05');
    expect(parseDay('2026-12-31')).toBe('2026-12-31');
    expect(parseDay('2026-12-31T10:20:00')).toBe('2026-12-31');
    expect(parseDay('31.12.26 14:05')).toBe('2026-12-31');
    expect(parseDay('12/31/2026', 'MDY')).toBe('2026-12-31');
  });

  it('Excel seri günü (sayı ve metin)', () => {
    expect(excelSerialToDay(46022)).toBe('2025-12-31');
    expect(parseDay(46023)).toBe('2026-01-01');
    expect(parseDay(46023.75)).toBe('2026-01-01');
    expect(parseDay('46023')).toBe('2026-01-01');
  });

  it('geçersiz tarih', () => {
    expect(parseDay('31.02.2026')).toBeNull();
    expect(parseDay('dün')).toBeNull();
    expect(parseDay(12)).toBeNull();
  });
});

describe('IBAN', () => {
  it('temizler ve açıklamadan bulur', () => {
    expect(cleanIban('tr33 0006 1005 1978 6457 8413 26')).toBe('TR330006100519786457841326');
    expect(cleanIban('123')).toBeNull();
    expect(ibanInText('FAST GELEN TR33 0006 1005 1978 6457 8413 26 DENİZ GIDA')).toBe('TR330006100519786457841326');
    expect(ibanInText('Kira ödemesi')).toBeNull();
  });
});

describe('başlık satırı ve sütun tahmini', () => {
  it('banka 1: üstte hesap bilgisi, tek tutar sütunu, karşı IBAN', () => {
    const table: Table = squareTable([
      ['Hesap Hareketleri', null, null],
      ['Müşteri', 'Örnek Kafe Ltd.', null],
      ['IBAN', 'TR330006100519786457841326', null],
      [null, null, null],
      ['Tarih', 'Açıklama', 'Tutar', 'Bakiye', 'Karşı IBAN', 'Dekont No'],
      ['01.12.2026', 'HAVALE GELEN DENİZ GIDA', '1.500,00', '11.500,00', 'TR33 0006 1005 1978 6457 8413 26', 'D-1'],
      ['02.12.2026', 'POS KOMISYON', '-45,90', '11.454,10', null, 'D-2'],
      ['Toplam', null, '1.454,10', null, null, null],
    ]);
    const h = findHeaderRow(table);
    expect(table[h][0]).toBe('Tarih');
    const m = guessStatementMapping(table[h], table.slice(h + 1));
    expect(m.amountMode).toBe('SINGLE');
    expect(m.decimal).toBe(',');
    expect(m.columns).toMatchObject({ date: 0, description: 1, amount: 2, balance: 3, counterpartyIban: 4, reference: 5 });
    expect(mappingProblem(m)).toBeNull();
    const r = buildStatementRows(table, h, m);
    expect(r.errors).toEqual([]);
    expect(r.ignored).toBe(1);
    expect(r.rows).toEqual([
      { date: '2026-12-01', description: 'HAVALE GELEN DENİZ GIDA', amount: 150000, balance: 1150000, counterpartyIban: 'TR330006100519786457841326', counterpartyName: null, reference: 'D-1' },
      { date: '2026-12-02', description: 'POS KOMISYON', amount: -4590, balance: 1145410, counterpartyIban: null, counterpartyName: null, reference: 'D-2' },
    ]);
    expect(r.inflow).toBe(150000);
    expect(r.outflow).toBe(4590);
  });

  it('banka 2: ayrı Borç / Alacak sütunları (borç çıkıştır), valör ve karşı taraf', () => {
    const table: Table = [
      ['İşlem Tarihi', 'Valör', 'İşlem Açıklaması', 'Borç', 'Alacak', 'Bakiye', 'Gönderen/Alıcı IBAN', 'Karşı Taraf', 'Referans'],
      ['03/12/2026', '03/12/2026', 'EFT GİDEN', '2.000,00', null, '9.000,00', 'TR330006100519786457841326', 'Un Tedarik A.Ş.', 'R9'],
      ['04/12/2026', '04/12/2026', 'Gelen FAST', null, '750,50', '9.750,50', null, 'Ali Veli', 'R10'],
    ];
    const h = findHeaderRow(table);
    expect(h).toBe(0);
    const m = guessStatementMapping(table[0], table.slice(1));
    expect(m.amountMode).toBe('SPLIT');
    expect(m.columns).toMatchObject({ date: 0, valueDate: 1, description: 2, debit: 3, credit: 4, balance: 5, counterpartyIban: 6, counterpartyName: 7, reference: 8 });
    const r = buildStatementRows(table, h, m);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => x.amount)).toEqual([-200000, 75050]);
    expect(r.rows[0]).toMatchObject({ date: '2026-12-03', counterpartyName: 'Un Tedarik A.Ş.', counterpartyIban: 'TR330006100519786457841326' });
  });

  it('banka 3: Excel seri tarihleri, sayı tutarlar, İngilizce başlık; IBAN açıklamadan', () => {
    const table: Table = [
      ['Account statement', null],
      ['Period', '01.12.2026 - 31.12.2026'],
      ['Transaction Date', 'Description', 'Amount', 'Balance'],
      [46023, 'INCOMING TR33 0006 1005 1978 6457 8413 26 DENIZ', 1200.5, 5000],
      [46024, 'CARD PAYMENT', -300, 4700],
    ];
    const h = findHeaderRow(table);
    expect(h).toBe(2);
    const m = guessStatementMapping(table[h], table.slice(h + 1));
    const r = buildStatementRows(table, h, m);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ date: '2026-01-01', amount: 120050, balance: 500000, counterpartyIban: 'TR330006100519786457841326' });
    expect(r.rows[1]).toMatchObject({ date: '2026-01-02', amount: -30000 });
    expect(r.lines).toEqual([4, 5]);
  });

  it('CSV: noktalı virgüllü dosya, hatalı satırlar listelenir', () => {
    const csv = [
      'Ziraat Bankası Hesap Ekstresi;;',
      'Hesap No;12345;',
      'Tarih;Açıklama;İşlem Tutarı;Bakiye',
      '05.12.2026;Kira;-15.000,00 TL;1.000,00',
      '32.12.2026;Bozuk tarih;100,00;',
      '06.12.2026;Tutar yok;;',
      '07.12.2026;Tutar harf;on lira;',
      '08.12.2026;Sıfır;0,00;',
      ';;;',
      '09.12.2026;Gelen;(250,00);',
    ].join('\n');
    const table = squareTable(parseCsv(csv));
    const h = findHeaderRow(table);
    const m = guessStatementMapping(table[h], table.slice(h + 1));
    const r = buildStatementRows(table, h, m);
    expect(r.rows.map((x) => [x.date, x.amount])).toEqual([
      ['2026-12-05', -1500000],
      ['2026-12-09', -25000],
    ]);
    expect(r.errors.map((e) => e.message)).toEqual(['Tarih okunamadı: “32.12.2026”.', 'Tutar boş.', 'Tutar okunamadı: “on lira”.', 'Tutar sıfır.']);
    expect(r.errors.every((e) => e.line > h + 1)).toBe(true);
  });

  it('eksik eşleme açıklanır; tanınmayan dosyada başlık yok', () => {
    expect(mappingProblem({ columns: {}, amountMode: 'SINGLE', decimal: ',', dateOrder: 'DMY' })).toBe('Tarih sütununu seçin.');
    expect(mappingProblem({ columns: { date: 0, description: 1 }, amountMode: 'SPLIT', decimal: ',', dateOrder: 'DMY' })).toMatch(/Borç/);
    expect(findHeaderRow([['a', 'b'], ['1', '2']])).toBe(-1);
    expect(columnLabel(['Tarih', 'Açıklama'], 1)).toBe('B · Açıklama');
    expect(columnLabel([], 27)).toBe('AB');
  });
});
