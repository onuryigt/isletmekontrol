import { describe, expect, it } from 'vitest';
import { MAX_STATEMENT_BYTES, parseStatement } from './statement';

const header = 'Sipariş No;Tutar;Durum';
const list = (rows: string[]) => [header, ...rows].join('\n');

describe('Pazaryeri sipariş listesi', () => {
  it.each([';', '\t'])('UTF-8 başlıklı ve Windows satır sonlu listeyi okur (ayırıcı %j)', separator => {
    const text = '\uFEFF' + [header, 'ABC-1;120,50;Aktif', 'ABC-2;0;İptal', '003;3,4;Aktif', ''].join('\r\n').replaceAll(';', separator);
    expect(parseStatement(text)).toEqual([
      { externalId: 'ABC-1', total: 12050, cancelled: false },
      { externalId: 'ABC-2', total: 0, cancelled: true },
      { externalId: '003', total: 340, cancelled: false },
    ]);
  });

  it('kuruşları yuvarlamaz, azami tutarı ve sıfırı kabul eder', () => {
    const amounts = ['0,00', '0,01', '0,29', '10,10', '37', '21474836,47'];
    expect(parseStatement(list(amounts.map((a, i) => `P${i};${a};Aktif`))).map(row => row.total))
      .toEqual([0, 1, 29, 1010, 3700, 2147483647]);
  });

  it.each(['', '-1', '+2', 'NaN', '1e2', '1,', ',5', '5.10', '1,000', '1.000', '1.000,00', '1 000,00', '1,001',
    '21474836,48', '21474837', '99999999999', '0,50 TL', ' 1', '1 '])('tutar biçimini tahmin etmez (%j)', value => {
    expect(() => parseStatement(list([`P;${value};Aktif`]))).toThrow(/2\. satır/);
  });

  it('500 farklı kimlikten sonra tüm listeyi reddeder', () => {
    const rows = Array.from({ length: 500 }, (_, i) => `${i};1;Aktif`);
    expect(parseStatement(list(rows))).toHaveLength(500);
    expect(() => parseStatement(list([...rows, '500;1;Aktif']))).toThrow(/500/);
  });

  it('kimliği dönüştürmez, aynı kimliğin tekrarını bulur ve hatada içeriği yansıtmaz', () => {
    const id = 'GizliSipariş123';
    expect(parseStatement(list(['Abc;0;Aktif', 'abc;0;Aktif'])).map(r => r.externalId)).toEqual(['Abc', 'abc']);
    const read = () => parseStatement(list([id + ';1;Aktif', id + ';2;İptal']));
    expect(read).toThrow(/3\. satırda sipariş numarası tekrarlanıyor/);
    expect(read).not.toThrow(id);
  });

  it('100 Unicode karakter sınırını uygular', () => {
    const id = '𐐀'.repeat(100);
    expect(parseStatement(list([id + ';0;Aktif']))[0].externalId).toBe(id);
    expect(() => parseStatement(list([id + 'x;0;Aktif']))).toThrow(/100/);
  });

  it.each(['', ' ', ' A', 'A ', 'A\tB', 'A\rB', 'A\0B', 'A\u007FB', 'A\u0085B', 'A\u202EB', 'A\uFFFD', '\uD800', '"A"'])(
    'boş, bozuk veya gizli karakterli kimliği reddeder (%j)', id => {
      expect(() => parseStatement(list([id + ';10;Aktif']))).toThrow(/sipariş numarası/);
    });

  it.each(['', header, header + '\n', 'No;Tutar;Durum\nA;1;Aktif', header + ';Telefon\nA;1;Aktif;private',
    list(['A;1;Aktif;private']), list(['A;1']), list(['A;1;İptal edildi']), list(['A\t1\tAktif']),
    list(['A;1;Aktif', '', 'B;1;Aktif']), list(['A;1;Aktif', '', ''])])(
    'eksik veya fazla sütunu, boş satırı ve bilinmeyen durumu reddeder (%j)', text => {
      expect(() => parseStatement(text)).toThrow();
      expect(() => parseStatement(text)).not.toThrow('private');
    });

  it('hem metin uzunluğunu hem UTF-8 bayt sayısını sınırlar', () => {
    expect(() => parseStatement('a'.repeat(MAX_STATEMENT_BYTES + 1))).toThrow(/256/);
    expect(() => parseStatement('ş'.repeat(MAX_STATEMENT_BYTES / 2 + 1))).toThrow(/256/);
  });
});
