import PDFDocument from 'pdfkit';
import { deflateSync } from 'node:zlib';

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
});
