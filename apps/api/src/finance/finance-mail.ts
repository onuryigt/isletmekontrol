/** Gün sonu özeti e-postası (saf şablon). Tutarlar kuruş gelir, TL yazılır. */
import { t, type Lang } from '../i18n/dictionary';
import { absoluteLink, button, escapeHtml, layout, para, RenderedMail } from '../mail/templates';
import { tl } from './finance';
import { diffTextL } from './finance-i18n';

export interface ClosingSummaryMail {
  name: string;
  branchName: string;
  businessName: string;
  /** "12 Ocak 2027 Salı" gibi okunur tarih. */
  dateLabel: string;
  submittedByName: string;
  declaredTotal: number;
  /** Beyanın, kasada sayılmayıp sistem tutarıyla doldurulan kısmı; yoksa 0. */
  undeclared: number;
  lines: { name: string; declared: number }[];
  cashExpenses: number;
  countedCash: number;
  carryOver: number;
  handedOver: number;
  /** Karşılaştırılacak veri yoksa null. */
  systemTotal: number | null;
  /** Günler arası adisyon tahsilatı; yoksa 0. */
  carried: number;
  totalDiff: number | null;
  systemSourceLabel: string | null;
  note: string | null;
  link: string;
}

/** Sistem kaynağı etiketi (bkz. `REVENUE_SOURCE_LABEL`). */
function sourceLabel(lang: Lang, label: string): string {
  if (label === 'Kasa') return t(lang, 'Kasa');
  if (label === 'Elle giriş') return t(lang, 'Elle giriş');
  if (label === 'Veri yok') return t(lang, 'Veri yok');
  return label;
}

export function closingSummaryMail(p: ClosingSummaryMail, lang: Lang = 'tr'): RenderedMail {
  const subject = t(lang, 'Gün sonu özeti: {branch}, {date}', { branch: p.branchName, date: p.dateLabel });
  const rows: [string, string][] = [
    ...p.lines.map((l): [string, string] => [l.name, tl(l.declared)]),
    [t(lang, 'Beyan toplamı'), tl(p.declaredTotal)],
    ...(p.undeclared ? [[t(lang, 'Beyanın sayılmayan kısmı'), tl(p.undeclared)] as [string, string]] : []),
    ...(p.systemTotal !== null
      ? ([[t(lang, 'Sistem ({source})', { source: p.systemSourceLabel ? sourceLabel(lang, p.systemSourceLabel) : t(lang, 'kasa') }), tl(p.systemTotal)], ...(p.carried ? [[t(lang, 'Günler arası adisyon tahsilatı'), tl(p.carried)]] : []), [t(lang, 'Fark'), diffTextL(lang, p.totalDiff ?? 0)]] as [string, string][])
      : []),
    [t(lang, 'Kasadan ödenen giderler'), tl(p.cashExpenses)],
    [t(lang, 'Sayılan nakit'), tl(p.countedCash)],
    [t(lang, 'Teslim edilen'), tl(p.handedOver)],
    [t(lang, 'Ertesi güne devreden'), tl(p.carryOver)],
  ];
  const intro = t(lang, '{business}, {branch} şubesinin {date} günü kasa kapanışını {name} gönderdi.', { business: p.businessName, branch: p.branchName, date: p.dateLabel, name: p.submittedByName });
  const noSystem = p.systemTotal === null ? t(lang, 'Bu gün için karşılaştırılacak kasa verisi ya da elle girilmiş ciro yok.') : null;
  const hello = t(lang, 'Merhaba {ad},', { ad: p.name });
  const note = p.note ? t(lang, 'Not: {note}', { note: p.note }) : null;
  const link = absoluteLink(p.link) ?? p.link;
  const text = [
    hello,
    '',
    intro,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(noSystem ? ['', noSystem] : []),
    ...(note ? ['', note] : []),
    '',
    t(lang, 'Kapanışı açmak için: {link}', { link }),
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
    body: para(hello) + para(intro) + table + (noSystem ? para(noSystem) : '') + (note ? para(note) : '') + button(link, t(lang, 'Kapanışı aç')),
    footer: t(lang, 'Bu özet, şubenin Gider ve kasa ayarlarında gün sonu e-postası açık olduğu için gönderildi.'),
    lang,
  });
  return { subject, text, html };
}
