import PDFDocument from 'pdfkit';
import { deflateRawSync, deflateSync } from 'node:zlib';

import { checkPdf } from './pdf-check';

const pdf = (body: string | Buffer) => Buffer.concat([Buffer.from('%PDF-1.7\n1 0 obj <</Type /Catalog>> endobj\n'), typeof body === 'string' ? Buffer.from(body, 'latin1') : body, Buffer.from('\ntrailer <</Root 1 0 R>>\n%%EOF')]);
const stream = (dict: string, data: Buffer) => Buffer.concat([Buffer.from(`5 0 obj <<${dict}>>\nstream\r\n`), data, Buffer.from('\nendstream endobj')]);

describe('PDF içerik denetimi', () => {
  it('üretilen belge geçer', async () => {
    const parts: Buffer[] = [];
    const doc = new PDFDocument();
    doc.on('data', (b: Buffer) => parts.push(b));
    const end = new Promise((ok) => doc.on('end', ok));
    doc.text('Bakım');
    doc.end();
    await end;
    expect(checkPdf(Buffer.concat(parts))).toBe('ok');
  });

  it('eksik ya da başka türden dosya PDF sayılmaz', () => {
    expect(checkPdf(Buffer.from('%PDF-9.9\n1 0 obj /Root %%EOF'))).toBe('invalid');
    expect(checkPdf(Buffer.from('%PDF-1.4\n%%EOF'))).toBe('invalid');
    expect(checkPdf(Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj /Root'))).toBe('invalid');
  });

  it('çalışan ya da görülemeyen içerik geçmez; benzer ad geçer', () => {
    expect(checkPdf(pdf('2 0 obj <</S/JavaScript/JS(x)>> endobj'))).toBe('unsafe');
    expect(checkPdf(pdf('2 0 obj <</S /#4Caunch>> endobj'))).toBe('unsafe');
    expect(checkPdf(pdf('2 0 obj <</Names <</EmbeddedFiles 3 0 R>>>> endobj'))).toBe('unsafe');
    expect(checkPdf(pdf('2 0 obj <</Title /LaunchPlan>> endobj'))).toBe('ok');
  });

  it('nesne akışı açılıp denetlenir', () => {
    const flate = '/Type /ObjStm /Filter [/FlateDecode]';
    expect(checkPdf(pdf(stream(flate, deflateSync('2 0 <</S /GoTo>>'))))).toBe('ok');
    expect(checkPdf(pdf(stream(flate, deflateSync('2 0 <</S /JavaScript>>'))))).toBe('unsafe');
    expect(checkPdf(pdf(stream('/Type /Obj#53tm /Filter /FlateDecode', deflateSync('2 0 <<>>'))))).toBe('unsafe');
    expect(checkPdf(pdf(stream('/Type /ObjStm /Filter /LZWDecode', deflateSync('2 0 <<>>'))))).toBe('unsafe');
    // Sıkıştırma bombası belleği doldurmadan reddedilir.
    expect(checkPdf(pdf(stream(flate, deflateSync(Buffer.alloc(40 * 1024 * 1024)))))).toBe('unsafe');
  });

  it('akışın sınırı saklanmaya çalışılırsa geçmez', () => {
    const js = deflateSync('2 0 <</S /JavaScript>>');
    const flate = '/Type /ObjStm /Filter /FlateDecode';
    // Sözlükteki sahte "stream" süzgeci gizlemez.
    expect(checkPdf(pdf(stream('/Type /ObjStm /Xstream 1 /Filter /FlateDecode', js)))).toBe('unsafe');
    expect(checkPdf(pdf(stream('/Type /ObjStm /T (>>stream) /Filter /FlateDecode', js)))).toBe('unsafe');
    // Verinin içindeki "endstream" kalanını denetimden kaçırmaz.
    const plain = Buffer.from('2 0 (endstream)');
    const cut = Buffer.concat([Buffer.from([0x78, 0x01, 0x00, plain.length, 0, 255 - plain.length, 255]), plain, deflateRawSync('<</S /JavaScript>>'), Buffer.alloc(4)]);
    expect(checkPdf(pdf(stream(flate, cut)))).toBe('unsafe');
    // Düz bir akışın içine saklanan ikinci akış.
    expect(checkPdf(pdf(stream('/Type /ObjStm', stream(flate, js))))).toBe('unsafe');
    expect(checkPdf(pdf('2 0 obj <</AcroForm <</XFA 3 0 R>>>> endobj'))).toBe('unsafe');
  });

  it('kötü niyetli dosya sunucuyu uzun süre meşgul etmez', () => {
    const start = Date.now();
    const fill = Buffer.alloc(3_000_000, 'a');
    expect(checkPdf(pdf(Buffer.concat([Buffer.from('/ObjStm '.repeat(40_000)), fill, Buffer.from('stream x endstream')])))).toBe('unsafe');
    expect(checkPdf(pdf(Buffer.concat([Buffer.from('/ObjStm stream '.repeat(20_000)), fill, Buffer.from('endstream')])))).toBe('unsafe');
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
