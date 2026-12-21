import { describe, expect, it } from 'vitest';

import { buildStatementRows, findHeaderRow, guessStatementMapping, readStatementFile } from './bankStatement';
import { looksLikeMt940, mt940Mismatches, mt940ToTable, parseInfo, parseMt940 } from './mt940';

const SAMPLE = [
  '{1:F01ORNKTRISAXXX0000000000}{2:O9401200270101ORNKTRISAXXX00000000002701011200N}{4:',
  ':20:STMT270301',
  ':25:TR240001500158007299999999',
  ':28C:00061/001',
  ':60F:C270228TRY12500,00',
  ':61:2703010301D1200,50NTRFEFT-778//BNK123',
  ':86:GIDEN EFT YILDIZ GIDA LTD',
  'FATURA YG-001',
  ':61:2703020302C850,00NTRFNONREF',
  ':86:051?20GELEN HAVALE?21DENIZ CATERING S-1?31TR440006200000000000012345?32DENIZ CATERING',
  ':61:270303D15,NCHGKOMISYON',
  ':86:EFT KOMISYONU',
  ':62F:C270303TRY12134,50',
  '-}',
].join('\r\n');

describe('MT940 ekstre', () => {
  it('biçimi tanır, CSV ile karışmaz', () => {
    expect(looksLikeMt940(SAMPLE)).toBe(true);
    expect(looksLikeMt940('Tarih;Açıklama;Tutar\n01.03.2027;EFT;-12,50')).toBe(false);
  });

  it('hareketleri, yönü, tarihleri, yürüyen bakiyeyi ve :86: alt alanlarını okur', () => {
    const [st] = parseMt940(SAMPLE);
    expect(st).toMatchObject({ account: 'TR240001500158007299999999', currency: 'TRY', opening: 12500, closing: 12134.5 });
    expect(st.lines).toHaveLength(3);
    expect(st.lines[0]).toMatchObject({ date: '2027-03-01', valueDate: '2027-03-01', amount: -1200.5, balance: 11299.5, reference: 'EFT-778', description: 'GIDEN EFT YILDIZ GIDA LTD FATURA YG-001' });
    expect(st.lines[1]).toMatchObject({ amount: 850, reference: null, description: 'GELEN HAVALE DENIZ CATERING S-1', counterpartyIban: 'TR440006200000000000012345', counterpartyName: 'DENIZ CATERING' });
    expect(st.lines[2]).toMatchObject({ amount: -15, date: '2027-03-03', balance: 12134.5 });
    expect(mt940Mismatches([st])).toEqual([]);
  });

  it('kapanış tutmazsa hesabı bildirir; ters kayıt (RD/RC) yönü doğru', () => {
    const broken = SAMPLE.replace(':62F:C270303TRY12134,50', ':62F:C270303TRY99999,00');
    expect(mt940Mismatches(parseMt940(broken))).toEqual(['TR240001500158007299999999']);
    const rev = ':20:X\n:25:1\n:60F:C270101TRY0,\n:61:270102RD10,00NTRFIADE\n:86:IADE\n:61:270102RC4,00NTRFIPTAL\n:86:IPTAL';
    expect(parseMt940(rev)[0].lines.map((l) => l.amount)).toEqual([10, -4]);
  });

  it('Aralık valörlü Ocak kaydı yılı atlar; birden çok ekstre okunur', () => {
    const two = ':20:A\n:25:1\n:60F:C261231TRY0,\n:61:2612310102C5,00NTRFX\n:86:YIL SONU\n:62F:C270102TRY5,\n:20:B\n:25:1\n:60F:C270102TRY5,\n:61:270103D5,00NTRFY\n:86:CIKIS\n:62F:C270103TRY0,';
    const st = parseMt940(two);
    expect(st).toHaveLength(2);
    expect(st[0].lines[0]).toMatchObject({ valueDate: '2026-12-31', date: '2027-01-02' });
    expect(mt940ToTable(two)).toHaveLength(3);
  });

  it('bozuk :61: satırında açık hata verir', () => {
    expect(() => parseMt940(':20:A\n:25:1\n:61:BOZUK')).toThrow(/okunamadı/);
  });

  it('yapısız :86: metni olduğu gibi alınır', () => {
    expect(parseInfo('KART\n ODEMESI')).toEqual({ description: 'KART ODEMESI', iban: null, name: null });
  });

  it('sihirbaz MT940 dosyasını okur, sütunları kendisi eşler ve satırları üretir', async () => {
    const bytes = new TextEncoder().encode(SAMPLE);
    const file = { name: 'ekstre.sta', size: bytes.length, arrayBuffer: async () => bytes.buffer as ArrayBuffer };
    const table = await readStatementFile(file);
    const header = findHeaderRow(table);
    expect(header).toBe(0);
    const mapping = guessStatementMapping(table[header], table.slice(1));
    const built = buildStatementRows(table, header, mapping);
    expect(built.errors).toEqual([]);
    expect(built.rows).toHaveLength(3);
    expect(built.rows[0]).toMatchObject({ date: '2027-03-01', amount: -120_050, reference: 'EFT-778' });
    expect(built.rows[1]).toMatchObject({ amount: 85_000, counterpartyIban: 'TR440006200000000000012345', counterpartyName: 'DENIZ CATERING' });
    expect(built.inflow).toBe(85_000);
    expect(built.outflow).toBe(121_550);
  });
});
