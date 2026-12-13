/** Gün sonu özeti e-postası (saf şablon). Tutarlar kuruş gelir, TL yazılır. */
import { absoluteLink, button, escapeHtml, layout, para, RenderedMail } from '../mail/templates';
import { diffText, tl } from './finance';

export interface ClosingSummaryMail {
  name: string;
  branchName: string;
  businessName: string;
  /** "12 Ocak 2027 Salı" gibi okunur tarih. */
  dateLabel: string;
  submittedByName: string;
  declaredTotal: number;
  lines: { name: string; declared: number }[];
  cashExpenses: number;
  countedCash: number;
  carryOver: number;
  handedOver: number;
  /** Karşılaştırılacak veri yoksa null. */
  systemTotal: number | null;
  totalDiff: number | null;
  systemSourceLabel: string | null;
  note: string | null;
  link: string;
}

export function closingSummaryMail(p: ClosingSummaryMail): RenderedMail {
  const subject = `Gün sonu özeti: ${p.branchName}, ${p.dateLabel}`;
  const rows: [string, string][] = [
    ...p.lines.map((l): [string, string] => [l.name, tl(l.declared)]),
    ['Beyan toplamı', tl(p.declaredTotal)],
    ...(p.systemTotal !== null ? ([[`Sistem (${p.systemSourceLabel ?? 'kasa'})`, tl(p.systemTotal)], ['Fark', diffText(p.totalDiff ?? 0)]] as [string, string][]) : []),
    ['Kasadan ödenen giderler', tl(p.cashExpenses)],
    ['Sayılan nakit', tl(p.countedCash)],
    ['Teslim edilen', tl(p.handedOver)],
    ['Ertesi güne devreden', tl(p.carryOver)],
  ];
  const intro = `${p.businessName}, ${p.branchName} şubesinin ${p.dateLabel} günü kasa kapanışını ${p.submittedByName} gönderdi.`;
  const noSystem = p.systemTotal === null ? 'Bu gün için karşılaştırılacak kasa verisi ya da elle girilmiş ciro yok.' : null;
  const link = absoluteLink(p.link) ?? p.link;
  const text = [
    `Merhaba ${p.name},`,
    '',
    intro,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(noSystem ? ['', noSystem] : []),
    ...(p.note ? ['', `Not: ${p.note}`] : []),
    '',
    `Kapanışı açmak için: ${link}`,
  ].join('\n');
  const table =
    '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 16px">' +
    rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:6px 0;border-bottom:1px solid #e5e7eb">${escapeHtml(k)}</td>` +
          `<td style="padding:6px 0;border-bottom:1px solid #e5e7eb;text-align:right;font-variant-numeric:tabular-nums">${escapeHtml(v)}</td></tr>`,
      )
      .join('') +
    '</table>';
  const html = layout({
    heading: subject,
    preheader: intro,
    body: para(`Merhaba ${p.name},`) + para(intro) + table + (noSystem ? para(noSystem) : '') + (p.note ? para(`Not: ${p.note}`) : '') + button(link, 'Kapanışı aç'),
    footer: 'Bu özet, şubenin Gider ve kasa ayarlarında gün sonu e-postası açık olduğu için gönderildi.',
  });
  return { subject, text, html };
}
