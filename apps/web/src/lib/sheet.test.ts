import { describe, expect, it } from 'vitest';

import { readAttachment } from './ai';
import { decodeText, detectDelimiter, guessDecimal, guessMapping, parseCsv, readCustomerFile, readSheetFile, readXlsx, trimTable } from './sheet';

const enc = new TextEncoder();

/** Test için ZIP: her dosya ya saklanır (0) ya da sıkıştırılır (8). */
async function makeZip(files: Record<string, string>, deflate = false): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text);
    const data = deflate ? new Uint8Array(await new Response(new Response(raw).body!.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw;
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBytes, 46);
    parts.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const xlsxFiles = {
  'xl/workbook.xml': `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="Satışlar" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  'xl/sharedStrings.xml': `<?xml version="1.0"?><sst ${NS}><si><t>Fiş No</t></si><si><t>Tarih</t></si><si><t>Tutar</t></si><si><r><t>Nak</t></r><r><t>it</t></r></si></sst>`,
  'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet ${NS}><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>Ödeme</t></is></c></row>
    <row r="2"><c r="A2"><v>1001</v></c><c r="B2" s="1"><v>46367.5</v></c><c r="C2"><v>150.5</v></c><c r="D2" t="s"><v>3</v></c></row>
    <row r="3"><c r="A3" t="str"><v>X-2</v></c><c r="C3"><v>-20</v></c></row>
  </sheetData></worksheet>`,
};

describe('CSV', () => {
  it('ayraç tahmini ve tırnaklı alanlar', () => {
    const text = 'Fiş No;Ürün;Tutar\r\n1;"Latte; büyük";"1.250,50"\r\n2;"Çift ""tırnak""";10\r\n\r\n';
    expect(detectDelimiter(text)).toBe(';');
    expect(parseCsv(text)).toEqual([
      ['Fiş No', 'Ürün', 'Tutar'],
      ['1', 'Latte; büyük', '1.250,50'],
      ['2', 'Çift "tırnak"', '10'],
    ]);
    expect(parseCsv('a,b\n1,\n')).toEqual([['a', 'b'], ['1', null]]);
  });

  it('UTF-8 değilse Türkçe Windows kodlaması', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('Şube')]))).toBe('Şube');
    // "Şı" windows-1254: 0xDE 0xFD
    expect(decodeText(new Uint8Array([0xde, 0xfd]))).toBe('Şı');
  });

  it('üstteki rapor başlığını ve boş sütunları kırpar', () => {
    expect(trimTable([['Satış raporu', null], ['Fiş', 'Tutar', null], ['1', '5', null]])).toEqual([['Fiş', 'Tutar'], ['1', '5']]);
  });
});

describe('Excel', () => {
  it('asistana eklenen dosyanın görünen bütün sayfaları okunur, gizli sayfa gönderilmez', async () => {
    const rel = (n: number) => `<Relationship Id="rId${n}" Type="worksheet" Target="worksheets/sheet${n}.xml"/>`;
    const page = (value: string) => `<?xml version="1.0"?><worksheet ${NS}><sheetData><row r="1"><c r="A1" t="str"><v>${value}</v></c></row></sheetData></worksheet>`;
    const zip = await makeZip({
      ...xlsxFiles,
      'xl/workbook.xml': `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="Satışlar" sheetId="1" r:id="rId1"/><sheet name="Maaşlar" sheetId="2" state="hidden" r:id="rId2"/><sheet name="Giderler" sheetId="3" r:id="rId3"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1, 2, 3].map(rel).join('')}</Relationships>`,
      'xl/worksheets/sheet2.xml': page('Gizli maaş'),
      'xl/worksheets/sheet3.xml': page('Kira'),
    });
    const { text } = await readAttachment({ name: 'defter.xlsx', size: zip.length, text: async () => '', arrayBuffer: async () => zip.slice().buffer as ArrayBuffer });
    expect(text).toMatch(/^\[Satışlar\]\nFiş No\t/);
    expect(text).toContain('\n\n[Giderler]\nKira');
    expect(text).not.toMatch(/Maaş|maaş/);
  });

  it.each([false, true])('ilk sayfayı okur (sıkıştırma: %s)', async (deflate) => {
    const { table, sheetName } = await readXlsx(await makeZip(xlsxFiles, deflate));
    expect(sheetName).toBe('Satışlar');
    expect(table).toEqual([
      ['Fiş No', 'Tarih', 'Tutar', 'Ödeme'],
      [1001, 46367.5, 150.5, 'Nakit'],
      ['X-2', null, -20],
    ]);
  });

  it('müşteri aktarımı boş Excel satırlarından sonraki hücrelerin kaynak satırını korur', async () => {
    const path = 'xl/worksheets/sheet1.xml';
    const bytes = await makeZip({ ...xlsxFiles, [path]: xlsxFiles[path].replace('<row r="3">', '<row r="3"></row><row r="7">').replace('A3', 'A7').replace('C3', 'C7') });
    const input = { name: 'musteri.xlsx', size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
    expect((await readCustomerFile(input)).lines).toEqual([1, 2, 7]);
  });

  it('dosya türünü içeriğe göre seçer, eski .xls için yol gösterir', async () => {
    const zip = await makeZip(xlsxFiles);
    const asFile = (name: string, bytes: Uint8Array) => ({ name, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer });
    expect((await readSheetFile(asFile('satis.xlsx', zip)))[1]).toEqual([1001, 46367.5, 150.5, 'Nakit']);
    expect(await readSheetFile(asFile('satis.csv', enc.encode('a;b\n1;2')))).toEqual([['a', 'b'], ['1', '2']]);
    // A·P-61/06 Aynı dosyada yalnız fiyat aktarımı 15 MB sınırını aşabilir.
    const large = { ...asFile('liste.csv', enc.encode('a;b\n1;2')), size: 15 * 1024 * 1024 + 1 };
    await expect(readSheetFile(large)).rejects.toThrow('15 MB');
    await expect(readSheetFile(large, 'price')).resolves.toEqual([['a', 'b'], ['1', '2']]);
    await expect(readSheetFile(asFile('eski.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).rejects.toThrow(/xlsx ya da CSV/);
    await expect(readXlsx(enc.encode('bozuk'))).rejects.toThrow(/xlsx/);
  });
});

describe('sütun tahmini', () => {
  it('fiş satırlı dosya', () => {
    const m = guessMapping(['Fiş No', 'İşlem Tarihi', 'Saat', 'Şube', 'Toplam', 'Ödeme Tipi', 'Durum']);
    expect(m.rowMode).toBe('RECEIPT');
    expect(m.columns).toEqual({ externalId: 'Fiş No', date: 'İşlem Tarihi', time: 'Saat', branch: 'Şube', total: 'Toplam', payment: 'Ödeme Tipi', status: 'Durum' });
  });

  it('ürün satırlı dosya: "Tutar" satır tutarıdır', () => {
    const m = guessMapping(['Adisyon No', 'Tarih', 'Ürün Adı', 'Grup', 'Adet', 'Birim Fiyat', 'Tutar']);
    expect(m.rowMode).toBe('ITEM');
    expect(m.columns).toMatchObject({ externalId: 'Adisyon No', itemName: 'Ürün Adı', category: 'Grup', quantity: 'Adet', unitPrice: 'Birim Fiyat', lineTotal: 'Tutar' });
    expect(m.columns.total).toBeUndefined();
  });

  it('ondalık ayıracı', () => {
    expect(guessDecimal(['12.50', '3.5', 'x'])).toBe('.');
    expect(guessDecimal(['12,50', 7])).toBe(',');
  });
});
