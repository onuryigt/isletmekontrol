import { buildXlsx, columnName, crc32, sheetName, xmlEscape, zipStored } from './xlsx';

/** Stored ZIP'i okur (yalnızca bu yazıcının çıktısı için). */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extra = buf.readUInt16LE(p + 28);
    const name = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8');
    const start = p + 30 + nameLen + extra;
    const data = buf.subarray(start, start + size);
    expect(crc32(data)).toBe(buf.readUInt32LE(p + 14));
    out.set(name, data.toString('utf8'));
    p = start + size;
  }
  expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
  return out;
}

describe('xlsx yazıcı', () => {
  it('crc32 bilinen değer', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('sütun adları ve sayfa adı', () => {
    expect(columnName(0)).toBe('A');
    expect(columnName(25)).toBe('Z');
    expect(columnName(26)).toBe('AA');
    expect(columnName(32)).toBe('AG');
    expect(sheetName('Bordro/özet [Aralık]')).toBe('Bordro özet  Aralık');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
  });

  it('XML kaçışı ve geçersiz karakterler', () => {
    expect(xmlEscape('a<b>&"c"\u0001')).toBe('a&lt;b&gt;&amp;&quot;c&quot;');
  });

  it('hücre Excel sınırını aşmaz: uzun metin kısalır, sınırdaki metin aynen kalır', () => {
    const text = (n: number) => /<t xml:space="preserve">([^<]*)</.exec(unzip(buildXlsx([{ name: 'A', rows: [['x'.repeat(n)]] }])).get('xl/worksheets/sheet1.xml')!)![1];
    expect(text(32_767)).toBe('x'.repeat(32_767));
    expect(text(32_768)).toBe(`${'x'.repeat(32_766)}…`);
  });

  it('ZIP girdi sayısı ve merkez dizin', () => {
    const z = zipStored([
      { name: 'a.txt', data: Buffer.from('merhaba') },
      { name: 'ç/ı.txt', data: Buffer.from('şğü') },
    ]);
    const files = unzip(z);
    expect([...files.keys()]).toEqual(['a.txt', 'ç/ı.txt']);
    expect(files.get('ç/ı.txt')).toBe('şğü');
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(2);
  });

  it('çalışma kitabı: sayfalar, metin ve sayı hücreleri, formül çalışmaz', () => {
    const buf = buildXlsx([
      { name: 'Puantaj', rows: [['Kişi', 'Saat'], ['=HYPERLINK("x")', 7.5], ['Ayşe & Can', null]], freezeFirstColumn: true, widths: [20, 8] },
      { name: 'Bilgi', rows: [['a']] },
    ]);
    const files = unzip(buf);
    expect(files.has('[Content_Types].xml')).toBe(true);
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Puantaj" sheetId="1" r:id="rId1"/>');
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Bilgi" sheetId="2" r:id="rId2"/>');
    const s1 = files.get('xl/worksheets/sheet1.xml')!;
    expect(s1).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Kişi</t></is></c>');
    expect(s1).toContain('<c r="B2"><v>7.5</v></c>');
    // Formül gibi görünen metin değer olarak yazılır (<f> yok).
    expect(s1).toContain('=HYPERLINK(&quot;x&quot;)');
    expect(s1).not.toContain('<f>');
    expect(s1).toContain('Ayşe &amp; Can');
    expect(s1).toContain('xSplit="1" ySplit="1" topLeftCell="B2"');
    expect(files.get('xl/_rels/workbook.xml.rels')).toContain('Target="styles.xml"');
  });
});
