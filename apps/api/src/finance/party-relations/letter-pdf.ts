/**
 * Cari mutabakat mektubu PDF'i: işletme ve cari unvanı, kesim tarihi,
 * kesimdeki bakiye, "mutabıkız / mutabık değiliz" seçenekleri, karşı tarafın
 * bakiyesini yazacağı alan ve imza yerleri. Metin kendi metnimizdir.
 */
import { fileSlug, PDF_COLORS, pdfMoney, PdfReport } from '../../pdf/pdf';
import { balanceSentence, DIRECTION_LABEL, directionOf, trDate } from './party-relations.calc';

export interface LetterPdfInput {
  reference: string;
  businessName: string;
  cutoff: string;
  party: { name: string; taxId: string | null; email: string | null };
  payable: number;
  receivable: number;
  balance: number;
  note: string | null;
  generatedAt: Date;
  timeZone: string;
}

export const letterPdfFilename = (l: { cutoff: string; party: { name: string } }) => `mutabakat-${fileSlug(l.party.name)}-${l.cutoff}.pdf`;

function checkbox(r: PdfReport, x: number, y: number, label: string) {
  r.doc.rect(x, y, 11, 11).lineWidth(0.8).strokeColor(PDF_COLORS.ink2).stroke();
  r.doc.font('B').fontSize(10).fillColor(PDF_COLORS.ink).text(label, x + 18, y, { lineBreak: false });
}

function line(r: PdfReport, x: number, y: number, w: number, label: string) {
  r.doc.moveTo(x, y).lineTo(x + w, y).lineWidth(0.5).strokeColor(PDF_COLORS.line2).stroke();
  r.doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.ink3).text(label, x, y + 3, { width: w, lineBreak: false });
}

export async function letterPdf(l: LetterPdfInput): Promise<Buffer> {
  const r = new PdfReport({
    title: 'Cari Hesap Mutabakat Mektubu',
    subtitle: `${trDate(l.cutoff)} tarihi itibarıyla`,
    meta: [
      ['Gönderen', l.businessName],
      ['Başvuru no', l.reference],
    ],
    footerNote: 'Bu mektup bilgi ve mutabakat amaçlıdır; ödeme talebi yerine geçmez.',
    generatedAt: l.generatedAt,
    timeZone: l.timeZone,
  });
  r.keyValues([
    ['Sayın', l.party.name],
    ['VKN / TCKN', l.party.taxId ?? '–'],
    ['E-posta', l.party.email ?? '–'],
    ['Kesim tarihi', trDate(l.cutoff)],
  ]);
  r.paragraph(`Kayıtlarımıza göre ${trDate(l.cutoff)} tarihi itibarıyla ${balanceSentence(l.balance)}`, { size: 10 });
  r.stats(
    [
      { label: 'Bize borcunuz (satış hesabı)', value: `${pdfMoney(Math.max(l.receivable, 0))} TL`, note: l.receivable < 0 ? `Fazla tahsilat: ${pdfMoney(-l.receivable)} TL` : undefined },
      { label: 'Size borcumuz (alış hesabı)', value: `${pdfMoney(Math.max(l.payable, 0))} TL`, note: l.payable < 0 ? `Fazla ödeme: ${pdfMoney(-l.payable)} TL` : undefined },
      { label: 'Net bakiye', value: `${pdfMoney(Math.abs(l.balance))} TL`, note: DIRECTION_LABEL[directionOf(l.balance)] },
    ],
    3,
  );
  r.paragraph(
    'Kayıtlarınızla karşılaştırarak aşağıdaki seçeneklerden birini işaretlemenizi, mutabık değilseniz kendi kayıtlarınızdaki bakiyeyi ve farkın nedenini yazmanızı, mektubu imzalayıp kaşeleyerek bize geri göndermenizi rica ederiz. Hesap ekstresi istenirse ayrıca gönderilir.',
  );
  if (l.note) r.paragraph(`Not: ${l.note}`, { muted: true });

  r.ensure(250);
  const d = r.doc;
  const x = r.left;
  const w = r.width;
  let y = d.y + 10;
  d.roundedRect(x, y, w, 196, 6).lineWidth(0.6).strokeColor(PDF_COLORS.line).stroke();
  d.font('B').fontSize(10.5).fillColor(PDF_COLORS.ink).text('Cevap (karşı taraf doldurur)', x + 12, y + 10, { lineBreak: false });
  y += 34;
  checkbox(r, x + 14, y, 'Mutabıkız');
  d.font('R').fontSize(8.5).fillColor(PDF_COLORS.ink2).text('Yukarıdaki bakiye kayıtlarımızla uyuşmaktadır.', x + 120, y + 1, { lineBreak: false });
  y += 26;
  checkbox(r, x + 14, y, 'Mutabık değiliz');
  d.font('R').fontSize(8.5).fillColor(PDF_COLORS.ink2).text('Kayıtlarımızdaki bakiye aşağıdadır.', x + 120, y + 1, { lineBreak: false });
  y += 34;
  line(r, x + 14, y, w / 2 - 28, 'Kayıtlarımızdaki bakiye (TL)');
  line(r, x + w / 2 + 6, y, w / 2 - 20, 'Borç / Alacak');
  y += 32;
  line(r, x + 14, y, w - 28, 'Farkın nedeni');
  y += 40;
  line(r, x + 14, y, w / 3 - 20, 'Tarih');
  line(r, x + w / 3 + 6, y, w / 3 - 20, 'Ad soyad, unvan');
  line(r, x + (2 * w) / 3 + 6, y, w / 3 - 20, 'İmza ve kaşe');
  d.y = y + 34;
  d.x = x;

  r.ensure(60);
  y = d.y + 6;
  d.font('B').fontSize(9).fillColor(PDF_COLORS.ink).text(l.businessName, x, y, { width: w / 2, lineBreak: false, ellipsis: true });
  y += 30;
  line(r, x, y, w / 3, 'Gönderen: imza ve kaşe');
  d.y = y + 20;
  return r.toBuffer();
}
