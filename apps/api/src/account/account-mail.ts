/**
 * Hesap güvenliği e-postaları (54. aşama). Kullanıcıdan gelen metin kaçırılarak
 * yazılır. Son parametre alıcının dilidir (varsayılan Türkçe).
 */
import { t, type Lang } from '../i18n/dictionary';
import { appName } from '../mail/mail';
import { button, hello, layout, para, type RenderedMail } from '../mail/templates';

const footer = (lang: Lang) => t(lang, 'Bu e-posta hesabınızın güvenliği için otomatik gönderildi.');
const notYou = (lang: Lang) =>
  t(lang, 'Bu değişikliği siz yapmadıysanız hemen parolanızı sıfırlayın ve hesap sahibinize ya da destek ekibine haber verin.');

export function emailChangeConfirmMail(p: { name: string; newEmail: string; link: string; hours: number }, lang: Lang = 'tr'): RenderedMail {
  const subject = t(lang, 'Yeni e-posta adresinizi onaylayın');
  const intro = t(lang, '{uygulama} hesabınızın e-posta adresini {eposta} olarak değiştirmek istediniz.', { uygulama: appName(), eposta: p.newEmail });
  const ignore = t(lang, 'Bu isteği siz yapmadıysanız bu e-postayı yok sayın.');
  const text =
    `${hello(lang, p.name)}\n\n${intro}\n` +
    `${t(lang, 'Onaylamak için bu bağlantıyı açın ({saat} saat geçerli):', { saat: p.hours })}\n${p.link}\n\n` +
    `${t(lang, 'Onaylayana kadar eski adresiniz geçerli kalır.')} ${ignore}`;
  const html = layout({
    heading: subject,
    preheader: t(lang, 'E-posta değişikliğini onaylamak için bağlantı.'),
    body:
      para(hello(lang, p.name)) +
      para(intro) +
      button(p.link, t(lang, 'Adresimi onayla')) +
      para(t(lang, 'Bağlantı {saat} saat geçerlidir ve bir kez kullanılabilir. Onaylayana kadar eski adresiniz geçerli kalır.', { saat: p.hours })) +
      para(ignore),
    footer: footer(lang),
    lang,
  });
  return { subject, text, html };
}

export function emailChangeNoticeMail(p: { name: string; newEmail: string; stage: 'requested' | 'changed' }, lang: Lang = 'tr'): RenderedMail {
  const subject = p.stage === 'requested' ? t(lang, 'E-posta adresinizi değiştirme isteği') : t(lang, 'E-posta adresiniz değişti');
  const line =
    p.stage === 'requested'
      ? t(lang, 'Hesabınızın e-posta adresini {eposta} olarak değiştirmek için istek yapıldı. Yeni adres onaylanana kadar bu adres geçerli kalır.', {
          eposta: p.newEmail,
        })
      : t(lang, 'Hesabınızın e-posta adresi {eposta} olarak değişti. Bundan sonra girişte yeni adresi kullanın.', { eposta: p.newEmail });
  const text = `${hello(lang, p.name)}\n\n${line}\n\n${notYou(lang)}`;
  const html = layout({ heading: subject, preheader: line, body: para(hello(lang, p.name)) + para(line) + para(notYou(lang)), footer: footer(lang), lang });
  return { subject, text, html };
}

export function passwordChangedMail(p: { name: string; when: string }, lang: Lang = 'tr'): RenderedMail {
  const subject = t(lang, 'Parolanız değişti');
  const line = t(lang, 'Hesabınızın parolası {tarih} tarihinde değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.', { tarih: p.when });
  const text = `${hello(lang, p.name)}\n\n${line}\n\n${notYou(lang)}`;
  const html = layout({ heading: subject, preheader: line, body: para(hello(lang, p.name)) + para(line) + para(notYou(lang)), footer: footer(lang), lang });
  return { subject, text, html };
}
