/**
 * Abonelik e-postaları (saf mantık): makbuz, ödeme alınamadı, deneme
 * bitiyor, hesap salt okunur oldu, kartın süresi doluyor. Hepsi düz metin
 * ve HTML. Bunlar işlem e-postasıdır: bildirim ayarlarından kapatılamaz.
 * Metinler sözlükten (`t`) gelir; son parametre alıcının dilidir (varsayılan
 * Türkçe: çıktı eskisiyle bayt bayt aynı).
 */
import { accessEndedReason, AccessEndedData, monthYear } from '../billing/notices';
import { t, type Lang } from '../i18n/dictionary';
import { appName } from './mail';
import { button, escapeHtml, formatDate, hello, layout, MAIL_LOCALE, para, RenderedMail } from './templates';

const billingFooter = (lang: Lang) =>
  t(lang, 'Bu e-postayı hesabınızın aboneliğiyle ilgili olduğu için alıyorsunuz. Sorularınız için bu e-postayı yanıtlayabilirsiniz.');

/** 118800 → "1.188,00 TL" (Türkçe); başka dilde o dilin sayı biçimi. */
export function formatTl(kurus: number, lang: Lang = 'tr'): string {
  return `${new Intl.NumberFormat(MAIL_LOCALE[lang] ?? 'tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kurus / 100)} TL`;
}

function rowsHtml(rows: [string, string][]): string {
  const tr = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 0;color:#6b7280;font-size:14px">${escapeHtml(k)}</td>` +
        `<td style="padding:6px 0;text-align:right;font-size:14px">${escapeHtml(v)}</td></tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb">${tr}</table>`;
}

function rowsText(rows: [string, string][]): string {
  return rows.map(([k, v]) => `${k}: ${v}`).join('\n');
}

export type ReceiptInvoice =
  | { status: 'ISSUED'; number: string; documentType: 'E_ARSIV' | 'E_FATURA' }
  | { status: 'PENDING' }
  | { status: 'MANUAL' };

export interface ReceiptInput {
  name: string;
  accountName: string;
  description: string;
  periodStart: Date;
  periodEnd: Date;
  netKurus: number;
  taxKurus: number;
  totalKurus: number;
  vatPercent: number;
  paidAt: Date;
  methodLabel: string | null;
  invoice: ReceiptInvoice;
  /** Test ödemesi (gerçek para çekilmedi). */
  testMode: boolean;
  link: string;
}

function invoiceLine(i: ReceiptInvoice, lang: Lang): string {
  if (i.status === 'ISSUED') {
    return i.documentType === 'E_FATURA'
      ? t(lang, 'e-Fatura kesildi: {numara}. Fatura GİB üzerinden şirketinizin e-Fatura kutusuna gönderildi.', { numara: i.number })
      : t(lang, 'e-Arşiv fatura kesildi: {numara}. Faturanın kendisi fatura e-posta adresinize ayrıca gönderilir.', { numara: i.number });
  }
  return t(lang, 'Faturanız hazırlanıyor; kesilince fatura e-posta adresinize gönderilecek.');
}

export function receiptMail(p: ReceiptInput, lang: Lang = 'tr'): RenderedMail {
  const total = formatTl(p.totalKurus, lang);
  const subject = `${p.testMode ? '[TEST] ' : ''}${t(lang, 'Ödemeniz alındı: {tutar}', { tutar: total })}`;
  const date = (d: Date) => formatDate(d, undefined, lang);
  const rows: [string, string][] = [
    [t(lang, 'Hesap'), p.accountName],
    [t(lang, 'Açıklama'), p.description],
    [t(lang, 'Hizmet dönemi'), `${date(p.periodStart)} – ${date(p.periodEnd)}`],
    [t(lang, 'Ödeme tarihi'), date(p.paidAt)],
    ...(p.methodLabel ? ([[t(lang, 'Ödeme yöntemi'), p.methodLabel]] as [string, string][]) : []),
    [t(lang, 'Tutar (KDV hariç)'), formatTl(p.netKurus, lang)],
    [t(lang, 'KDV (%{oran})', { oran: p.vatPercent }), formatTl(p.taxKurus, lang)],
    [t(lang, 'Toplam'), total],
  ];
  const test = p.testMode ? t(lang, 'Bu bir test ödemesidir; kartınızdan para çekilmedi.') : null;
  const thanks = t(lang, '{uygulama} aboneliğiniz için ödemeniz alındı. Teşekkür ederiz.', { uygulama: appName() });
  const notInvoice = t(lang, 'Bu e-posta ödeme bilgilendirmesidir, fatura yerine geçmez.');
  const text = [
    hello(lang, p.name),
    '',
    thanks,
    ...(test ? ['', test] : []),
    '',
    rowsText(rows),
    '',
    invoiceLine(p.invoice, lang),
    '',
    t(lang, 'Ödeme geçmişi ve abonelik: {link}', { link: p.link }),
    '',
    notInvoice,
  ].join('\n');
  const html = layout({
    heading: t(lang, 'Ödemeniz alındı'),
    preheader: t(lang, '{tutar} ödemeniz alındı.', { tutar: total }),
    body:
      para(hello(lang, p.name)) +
      para(thanks) +
      (test ? para(test) : '') +
      rowsHtml(rows) +
      para(invoiceLine(p.invoice, lang)) +
      button(p.link, t(lang, 'Aboneliği görüntüle')) +
      para(notInvoice),
    footer: billingFooter(lang),
    lang,
  });
  return { subject, text, html };
}

export function paymentFailedMail(
  p: {
    name: string;
    accountName: string;
    reason: string;
    totalKurus: number;
    accessEndsAt: Date | null;
    retryHours: number;
    link: string;
  },
  lang: Lang = 'tr',
): RenderedMail {
  const subject = t(lang, 'Abonelik ödemesi alınamadı');
  const until = p.accessEndsAt
    ? t(lang, '{tarih} tarihine kadar ödeme alınamazsa hesap salt okunur olur: veriler görünür, değişiklik yapılamaz.', {
        tarih: formatDate(p.accessEndsAt, undefined, lang),
      })
    : t(lang, 'Ödeme alınamazsa hesap salt okunur olur: veriler görünür, değişiklik yapılamaz.');
  const lines = [
    t(lang, '{hesap} hesabının {tutar} tutarındaki yenileme ödemesi kayıtlı karttan alınamadı.', {
      hesap: p.accountName,
      tutar: formatTl(p.totalKurus, lang),
    }),
    t(lang, 'Ödeme sağlayıcısının yanıtı: {yanit}', { yanit: p.reason }),
    `${t(lang, 'Ödemeyi her {saat} saatte bir tekrar deneyeceğiz.', { saat: p.retryHours })} ${until}`,
    t(lang, 'Abonelik sayfasından kartı değiştirebilir ya da ödemeyi hemen tekrar deneyebilirsiniz.'),
  ];
  const text = [hello(lang, p.name), ...lines, t(lang, 'Abonelik sayfası: {link}', { link: p.link })].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: t(lang, 'Kartı değiştirmek ya da tekrar denemek için abonelik sayfasını açın.'),
    body: para(hello(lang, p.name)) + lines.map(para).join('') + button(p.link, t(lang, 'Ödemeyi düzelt')),
    footer: billingFooter(lang),
    lang,
  });
  return { subject, text, html };
}

export function trialEndingMail(
  p: { name: string; accountName: string; trialEndsAt: Date; daysLeft: number; link: string },
  lang: Lang = 'tr',
): RenderedMail {
  const subject = p.daysLeft <= 1 ? t(lang, 'Deneme süreniz yarın bitiyor') : t(lang, 'Deneme süreniz {gun} gün içinde bitiyor', { gun: p.daysLeft });
  const date = formatDate(p.trialEndsAt, undefined, lang);
  const lines = [
    t(lang, '{hesap} hesabının deneme süresi {tarih} tarihinde bitiyor.', { hesap: p.accountName, tarih: date }),
    t(lang, 'Deneme bitince hesap salt okunur olur: verileriniz silinmez, ama yeni kayıt ve değişiklik yapılamaz.'),
    t(lang, 'Şimdi abone olursanız ücretli dönem deneme bitince başlar; kalan deneme günlerini kaybetmezsiniz.'),
  ];
  const text = [hello(lang, p.name), ...lines, t(lang, 'Abone olmak için: {link}', { link: p.link })].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: t(lang, 'Deneme {tarih} tarihinde bitiyor.', { tarih: date }),
    body: para(hello(lang, p.name)) + lines.map(para).join('') + button(p.link, t(lang, 'Abone ol')),
    footer: billingFooter(lang),
    lang,
  });
  return { subject, text, html };
}

/** `accessEndedReason`'ın metni alıcının dilinde (Türkçede kendisi). */
function endedReason(reason: AccessEndedData['reason'], lang: Lang): string {
  if (lang === 'tr') return accessEndedReason(reason);
  switch (reason) {
    case 'TRIAL_ENDED':
      return t(lang, 'Deneme süreniz bitti.');
    case 'CANCELED':
      return t(lang, 'İptal ettiğiniz aboneliğin dönemi bitti.');
    case 'PAYMENT_FAILED':
      return t(lang, 'Abonelik ödemesi alınamadı ve ek süre bitti.');
    default:
      return t(lang, 'Abonelik süreniz bitti.');
  }
}

export function accessEndedMail(
  p: { name: string; accountName: string; reason: AccessEndedData['reason']; link: string },
  lang: Lang = 'tr',
): RenderedMail {
  const subject = t(lang, 'Hesabınız salt okunur oldu');
  const lines = [
    `${endedReason(p.reason, lang)} ${t(lang, '{hesap} hesabı artık salt okunur: verileri görebilirsiniz, ama yeni kayıt ve değişiklik yapılamaz.', { hesap: p.accountName })}`,
    t(lang, 'Verileriniz silinmedi. Abone olduğunuzda hesap kaldığı yerden açılır.'),
  ];
  const text = [hello(lang, p.name), ...lines, t(lang, 'Abonelik sayfası: {link}', { link: p.link })].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: t(lang, 'Verileriniz duruyor; abone olunca hesap yeniden açılır.'),
    body:
      para(hello(lang, p.name)) +
      lines.map(para).join('') +
      button(p.link, p.reason === 'PAYMENT_FAILED' ? t(lang, 'Ödemeyi düzelt') : t(lang, 'Abone ol')),
    footer: billingFooter(lang),
    lang,
  });
  return { subject, text, html };
}

export function cardExpiringMail(
  p: { name: string; accountName: string; label: string | null; expiresAt: Date; link: string; final?: boolean },
  lang: Lang = 'tr',
): RenderedMail {
  const subject = p.final
    ? t(lang, 'Son hatırlatma: kayıtlı kartınızın süresi bu hafta doluyor')
    : t(lang, 'Kayıtlı kartınızın süresi doluyor');
  const v = { hesap: p.accountName, kart: p.label ?? '', tarih: monthYear(p.expiresAt.toISOString()) };
  const lines = [
    p.label
      ? t(lang, '{hesap} aboneliği için kayıtlı kartınızın ({kart}) son kullanma tarihi {tarih}.', v)
      : t(lang, '{hesap} aboneliği için kayıtlı kartınızın son kullanma tarihi {tarih}.', v),
    t(lang, 'Süresi dolan karttan yenileme ödemesi alınamaz. Aksamaması için abonelik sayfasından kartı değiştirebilirsiniz.'),
  ];
  const text = [hello(lang, p.name), ...lines, t(lang, 'Kartı değiştirmek için: {link}', { link: p.link })].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: t(lang, 'Yenilemenin aksamaması için kartı değiştirebilirsiniz.'),
    body: para(hello(lang, p.name)) + lines.map(para).join('') + button(p.link, t(lang, 'Kartı değiştir')),
    footer: billingFooter(lang),
    lang,
  });
  return { subject, text, html };
}
