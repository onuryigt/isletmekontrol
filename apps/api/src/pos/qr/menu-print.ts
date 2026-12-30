import QRCode from 'qrcode';
import { hasArabic, PrintablePdf, pdfMoney } from '../../pdf/pdf';
import type { printedMenu } from './menu-admin';

type Printed = Awaited<ReturnType<typeof printedMenu>>;
const LABELS: Record<string, { allergens: string; scan: string; empty: string; hours: string }> = {
  tr: { allergens: 'Alerjenler', scan: 'Güncel menü ve sipariş için okutun', empty: 'Menüde gösterilecek ürün yok.', hours: 'Saat' },
  ar: { allergens: 'مسببات الحساسية', scan: 'امسح الرمز لعرض القائمة الحالية', empty: 'لا توجد منتجات لعرضها.', hours: 'الساعات' },
  en: { allergens: 'Allergens', scan: 'Scan for the live menu', empty: 'No items to show.', hours: 'Hours' },
  de: { allergens: 'Allergene', scan: 'Für die aktuelle Speisekarte scannen', empty: 'Keine Artikel vorhanden.', hours: 'Uhrzeit' },
  fr: { allergens: 'Allergènes', scan: 'Scannez pour voir la carte à jour', empty: 'Aucun produit à afficher.', hours: 'Horaires' },
  es: { allergens: 'Alérgenos', scan: 'Escanee para ver la carta actualizada', empty: 'No hay productos para mostrar.', hours: 'Horario' },
};

/** Kategorili, fiyatlı A4 basılı menü. İsteğe bağlı açıklama, alerjen, kalori ve QR kodu. */
export async function renderMenuPdf(menu: Printed) {
  const t = LABELS[menu.lang] ?? LABELS.en;
  const doc = new PrintablePdf({ size: 'A4', margin: 48, info: { Title: menu.title || 'Menü' } }, menu.lang === 'ar' || hasArabic(menu.title ?? '') || hasArabic(menu.subtitle ?? '') ||
    menu.groups.some(group => hasArabic(group.name) || group.items.some(item =>
      hasArabic(item.name) || hasArabic(item.description ?? '') || hasArabic(item.allergens ?? ''))));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', c => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
  });
  const regular = 'R', bold = 'B';
  const left = 48, width = doc.page.width - 96, priceWidth = 90, bottom = () => doc.page.height - 60;
  const ensure = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };

  doc.font(bold).fontSize(24).fillColor('#142e28').text(menu.title || 'Menü', left, 48, { width: menu.qrUrl ? width - 110 : width });
  if (menu.subtitle) doc.font(regular).fontSize(12).fillColor('#5b6b66').text(menu.subtitle, { width: menu.qrUrl ? width - 110 : width });
  if (menu.qrUrl) {
    doc.image(await QRCode.toBuffer(menu.qrUrl, { width: 400, margin: 1 }), left + width - 96, 44, { width: 96 });
    doc.font(regular).fontSize(7).fillColor('#5b6b66').text(t.scan, left + width - 110, 144, { width: 124, align: 'center' });
  }
  doc.y = Math.max(doc.y, menu.qrUrl ? 168 : 0) + 12;
  if (!menu.groups.length) doc.font(regular).fontSize(12).fillColor('#142e28').text(t.empty, left);

  for (const group of menu.groups) {
    ensure(60);
    doc.moveDown(0.6).font(bold).fontSize(15).fillColor('#167461').text(group.name.toLocaleUpperCase(menu.lang === 'tr' ? 'tr' : 'en'), left, doc.y, { width });
    const ruleY = doc.y + 2;
    doc.moveTo(left, ruleY).lineTo(left + width, ruleY).lineWidth(0.6).strokeColor('#d8dedc').stroke();
    doc.y = ruleY + 6;
    for (const item of group.items) {
      const extra = [
        item.description,
        [item.allergens && `${t.allergens}: ${item.allergens}`, item.calories != null && `${item.calories} kcal`, item.hours && `${t.hours}: ${item.hours}`].filter(Boolean).join(' · '),
      ].filter(Boolean) as string[];
      doc.font(regular).fontSize(9);
      const extraHeight = extra.reduce((h, line) => h + doc.heightOfString(line, { width: width - priceWidth - 8 }) + 2, 0);
      ensure(20 + extraHeight);
      const top = doc.y;
      doc.font(bold).fontSize(11).fillColor('#142e28').text(item.name, left, top, { width: width - priceWidth - 8 });
      const after = doc.y;
      doc.font(bold).fontSize(11).text(pdfMoney(item.price), left + width - priceWidth, top, { width: priceWidth, align: 'right' });
      doc.y = after;
      for (const line of extra) doc.font(regular).fontSize(9).fillColor('#5b6b66').text(line, left, doc.y + 1, { width: width - priceWidth - 8 });
      doc.y += 6;
    }
  }
  doc.end();
  return done;
}
