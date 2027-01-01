/**
 * E-posta şablonları (saf mantık). Her şablon konu, düz metin ve HTML
 * döndürür. Metinler sözlükten (`t`) gelir; son parametre alıcının dilidir
 * (varsayılan Türkçe: çıktı eskisiyle bayt bayt aynı). HTML basit tutuldu (tek sütun, satır içi stil) ki
 * yaygın e-posta istemcilerinde aynı görünsün. Kullanıcıdan gelen her metin
 * HTML'e kaçırılarak yazılır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { appName, appUrl } from './mail';

/** Tarih/sayı biçimi için dilin yerel ayarı (web'deki eşlemeyle aynı). */
export const MAIL_LOCALE: Record<Lang, string> = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU', ar: 'ar', nl: 'nl-NL', uz: 'uz-Latn-UZ', pl: 'pl-PL', ro: 'ro-RO', sr: 'sr-Latn-RS' };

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
    `style="background:#ffc233;color:#16262c;text-decoration:none;padding:12px 20px;border-radius:12px;display:inline-block;font-weight:600">` +
    `${escapeHtml(label)}</a></p>`
  );
}

export function para(text: string): string {
  return `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
}

export function layout(opts: { heading: string; preheader: string; body: string; footer: string; lang?: Lang }): string {
  const name = escapeHtml(appName());
  const lang = opts.lang ?? 'tr';
  // Görsel kapalıysa ürün adı yazıyla kalır.
  const mark = `<img src="${escapeHtml(absoluteLink('/icons/eposta-isaret.png')!)}" width="24" height="24" alt="" style="vertical-align:middle;margin-inline-end:8px">`;
  return [
    '<!doctype html>',
    `<html lang="${lang}"${lang === 'ar' ? ' dir="rtl"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`,
    `<title>${escapeHtml(opts.heading)}</title></head>`,
    '<body style="margin:0;padding:0;background:#efeeea;font-family:Arial,Helvetica,sans-serif;color:#16262c">',
    `<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(opts.preheader)}</span>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#efeeea;padding:24px 0"><tr><td align="center">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:28px">',
    `<tr><td style="font-size:15px;font-weight:600;color:#16262c;padding-bottom:16px">${mark}${name}</td></tr>`,
    `<tr><td><h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(opts.heading)}</h1>${opts.body}</td></tr>`,
    `<tr><td style="font-size:13px;color:#596468;padding-top:20px;border-top:1px solid #dcdbd5">${escapeHtml(opts.footer)}</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('');
}

/** "Merhaba Ayşe," */
export const hello = (lang: Lang, name: string) => t(lang, 'Merhaba {ad},', { ad: name });

export const autoFooter = (lang: Lang) => t(lang, 'Bu e-posta otomatik gönderildi; yanıtlamanıza gerek yok.');
const notifyFooter = (lang: Lang) =>
  t(lang, 'Hangi bildirimlerin e-postayla geleceğini uygulamada zil simgesindeki Bildirim ayarlarından değiştirebilirsiniz.');

export function passwordResetMail(p: { name: string; link: string }, lang: Lang = 'tr'): RenderedMail {
  const subject = t(lang, 'Parola sıfırlama');
  const ignore = t(lang, 'Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; parolanız değişmez.');
  const text = `${hello(lang, p.name)}\n\n` + `${t(lang, 'Parolanızı sıfırlamak için bu bağlantıyı açın (1 saat geçerli):')}\n${p.link}\n\n` + ignore;
  const html = layout({
    heading: subject,
    preheader: t(lang, 'Parolanızı sıfırlamak için bağlantı (1 saat geçerli).'),
    body:
      para(hello(lang, p.name)) +
      para(t(lang, 'Parolanızı sıfırlamak için aşağıdaki düğmeye basın. Bağlantı 1 saat geçerlidir ve bir kez kullanılabilir.')) +
      button(p.link, t(lang, 'Parolamı sıfırla')) +
      para(ignore),
    footer: autoFooter(lang),
    lang,
  });
  return { subject, text, html };
}

export function emailVerificationMail(p: { name: string; code: string; link: string; minutes: number }, lang: Lang = 'tr'): RenderedMail {
  const subject = t(lang, 'E-posta doğrulama kodunuz: {kod}', { kod: p.code });
  const text =
    `${hello(lang, p.name)}\n\n` +
    `${t(lang, '{uygulama} hesabınızdaki e-posta adresini doğrulamak için kodunuz: {kod}', { uygulama: appName(), kod: p.code })}\n\n` +
    `${t(lang, 'Kodu uygulamadaki doğrulama alanına yazın ya da bu bağlantıyı açın ({dakika} dakika geçerli):', { dakika: p.minutes })}\n${p.link}\n\n` +
    t(lang, 'Bu kaydı siz yapmadıysanız bu e-postayı yok sayabilirsiniz.');
  const html = layout({
    heading: t(lang, 'E-posta adresinizi doğrulayın'),
    preheader: t(lang, 'Doğrulama kodunuz {kod} ({dakika} dakika geçerli).', { kod: p.code, dakika: p.minutes }),
    body:
      para(hello(lang, p.name)) +
      para(t(lang, 'E-posta adresinizi doğrulamak için bu kodu uygulamaya yazın:')) +
      `<p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:8px 0 16px">${escapeHtml(p.code)}</p>` +
      para(t(lang, 'Ya da aşağıdaki düğmeye basın:')) +
      button(p.link, t(lang, 'E-postamı doğrula')) +
      para(
        t(lang, 'Kod ve bağlantı {dakika} dakika geçerlidir ve bir kez kullanılabilir. Bu kaydı siz yapmadıysanız bu e-postayı yok sayabilirsiniz.', {
          dakika: p.minutes,
        }),
      ),
    footer: autoFooter(lang),
    lang,
  });
  return { subject, text, html };
}

export function formatDate(d: Date, timeZone = 'Europe/Istanbul', lang: Lang = 'tr'): string {
  return new Intl.DateTimeFormat(MAIL_LOCALE[lang] ?? 'tr-TR', { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

export function invitationMail(
  p: { accountName: string; inviterName: string | null; roleName: string; link: string; expiresAt: Date },
  lang: Lang = 'tr',
): RenderedMail {
  const subject = t(lang, '{hesap} hesabına davet edildiniz', { hesap: p.accountName });
  const until = formatDate(p.expiresAt, undefined, lang);
  const v = { davetci: p.inviterName ?? '', uygulama: appName(), hesap: p.accountName, rol: p.roleName };
  const invitedVia = p.inviterName
    ? t(lang, '{davetci}, sizi {uygulama} üzerinde {hesap} hesabına "{rol}" rolüyle davet etti.', v)
    : t(lang, 'Sizi {uygulama} üzerinde {hesap} hesabına "{rol}" rolüyle davet etti.', v);
  const invited = p.inviterName
    ? t(lang, '{davetci}, sizi {hesap} hesabına "{rol}" rolüyle davet etti.', v)
    : t(lang, 'Sizi {hesap} hesabına "{rol}" rolüyle davet etti.', v);
  const text =
    `${t(lang, 'Merhaba,')}\n\n` +
    `${invitedVia}\n\n` +
    `${t(lang, 'Daveti kabul etmek için bu bağlantıyı açın ({tarih} tarihine kadar geçerli):', { tarih: until })}\n${p.link}\n\n` +
    t(lang, 'Bu kişiyi tanımıyorsanız bu e-postayı yok sayabilirsiniz.');
  const html = layout({
    heading: subject,
    preheader: t(lang, '{hesap} hesabına davet', { hesap: p.accountName }),
    body:
      para(t(lang, 'Merhaba,')) +
      para(invited) +
      button(p.link, t(lang, 'Daveti kabul et')) +
      para(t(lang, 'Davet {tarih} tarihine kadar geçerlidir. Bu kişiyi tanımıyorsanız bu e-postayı yok sayabilirsiniz.', { tarih: until })),
    footer: autoFooter(lang),
    lang,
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

export function notificationMail(p: { name: string; item: MailNotificationItem }, lang: Lang = 'tr'): RenderedMail {
  const link = absoluteLink(p.item.link) ?? appUrl();
  const subject = p.item.title;
  const footer = notifyFooter(lang);
  const text = [hello(lang, p.name), '', p.item.title, p.item.body ?? '', '', t(lang, 'Ayrıntılar: {link}', { link }), '', footer]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n');
  const html = layout({
    heading: p.item.title,
    preheader: p.item.body ?? p.item.title,
    body: para(hello(lang, p.name)) + (p.item.body ? para(p.item.body) : '') + button(link, t(lang, 'Uygulamada aç')),
    footer,
    lang,
  });
  return { subject, text, html };
}

function formatTime(d: Date, timeZone: string, lang: Lang = 'tr'): string {
  return new Intl.DateTimeFormat(MAIL_LOCALE[lang] ?? 'tr-TR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(d);
}

/** Sessiz saatlerde biriken bildirimlerin özeti. */
export function digestMail(p: { name: string; items: MailNotificationItem[]; timeZone?: string }, lang: Lang = 'tr'): RenderedMail {
  const tz = p.timeZone ?? 'Europe/Istanbul';
  const n = p.items.length;
  const subject = n === 1 ? p.items[0].title : t(lang, 'Sessiz saatlerde {sayi} bildirim geldi', { sayi: n });
  const intro = t(lang, 'Sessiz saatlerinizde {sayi} bildirim geldi:', { sayi: n });
  const footer = notifyFooter(lang);
  const lines = p.items.map((i) => {
    const at = i.createdAt ? `${formatTime(i.createdAt, tz, lang)} · ` : '';
    return `- ${at}${i.title}${i.body ? `\n  ${i.body.replace(/\r?\n/g, '\n  ')}` : ''}`;
  });
  const text = [hello(lang, p.name), '', intro, '', ...lines, '', t(lang, 'Uygulamada görmek için: {link}', { link: appUrl() }), '', footer].join('\n');
  const rows = p.items
    .map((i) => {
      const link = absoluteLink(i.link);
      const title = link
        ? `<a href="${escapeHtml(link)}" style="color:#16262c;text-decoration:underline;font-weight:600">${escapeHtml(i.title)}</a>`
        : `<strong>${escapeHtml(i.title)}</strong>`;
      const at = i.createdAt ? `<span style="color:#596468;font-size:12px">${escapeHtml(formatTime(i.createdAt, tz, lang))}</span><br>` : '';
      const body = i.body ? `<br><span style="font-size:14px">${escapeHtml(i.body).replace(/\r?\n/g, '<br>')}</span>` : '';
      return `<tr><td style="padding:10px 0;border-bottom:1px solid #dcdbd5">${at}${title}${body}</td></tr>`;
    })
    .join('');
  const html = layout({
    heading: subject,
    preheader: t(lang, 'Sessiz saatlerinizde {sayi} bildirim geldi.', { sayi: n }),
    body:
      para(hello(lang, p.name)) +
      para(intro) +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>` +
      button(appUrl(), t(lang, 'Uygulamayı aç')),
    footer,
    lang,
  });
  return { subject, text, html };
}
