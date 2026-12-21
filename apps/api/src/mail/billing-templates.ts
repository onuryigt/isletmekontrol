/**
 * Abonelik e-postaları (saf mantık): makbuz, ödeme alınamadı, deneme
 * bitiyor, hesap salt okunur oldu, kartın süresi doluyor. Hepsi düz metin
 * ve HTML. Bunlar işlem e-postasıdır: bildirim ayarlarından kapatılamaz.
 */
import { accessEndedReason, AccessEndedData, monthYear } from '../billing/notices';
import { appName } from './mail';
import { button, escapeHtml, formatDate, layout, para, RenderedMail } from './templates';

const BILLING_FOOTER = 'Bu e-postayı hesabınızın aboneliğiyle ilgili olduğu için alıyorsunuz. Sorularınız için bu e-postayı yanıtlayabilirsiniz.';

/** 118800 → "1.188,00 TL". */
export function formatTl(kurus: number): string {
  return `${new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kurus / 100)} TL`;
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

function invoiceLine(i: ReceiptInvoice): string {
  if (i.status === 'ISSUED') {
    const type = i.documentType === 'E_FATURA' ? 'e-Fatura' : 'e-Arşiv fatura';
    return i.documentType === 'E_FATURA'
      ? `${type} kesildi: ${i.number}. Fatura GİB üzerinden şirketinizin e-Fatura kutusuna gönderildi.`
      : `${type} kesildi: ${i.number}. Faturanın kendisi fatura e-posta adresinize ayrıca gönderilir.`;
  }
  return 'Faturanız hazırlanıyor; kesilince fatura e-posta adresinize gönderilecek.';
}

export function receiptMail(p: ReceiptInput): RenderedMail {
  const subject = `${p.testMode ? '[TEST] ' : ''}Ödemeniz alındı: ${formatTl(p.totalKurus)}`;
  const rows: [string, string][] = [
    ['Hesap', p.accountName],
    ['Açıklama', p.description],
    ['Hizmet dönemi', `${formatDate(p.periodStart)} – ${formatDate(p.periodEnd)}`],
    ['Ödeme tarihi', formatDate(p.paidAt)],
    ...(p.methodLabel ? ([['Ödeme yöntemi', p.methodLabel]] as [string, string][]) : []),
    ['Tutar (KDV hariç)', formatTl(p.netKurus)],
    [`KDV (%${p.vatPercent})`, formatTl(p.taxKurus)],
    ['Toplam', formatTl(p.totalKurus)],
  ];
  const test = p.testMode ? 'Bu bir test ödemesidir; kartınızdan para çekilmedi.' : null;
  const text = [
    `Merhaba ${p.name},`,
    '',
    `${appName()} aboneliğiniz için ödemeniz alındı. Teşekkür ederiz.`,
    ...(test ? ['', test] : []),
    '',
    rowsText(rows),
    '',
    invoiceLine(p.invoice),
    '',
    `Ödeme geçmişi ve abonelik: ${p.link}`,
    '',
    'Bu e-posta ödeme bilgilendirmesidir, fatura yerine geçmez.',
  ].join('\n');
  const html = layout({
    heading: 'Ödemeniz alındı',
    preheader: `${formatTl(p.totalKurus)} ödemeniz alındı.`,
    body:
      para(`Merhaba ${p.name},`) +
      para(`${appName()} aboneliğiniz için ödemeniz alındı. Teşekkür ederiz.`) +
      (test ? para(test) : '') +
      rowsHtml(rows) +
      para(invoiceLine(p.invoice)) +
      button(p.link, 'Aboneliği görüntüle') +
      para('Bu e-posta ödeme bilgilendirmesidir, fatura yerine geçmez.'),
    footer: BILLING_FOOTER,
  });
  return { subject, text, html };
}

export function paymentFailedMail(p: {
  name: string;
  accountName: string;
  reason: string;
  totalKurus: number;
  accessEndsAt: Date | null;
  retryHours: number;
  link: string;
}): RenderedMail {
  const subject = 'Abonelik ödemesi alınamadı';
  const until = p.accessEndsAt
    ? `${formatDate(p.accessEndsAt)} tarihine kadar ödeme alınamazsa hesap salt okunur olur: veriler görünür, değişiklik yapılamaz.`
    : 'Ödeme alınamazsa hesap salt okunur olur: veriler görünür, değişiklik yapılamaz.';
  const lines = [
    `${p.accountName} hesabının ${formatTl(p.totalKurus)} tutarındaki yenileme ödemesi kayıtlı karttan alınamadı.`,
    `Ödeme sağlayıcısının yanıtı: ${p.reason}`,
    `Ödemeyi her ${p.retryHours} saatte bir tekrar deneyeceğiz. ${until}`,
    'Abonelik sayfasından kartı değiştirebilir ya da ödemeyi hemen tekrar deneyebilirsiniz.',
  ];
  const text = [`Merhaba ${p.name},`, ...lines, `Abonelik sayfası: ${p.link}`].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: 'Kartı değiştirmek ya da tekrar denemek için abonelik sayfasını açın.',
    body: para(`Merhaba ${p.name},`) + lines.map(para).join('') + button(p.link, 'Ödemeyi düzelt'),
    footer: BILLING_FOOTER,
  });
  return { subject, text, html };
}

export function trialEndingMail(p: { name: string; accountName: string; trialEndsAt: Date; daysLeft: number; link: string }): RenderedMail {
  const subject = p.daysLeft <= 1 ? 'Deneme süreniz yarın bitiyor' : `Deneme süreniz ${p.daysLeft} gün içinde bitiyor`;
  const lines = [
    `${p.accountName} hesabının deneme süresi ${formatDate(p.trialEndsAt)} tarihinde bitiyor.`,
    'Deneme bitince hesap salt okunur olur: verileriniz silinmez, ama yeni kayıt ve değişiklik yapılamaz.',
    'Şimdi abone olursanız ücretli dönem deneme bitince başlar; kalan deneme günlerini kaybetmezsiniz.',
  ];
  const text = [`Merhaba ${p.name},`, ...lines, `Abone olmak için: ${p.link}`].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: `Deneme ${formatDate(p.trialEndsAt)} tarihinde bitiyor.`,
    body: para(`Merhaba ${p.name},`) + lines.map(para).join('') + button(p.link, 'Abone ol'),
    footer: BILLING_FOOTER,
  });
  return { subject, text, html };
}

export function accessEndedMail(p: { name: string; accountName: string; reason: AccessEndedData['reason']; link: string }): RenderedMail {
  const subject = 'Hesabınız salt okunur oldu';
  const lines = [
    `${accessEndedReason(p.reason)} ${p.accountName} hesabı artık salt okunur: verileri görebilirsiniz, ama yeni kayıt ve değişiklik yapılamaz.`,
    'Verileriniz silinmedi. Abone olduğunuzda hesap kaldığı yerden açılır.',
  ];
  const text = [`Merhaba ${p.name},`, ...lines, `Abonelik sayfası: ${p.link}`].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: 'Verileriniz duruyor; abone olunca hesap yeniden açılır.',
    body: para(`Merhaba ${p.name},`) + lines.map(para).join('') + button(p.link, p.reason === 'PAYMENT_FAILED' ? 'Ödemeyi düzelt' : 'Abone ol'),
    footer: BILLING_FOOTER,
  });
  return { subject, text, html };
}

export function cardExpiringMail(p: { name: string; accountName: string; label: string | null; expiresAt: Date; link: string; final?: boolean }): RenderedMail {
  const subject = p.final ? 'Son hatırlatma: kayıtlı kartınızın süresi bu hafta doluyor' : 'Kayıtlı kartınızın süresi doluyor';
  const card = p.label ? `(${p.label}) ` : '';
  const lines = [
    `${p.accountName} aboneliği için kayıtlı kartınızın ${card}son kullanma tarihi ${monthYear(p.expiresAt.toISOString())}.`,
    'Süresi dolan karttan yenileme ödemesi alınamaz. Aksamaması için abonelik sayfasından kartı değiştirebilirsiniz.',
  ];
  const text = [`Merhaba ${p.name},`, ...lines, `Kartı değiştirmek için: ${p.link}`].join('\n\n');
  const html = layout({
    heading: subject,
    preheader: 'Yenilemenin aksamaması için kartı değiştirebilirsiniz.',
    body: para(`Merhaba ${p.name},`) + lines.map(para).join('') + button(p.link, 'Kartı değiştir'),
    footer: BILLING_FOOTER,
  });
  return { subject, text, html };
}
