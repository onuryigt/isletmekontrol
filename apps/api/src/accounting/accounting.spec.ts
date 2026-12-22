import { ticketEntry } from './ticket-journal';
import {
  AccountRef,
  balanceEntry,
  bookValueAt,
  depreciationSchedule,
  flatten,
  JournalEntry,
  layoutColumns,
  normalizeAccountCode,
  periodRange,
  reconcile,
  sapCheck,
  shiftPeriod,
  systemAccount,
  trialBalance,
} from './accounting';

const A = (code: string): AccountRef => ({ code, name: code });
const R = A('659.01');

describe('muhasebe kapanışı: saf hesaplar', () => {
  it('dönem aralığı ve kaydırma: artık yıl şubatı, yıl geçişi', () => {
    expect(periodRange('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
    expect(periodRange('2027-12')).toEqual({ start: '2027-12-01', end: '2027-12-31' });
    expect(shiftPeriod('2027-01', -1)).toBe('2026-12');
    expect(shiftPeriod('2026-12', 1)).toBe('2027-01');
    expect(() => periodRange('2027-13')).toThrow();
  });

  it('fiş dengelenir: eksi tutar karşı tarafa geçer, aynı satırlar birleşir, kuruş farkı yuvarlamaya yazılır', () => {
    const lines = balanceEntry(
      [
        { account: A('770'), debit: 1000, credit: 0, text: 'Kira' },
        { account: A('770'), debit: 500, credit: 0, text: 'Kira' },
        { account: A('191'), debit: 301, credit: 0, text: 'KDV' },
        { account: A('320'), debit: 0, credit: 1800, text: 'Cari' },
        { account: A('153'), debit: -50, credit: 0, text: 'İade' },
        { account: A('600'), debit: 0, credit: 0, text: 'Boş' },
      ],
      R,
    );
    expect(lines.find((l) => l.account.code === '770')!.debit).toBe(1500);
    expect(lines.find((l) => l.account.code === '153')).toMatchObject({ debit: 0, credit: 50 });
    expect(lines.some((l) => l.account.code === '600')).toBe(false);
    const d = lines.reduce((s, l) => s + l.debit, 0);
    const c = lines.reduce((s, l) => s + l.credit, 0);
    expect(d).toBe(c);
    expect(lines.find((l) => l.account.code === '659.01')).toMatchObject({ debit: 49, credit: 0 });
  });

  it('mutabakat: kalan fark "diğer" satırına düşer, tablo her zaman tutar', () => {
    const r = reconcile({ opening: 10_000, purchases: 5_000, cogs: 6_000, waste: 500, countDiff: -200, adjustment: 100, closing: 8_600 });
    expect(r.other).toBe(8_600 - (10_000 + 5_000 - 6_000 - 500 - 200 + 100));
    expect(r.opening + r.purchases - r.cogs - r.waste + r.countDiff + r.adjustment + r.other).toBe(r.closing);
  });

  it('normal amortisman: eşit tutar, son yıl kalanı tamamlar, hurda değerinin altına inmez', () => {
    const s = depreciationSchedule({ cost: 100_000, salvageValue: 1_000, usefulLifeYears: 3, method: 'STRAIGHT_LINE', acquisitionYear: 2027 });
    expect(s.map((r) => r.year)).toEqual([2027, 2028, 2029]);
    expect(s[0].depreciation).toBe(33_000);
    expect(s.at(-1)!.accumulated).toBe(99_000);
    expect(s.at(-1)!.closing).toBe(1_000);
    expect(s[0].monthly).toBe(2_750);
  });

  it('azalan bakiyeler: oran 2/ömür (en çok %50), ilk yıl daha yüksek, toplam yine maliyet − hurda', () => {
    const s = depreciationSchedule({ cost: 100_000, salvageValue: 0, usefulLifeYears: 5, method: 'DECLINING_BALANCE', acquisitionYear: 2027 });
    expect(s[0].depreciation).toBe(40_000);
    expect(s[1].depreciation).toBe(24_000);
    expect(s.at(-1)!.accumulated).toBe(100_000);
    const two = depreciationSchedule({ cost: 10_000, salvageValue: 0, usefulLifeYears: 2, method: 'DECLINING_BALANCE', acquisitionYear: 2027 });
    expect(two[0].depreciation).toBe(5_000);
  });

  it('defter değeri yıl içinde aylık işler', () => {
    const s = depreciationSchedule({ cost: 120_000, salvageValue: 0, usefulLifeYears: 5, method: 'STRAIGHT_LINE', acquisitionYear: 2027 });
    expect(bookValueAt(s, 120_000, '2027-06-30')).toEqual({ accumulated: 12_000, net: 108_000 });
    expect(bookValueAt(s, 120_000, '2028-12-31')).toEqual({ accumulated: 48_000, net: 72_000 });
    expect(bookValueAt(s, 120_000, '2040-01-01').net).toBe(0);
  });

  it('hesap kodu doğrulaması ve sistem hesabı eşlemesi', () => {
    expect(normalizeAccountCode(' 770.01 ')).toBe('770.01');
    expect(normalizeAccountCode('')).toBeNull();
    expect(() => normalizeAccountCode('77;0')).toThrow();
    const maps = new Map([['SYSTEM:PAYABLE', { code: '320.01', name: null }]]);
    expect(systemAccount(maps, 'PAYABLE')).toEqual({ code: '320.01', name: 'Satıcılar' });
    expect(systemAccount(maps, 'COGS').code).toBe('621');
  });

  it('aktarım düzenleri: tarih biçimi ve tutar TL olarak', () => {
    const e: JournalEntry = { no: 7, date: '2027-03-05', source: 'PURCHASE', documentNo: 'A-1', description: 'Alış', branchName: 'Merkez', partyName: 'Toptancı', partyTaxId: '1', lines: [{ account: A('770'), debit: 12_345, credit: 0, text: 'Un' }] };
    const row = flatten([e])[0];
    const luca = layoutColumns('LUCA');
    expect(luca.find((c) => c.header === 'Fiş Tarihi')!.value(row)).toBe('05.03.2027');
    expect(luca.find((c) => c.header === 'Borç')!.value(row)).toBe(123.45);
    expect(layoutColumns('GENEL').find((c) => c.header === 'Tarih')!.value(row)).toBe('2027-03-05');
    expect(layoutColumns('LOGO').map((c) => c.header)).toContain('HESAP KODU');
    expect(layoutColumns('MIKRO').map((c) => c.header)).toContain('Fiş Sıra No');
  });

  it('SAP düzeni: kayıt anahtarı 40/50, tutar artı, şirket kodu, alan kırpma ve belge denetimi', () => {
    const long = 'Toptancı Gıda Sanayi ve Ticaret Anonim Şirketi Merkez Şube Alımları';
    const e: JournalEntry = {
      no: 3,
      date: '2027-03-05',
      source: 'PURCHASE',
      documentNo: 'ABC2027000000000123',
      description: 'Alış faturası ABC2027000000000123 · Toptancı',
      branchName: 'Merkez',
      partyName: 'Toptancı',
      partyTaxId: '1',
      lines: [
        { account: A('153'), debit: 10_000, credit: 0, text: long },
        { account: A('320'), debit: 0, credit: 10_000, text: 'Toptancı' },
      ],
    };
    const rows = flatten([e]);
    const cols = layoutColumns('SAP', { companyCode: 'TR01' });
    const v = (h: string, i = 0) => cols.find((c) => c.header === h)!.value(rows[i]);
    expect(v('Kayıt anahtarı (BSCHL)', 0)).toBe('40');
    expect(v('Kayıt anahtarı (BSCHL)', 1)).toBe('50');
    expect(v('Tutar (WRBTR)', 1)).toBe(100);
    expect(v('Şirket kodu (BUKRS)')).toBe('TR01');
    expect(v('Belge türü (BLART)')).toBe('SA');
    expect(v('Belge tarihi (BLDAT)')).toBe('05.03.2027');
    expect(String(v('Referans (XBLNR)')).length).toBe(16);
    expect(String(v('Kalem metni (SGTXT)')).length).toBe(50);
    expect(layoutColumns('SAP').find((c) => c.header === 'Şirket kodu (BUKRS)')!.value(rows[0])).toBe('1000');
    const check = sapCheck([e, { ...e, no: 4, documentNo: 'K-1', description: 'Kısa', lines: [{ account: A('770'), debit: 5, credit: 0, text: 'x' }] }]);
    expect(check.rows[0]).toMatchObject({ balanced: true, items: 2, truncated: ['XBLNR', 'BKTXT', 'SGTXT'], overItemLimit: false });
    expect(check.rows[1]).toMatchObject({ balanced: false, truncated: [] });
    expect(check.warnings.join(' ')).toMatch(/1 belge dengesiz/);
  });

  it('mizan özeti hesap koduna göre toplar', () => {
    const entries: JournalEntry[] = [
      { no: 1, date: '2027-01-01', source: 'EXPENSE', documentNo: '', description: '', branchName: '', partyName: null, partyTaxId: null, lines: [{ account: A('770'), debit: 100, credit: 0, text: '' }, { account: A('100'), debit: 0, credit: 100, text: '' }] },
      { no: 2, date: '2027-01-02', source: 'EXPENSE', documentNo: '', description: '', branchName: '', partyName: null, partyTaxId: null, lines: [{ account: A('770'), debit: 50, credit: 0, text: '' }, { account: A('100'), debit: 0, credit: 50, text: '' }] },
    ];
    expect(trialBalance(entries)).toEqual([
      { code: '100', name: '100', debit: 0, credit: 150, balance: -150 },
      { code: '770', name: '770', debit: 150, credit: 0, balance: 150 },
    ]);
  });

  it('yalnız ciro dışı kalemin iade fişi kendi KDV oranıyla ters kaydedilir; karışık iadede satıştaki dağıtım geçerlidir', () => {
    const item = (total: number, taxRateBp: number, nonRevenue: boolean) => ({ total, taxRateBp, treat: false, nonRevenue });
    const entry = (items: ReturnType<typeof item>[]) =>
      ticketEntry(
        { id: '1', receiptNo: '1-İ1', externalId: 'x', day: '2027-01-01', type: 'RETURN', branchName: 'Merkez', tableName: null, items, payments: [{ method: 'CASH', amount: items.reduce((a, i) => a + i.total, 0) }] },
        new Map(),
        (rate) => A(`391.${rate}`),
      )!;
    const vat = (e: ReturnType<typeof entry>) => e.lines.filter((l) => l.account.code.startsWith('391')).map((l) => [l.account.code, l.debit]);
    expect(vat(entry([item(11_000, 1000, true)]))).toEqual([['391.10', 1_000]]);
    expect(vat(entry([item(11_000, 1000, false), item(11_000, 2000, true)]))).toEqual([['391.10', 2_000]]);
  });
});
