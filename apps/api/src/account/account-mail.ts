/** Hesap güvenliği e-postaları (54. aşama). Kullanıcıdan gelen metin kaçırılarak yazılır. */
import { appName } from '../mail/mail';
import { button, layout, para, type RenderedMail } from '../mail/templates';

const FOOTER = 'Bu e-posta hesabınızın güvenliği için otomatik gönderildi.';
const NOT_YOU = 'Bu değişikliği siz yapmadıysanız hemen parolanızı sıfırlayın ve hesap sahibinize ya da destek ekibine haber verin.';

export function emailChangeConfirmMail(p: { name: string; newEmail: string; link: string; hours: number }): RenderedMail {
  const subject = 'Yeni e-posta adresinizi onaylayın';
  const intro = `${appName()} hesabınızın e-posta adresini ${p.newEmail} olarak değiştirmek istediniz.`;
  const text = `Merhaba ${p.name},\n\n${intro}\nOnaylamak için bu bağlantıyı açın (${p.hours} saat geçerli):\n${p.link}\n\nOnaylayana kadar eski adresiniz geçerli kalır. Bu isteği siz yapmadıysanız bu e-postayı yok sayın.`;
  const html = layout({
    heading: subject,
    preheader: 'E-posta değişikliğini onaylamak için bağlantı.',
    body:
      para(`Merhaba ${p.name},`) +
      para(intro) +
      button(p.link, 'Adresimi onayla') +
      para(`Bağlantı ${p.hours} saat geçerlidir ve bir kez kullanılabilir. Onaylayana kadar eski adresiniz geçerli kalır.`) +
      para('Bu isteği siz yapmadıysanız bu e-postayı yok sayın.'),
    footer: FOOTER,
  });
  return { subject, text, html };
}

export function emailChangeNoticeMail(p: { name: string; newEmail: string; stage: 'requested' | 'changed' }): RenderedMail {
  const subject = p.stage === 'requested' ? 'E-posta adresinizi değiştirme isteği' : 'E-posta adresiniz değişti';
  const line =
    p.stage === 'requested'
      ? `Hesabınızın e-posta adresini ${p.newEmail} olarak değiştirmek için istek yapıldı. Yeni adres onaylanana kadar bu adres geçerli kalır.`
      : `Hesabınızın e-posta adresi ${p.newEmail} olarak değişti. Bundan sonra girişte yeni adresi kullanın.`;
  const text = `Merhaba ${p.name},\n\n${line}\n\n${NOT_YOU}`;
  const html = layout({ heading: subject, preheader: line, body: para(`Merhaba ${p.name},`) + para(line) + para(NOT_YOU), footer: FOOTER });
  return { subject, text, html };
}

export function passwordChangedMail(p: { name: string; when: string }): RenderedMail {
  const subject = 'Parolanız değişti';
  const line = `Hesabınızın parolası ${p.when} tarihinde değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.`;
  const text = `Merhaba ${p.name},\n\n${line}\n\n${NOT_YOU}`;
  const html = layout({ heading: subject, preheader: line, body: para(`Merhaba ${p.name},`) + para(line) + para(NOT_YOU), footer: FOOTER });
  return { subject, text, html };
}
