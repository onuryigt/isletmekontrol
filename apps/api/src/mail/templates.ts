/**
 * Türkçe e-posta şablonları (saf mantık). Her şablon konu, düz metin ve
 * HTML döndürür. HTML basit tutuldu (tek sütun, satır içi stil) ki
 * yaygın e-posta istemcilerinde aynı görünsün. Kullanıcıdan gelen her metin
 * HTML'e kaçırılarak yazılır.
 */
import { appName, appUrl } from './mail';

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Uygulama içi yolu (ör. /panel?gun=...) tam adrese çevirir; zaten tam adresse aynen döner. */
export function absoluteLink(link: string | null | undefined, base = appUrl()): string | null {
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return link;
  return `${base}${link.startsWith('/') ? '' : '/'}${link}`;
}

export function button(href: string, label: string): string {
  return (
    `<p style="margin:24px 0"><a href="${escapeHtml(href)}" ` +
    `style="background:#3f51b5;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block;font-weight:600">` +
    `${escapeHtml(label)}</a></p>`
  );
}

export function para(text: string): string {
  return `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
}

export function layout(opts: { heading: string; preheader: string; body: string; footer: string }): string {
  const name = escapeHtml(appName());
  return [
    '<!doctype html>',
    '<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(opts.heading)}</title></head>`,
    '<body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2933">',
    `<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(opts.preheader)}</span>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 0"><tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;padding:28px">',
    `<tr><td style="font-size:13px;color:#6b7280;padding-bottom:12px">${name}</td></tr>`,
    `<tr><td><h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(opts.heading)}</h1>${opts.body}</td></tr>`,
    `<tr><td style="font-size:12px;color:#6b7280;padding-top:20px;border-top:1px solid #e5e7eb">${escapeHtml(opts.footer)}</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('');
}

const AUTO_FOOTER = 'Bu e-posta otomatik gönderildi; yanıtlamanıza gerek yok.';
const NOTIFY_FOOTER = 'Hangi bildirimlerin e-postayla geleceğini uygulamada zil simgesindeki Bildirim ayarlarından değiştirebilirsiniz.';

export function passwordResetMail(p: { name: string; link: string }): RenderedMail {
  const subject = 'Parola sıfırlama';
  const text =
    `Merhaba ${p.name},\n\n` +
    `Parolanızı sıfırlamak için bu bağlantıyı açın (1 saat geçerli):\n${p.link}\n\n` +
    'Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; parolanız değişmez.';
  const html = layout({
    heading: subject,
    preheader: 'Parolanızı sıfırlamak için bağlantı (1 saat geçerli).',
    body:
      para(`Merhaba ${p.name},`) +
      para('Parolanızı sıfırlamak için aşağıdaki düğmeye basın. Bağlantı 1 saat geçerlidir ve bir kez kullanılabilir.') +
      button(p.link, 'Parolamı sıfırla') +
      para('Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; parolanız değişmez.'),
    footer: AUTO_FOOTER,
  });
  return { subject, text, html };
}

export function emailVerificationMail(p: { name: string; code: string; link: string; minutes: number }): RenderedMail {
  const subject = `E-posta doğrulama kodunuz: ${p.code}`;
  const text =
    `Merhaba ${p.name},\n\n` +
    `${appName()} hesabınızdaki e-posta adresini doğrulamak için kodunuz: ${p.code}\n\n` +
    `Kodu uygulamadaki doğrulama alanına yazın ya da bu bağlantıyı açın (${p.minutes} dakika geçerli):\n${p.link}\n\n` +
    'Bu kaydı siz yapmadıysanız bu e-postayı yok sayabilirsiniz.';
  const html = layout({
    heading: 'E-posta adresinizi doğrulayın',
    preheader: `Doğrulama kodunuz ${p.code} (${p.minutes} dakika geçerli).`,
    body:
      para(`Merhaba ${p.name},`) +
      para('E-posta adresinizi doğrulamak için bu kodu uygulamaya yazın:') +
      `<p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:8px 0 16px">${escapeHtml(p.code)}</p>` +
      para('Ya da aşağıdaki düğmeye basın:') +
      button(p.link, 'E-postamı doğrula') +
      para(`Kod ve bağlantı ${p.minutes} dakika geçerlidir ve bir kez kullanılabilir. Bu kaydı siz yapmadıysanız bu e-postayı yok sayabilirsiniz.`),
    footer: AUTO_FOOTER,
  });
  return { subject, text, html };
}

export function formatDate(d: Date, timeZone = 'Europe/Istanbul'): string {
  return new Intl.DateTimeFormat('tr-TR', { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

export function invitationMail(p: { accountName: string; inviterName: string | null; roleName: string; link: string; expiresAt: Date }): RenderedMail {
  const who = p.inviterName ? `${p.inviterName}, sizi` : 'Sizi';
  const subject = `${p.accountName} hesabına davet edildiniz`;
  const until = formatDate(p.expiresAt);
  const text =
    'Merhaba,\n\n' +
    `${who} ${appName()} üzerinde ${p.accountName} hesabına "${p.roleName}" rolüyle davet etti.\n\n` +
    `Daveti kabul etmek için bu bağlantıyı açın (${until} tarihine kadar geçerli):\n${p.link}\n\n` +
    'Bu kişiyi tanımıyorsanız bu e-postayı yok sayabilirsiniz.';
  const html = layout({
    heading: subject,
    preheader: `${p.accountName} hesabına davet`,
    body:
      para('Merhaba,') +
      para(`${who} ${p.accountName} hesabına "${p.roleName}" rolüyle davet etti.`) +
      button(p.link, 'Daveti kabul et') +
      para(`Davet ${until} tarihine kadar geçerlidir. Bu kişiyi tanımıyorsanız bu e-postayı yok sayabilirsiniz.`),
    footer: AUTO_FOOTER,
  });
  return { subject, text, html };
}

export interface MailNotificationItem {
  title: string;
  body: string | null;
  /** Uygulama içi yol ya da tam adres. */
  link: string | null;
  createdAt?: Date;
}

export function notificationMail(p: { name: string; item: MailNotificationItem }): RenderedMail {
  const link = absoluteLink(p.item.link) ?? appUrl();
  const subject = p.item.title;
  const text = [`Merhaba ${p.name},`, '', p.item.title, p.item.body ?? '', '', `Ayrıntılar: ${link}`, '', NOTIFY_FOOTER]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n');
  const html = layout({
    heading: p.item.title,
    preheader: p.item.body ?? p.item.title,
    body: para(`Merhaba ${p.name},`) + (p.item.body ? para(p.item.body) : '') + button(link, 'Uygulamada aç'),
    footer: NOTIFY_FOOTER,
  });
  return { subject, text, html };
}

function formatTime(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(d);
}

/** Sessiz saatlerde biriken bildirimlerin özeti. */
export function digestMail(p: { name: string; items: MailNotificationItem[]; timeZone?: string }): RenderedMail {
  const tz = p.timeZone ?? 'Europe/Istanbul';
  const n = p.items.length;
  const subject = n === 1 ? p.items[0].title : `Sessiz saatlerde ${n} bildirim geldi`;
  const lines = p.items.map((i) => {
    const at = i.createdAt ? `${formatTime(i.createdAt, tz)} · ` : '';
    return `- ${at}${i.title}${i.body ? `\n  ${i.body}` : ''}`;
  });
  const text = [`Merhaba ${p.name},`, '', `Sessiz saatlerinizde ${n} bildirim geldi:`, '', ...lines, '', `Uygulamada görmek için: ${appUrl()}`, '', NOTIFY_FOOTER].join(
    '\n',
  );
  const rows = p.items
    .map((i) => {
      const link = absoluteLink(i.link);
      const title = link
        ? `<a href="${escapeHtml(link)}" style="color:#3f51b5;text-decoration:none;font-weight:600">${escapeHtml(i.title)}</a>`
        : `<strong>${escapeHtml(i.title)}</strong>`;
      const at = i.createdAt ? `<span style="color:#6b7280;font-size:12px">${escapeHtml(formatTime(i.createdAt, tz))}</span><br>` : '';
      const body = i.body ? `<br><span style="font-size:14px">${escapeHtml(i.body)}</span>` : '';
      return `<tr><td style="padding:10px 0;border-bottom:1px solid #e5e7eb">${at}${title}${body}</td></tr>`;
    })
    .join('');
  const html = layout({
    heading: subject,
    preheader: `Sessiz saatlerinizde ${n} bildirim geldi.`,
    body:
      para(`Merhaba ${p.name},`) +
      para(`Sessiz saatlerinizde ${n} bildirim geldi:`) +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>` +
      button(appUrl(), 'Uygulamayı aç'),
    footer: NOTIFY_FOOTER,
  });
  return { subject, text, html };
}
