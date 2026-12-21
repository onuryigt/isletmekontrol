/**
 * Eğitim ders dosyaları ve sertifika PDF'i (kapanış turu, k-egitim).
 *
 * Dosyalar görev fotoğrafları ve belge onaylarıyla aynı yükleme klasöründe
 * durur: `<UPLOAD_DIR>/<hesap>/training/<kurs>/<dosya>.<uzantı>`. Yol yalnız
 * veritabanının ürettiği UUID'lerden kurulur; kullanıcının verdiği ad yola
 * girmez. Dosya doğrudan sunulmaz: API yetkiyi denetleyip kendisi okur.
 */
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import PDFDocument from 'pdfkit';

import { fontDir, PDF_COLORS } from '../pdf/pdf';
import { uploadRoot } from '../workforce/task-photo-storage';
import { t, type Lang } from '../i18n/dictionary';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[0-9a-f-]{36}\/training\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/i;

@Injectable()
export class TrainingFileStorage {
  private readonly logger = new Logger('TrainingFileStorage');

  root(): string {
    return uploadRoot();
  }

  private pathOf(key: string): string {
    if (!KEY_RE.test(key)) throw new Error('Geçersiz dosya anahtarı.');
    const root = this.root();
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error('Geçersiz dosya anahtarı.');
    return full;
  }

  static keyFor(accountId: string, courseId: string, fileId: string, ext: string): string {
    for (const id of [accountId, courseId, fileId]) if (!UUID_RE.test(id)) throw new Error('Geçersiz kimlik.');
    return `${accountId}/training/${courseId}/${fileId}.${ext}`;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.pathOf(key);
    await mkdir(resolve(full, '..'), { recursive: true, mode: 0o750 });
    await writeFile(full, data, { flag: 'wx', mode: 0o640 });
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.pathOf(key));
  }

  async remove(keys: (string | null | undefined)[]): Promise<void> {
    for (const key of keys) {
      if (!key) continue;
      try {
        await rm(this.pathOf(key), { force: true });
      } catch (e) {
        this.logger.warn(`Eğitim dosyası silinemedi (${key}): ${(e as Error).message}`);
      }
    }
  }
}

export interface CertificateForPdf {
  number: string;
  personName: string;
  courseTitle: string;
  businessName: string;
  issuedAt: Date;
  expiresAt: Date | null;
  score: number | null;
  verification: string;
  revoked: boolean;
  timeZone: string;
  /** Belgenin dili (istek dili); verilmezse Türkçe. */
  lang?: Lang;
}

const DATE_LOCALE: Record<Lang, string> = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU', ar: 'ar-u-nu-latn' };
const dayFmt = (d: Date, tz: string, lang: Lang = 'tr') => new Intl.DateTimeFormat(DATE_LOCALE[lang], { timeZone: tz, day: 'numeric', month: 'long', year: 'numeric' }).format(d);

/**
 * Yatay A4 sertifika. Çerçeve, işletme adı, kişi adı büyük, kurs adı, veriliş
 * ve geçerlilik tarihleri, sınav puanı, numara ve doğrulama kodu. İptal
 * edilmiş sertifika "İPTAL EDİLDİ" damgasıyla basılır.
 */
export async function certificatePdf(c: CertificateForPdf): Promise<Buffer> {
  const lang = c.lang ?? 'tr';
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, compress: true, info: { Title: t(lang, 'Sertifika {no}', { no: c.number }), Creator: 'İşletme Kontrol', Producer: 'İşletme Kontrol' } });
  const dir = fontDir();
  doc.registerFont('R', join(dir, 'Inter-Regular.otf'));
  doc.registerFont('B', join(dir, 'Inter-SemiBold.otf'));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((res, rej) => {
    doc.on('data', (ch: Buffer) => chunks.push(ch));
    doc.on('end', () => res(Buffer.concat(chunks)));
    doc.on('error', rej);
  });
  const W = doc.page.width;
  const H = doc.page.height;
  doc.rect(24, 24, W - 48, H - 48).lineWidth(2).strokeColor(PDF_COLORS.ink).stroke();
  doc.rect(32, 32, W - 64, H - 64).lineWidth(0.6).strokeColor(PDF_COLORS.line2).stroke();
  const center = (text: string, y: number, font: 'R' | 'B', size: number, color: string = PDF_COLORS.ink) =>
    doc.font(font).fontSize(size).fillColor(color).text(text, 60, y, { width: W - 120, align: 'center' });

  center(c.businessName, 70, 'R', 12, PDF_COLORS.ink2);
  center(t(lang, 'EĞİTİM SERTİFİKASI'), 105, 'B', 30);
  center(t(lang, 'Bu belge,'), 175, 'R', 12, PDF_COLORS.ink2);
  center(c.personName, 200, 'B', 26);
  doc.moveTo(W / 2 - 170, 240).lineTo(W / 2 + 170, 240).lineWidth(0.6).strokeColor(PDF_COLORS.line2).stroke();
  center(t(lang, 'adlı çalışanın aşağıdaki eğitimi başarıyla tamamladığını gösterir:'), 255, 'R', 12, PDF_COLORS.ink2);
  center(c.courseTitle, 285, 'B', 18);
  const facts = [
    t(lang, 'Veriliş: {tarih}', { tarih: dayFmt(c.issuedAt, c.timeZone, lang) }),
    c.expiresAt ? t(lang, 'Geçerlilik: {tarih} tarihine kadar', { tarih: dayFmt(c.expiresAt, c.timeZone, lang) }) : t(lang, 'Geçerlilik: süresiz'),
    c.score !== null ? t(lang, 'Sınav puanı: {puan}/100', { puan: c.score }) : null,
  ].filter(Boolean) as string[];
  center(facts.join('     ·     '), 345, 'R', 11, PDF_COLORS.ink2);

  doc.moveTo(W - 300, H - 130).lineTo(W - 90, H - 130).lineWidth(0.6).strokeColor(PDF_COLORS.line2).stroke();
  doc.font('R').fontSize(9).fillColor(PDF_COLORS.ink3).text(t(lang, 'Yetkili imza'), W - 300, H - 124, { width: 210, align: 'center' });
  doc.font('R').fontSize(9).fillColor(PDF_COLORS.ink3).text(t(lang, 'Sertifika no: {no}', { no: c.number }), 70, H - 136, { width: 320 });
  doc.text(t(lang, 'Doğrulama kodu: {kod}', { kod: c.verification }), 70, H - 122, { width: 320 });
  doc.text(t(lang, 'Doğrulama: panelde Eğitim › Sertifika doğrula, numara ile.'), 70, H - 108, { width: 360 });

  if (c.revoked) {
    doc.save();
    doc.rotate(-18, { origin: [W / 2, H / 2] });
    doc.font('B').fontSize(64).fillColor(PDF_COLORS.crit).opacity(0.25).text(t(lang, 'İPTAL EDİLDİ'), 0, H / 2 - 40, { width: W, align: 'center' });
    doc.restore();
  }
  doc.end();
  return done;
}
