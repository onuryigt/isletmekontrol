/**
 * Misafire giden rezervasyon e-postası ve takvim dosyası (saf mantık). Misafirin yazdığı ad ve not metne girmez:
 * adres başkasının olabilir, serbest metin ona ileti taşımasın.
 */
import { formatHm, localClock } from '../../common/clock';
import { icsBody, icsEsc, icsTime } from '../../common/ics';
import { t, type Lang } from '../../i18n/dictionary';
import { type MailSender, sendsRealMail } from '../../mail/mail';
import { button, formatDate, layout, para, type RenderedMail } from '../../mail/templates';
import { openConnectionSecret, sealConnectionSecret } from '../../pos-hub/secret';

/** Gönderim aralığı (dakika); 0: kapalı. */
export function mailInterval(env: NodeJS.ProcessEnv = process.env): number {
  const minutes = Number(env.POS_TILL_WARN_INTERVAL_MINUTES ?? 0);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}
/** E-posta gerçekten gidebiliyor mu: gönderici kurulu ve zamanlayıcı açık. Testte bellekteki kutu da sayılır. */
export const canMail = (sender: MailSender, env: NodeJS.ProcessEnv = process.env) => (sendsRealMail(sender) && mailInterval(env) > 0) || sender.driver === 'memory';
const context = (reservationId: string) => `pos-reservation-mail:${reservationId}`;
export const sealEmail = (reservationId: string, email: string) => sealConnectionSecret(context(reservationId), email);
export const openEmail = (reservationId: string, sealed: string) => openConnectionSecret<string>(context(reservationId), sealed);

export type MailKind = 'CONFIRMED' | 'CHANGED' | 'REJECTED' | 'CANCELLED' | 'REMINDER';
export interface MailState { status: string; startsAt: Date; partySize: number }
const DAY = 86_400_000;

/** Haberi verilen durum; `pos_reservation_mail_due` işlevindeki anahtarla aynı biçimdedir. */
export const stateKey = (r: MailState) => `${r.status}|${r.startsAt.toISOString().slice(0, 16)}|${r.partySize}`;

/** Bu kayıt için şimdi gidecek e-posta. */
export function mailDue(r: MailState, m: { sentKey: string | null; remindedFor: Date | null }, now: Date): MailKind | null {
  if (r.startsAt <= now) return null;
  if (stateKey(r) !== m.sentKey) {
    if (r.status === 'CONFIRMED') return m.sentKey?.startsWith('CONFIRMED|') ? 'CHANGED' : 'CONFIRMED';
    if (r.status === 'REJECTED' || r.status === 'CANCELLED') return r.status;
    return null;
  }
  return r.status === 'CONFIRMED' && soon(r.startsAt, now) && +(m.remindedFor ?? 0) !== +r.startsAt ? 'REMINDER' : null;
}
/** Hatırlatma zamanı geldi mi. Onay bu kadar yakınken gittiyse hatırlatma sayılır. */
export const soon = (startsAt: Date, now: Date) => +startsAt - +now <= DAY;

export interface Visit {
  id: string;
  version: number;
  place: string;
  address: string | null;
  phone: string | null;
  timezone: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  /** Misafirin isteğini gördüğü ve iptal ettiği sayfa. */
  url: string;
  /** Yeni rezervasyon sayfası. */
  pageUrl: string;
}

const SUBJECT: Record<MailKind, (lang: Lang, p: { isletme: string }) => string> = {
  CONFIRMED: (lang, p) => t(lang, 'Rezervasyonunuz onaylandı: {isletme}', p),
  CHANGED: (lang, p) => t(lang, 'Rezervasyonunuz değişti: {isletme}', p),
  REJECTED: (lang, p) => t(lang, 'Rezervasyonunuz alınamadı: {isletme}', p),
  CANCELLED: (lang, p) => t(lang, 'Rezervasyonunuz iptal edildi: {isletme}', p),
  REMINDER: (lang, p) => t(lang, 'Hatırlatma: {isletme} rezervasyonunuz', p),
};
const INTRO: Record<MailKind, (lang: Lang) => string> = {
  CONFIRMED: (lang) => t(lang, 'Rezervasyonunuz onaylandı, sizi bekliyoruz.'),
  CHANGED: (lang) => t(lang, 'Rezervasyonunuzun güncel hâli aşağıda.'),
  REJECTED: (lang) => t(lang, 'İşletme bu saat için rezervasyon alamadı. Başka bir gün ya da saat seçebilirsiniz.'),
  CANCELLED: (lang) => t(lang, 'İşletme rezervasyonunuzu iptal etti. Sorunuz varsa işletmeyi arayın.'),
  REMINDER: (lang) => t(lang, 'Rezervasyonunuza bir günden az kaldı. Gelemeyecekseniz lütfen iptal edin.'),
};

export function reservationMail(kind: MailKind, v: Visit, lang: Lang): RenderedMail {
  const live = kind !== 'REJECTED' && kind !== 'CANCELLED';
  const subject = SUBJECT[kind](lang, { isletme: v.place });
  const intro = INTRO[kind](lang);
  const details = [
    `${formatDate(v.startsAt, v.timezone, lang)}, ${formatHm(localClock(v.startsAt, v.timezone).minute)}`,
    t(lang, '{n} kişi', { n: v.partySize }),
    v.address && t(lang, 'Adres: {adres}', { adres: v.address }),
    v.phone && t(lang, 'Telefon: {telefon}', { telefon: v.phone }),
  ].filter(Boolean).join('\n');
  const link = live ? { url: v.url, label: t(lang, 'Rezervasyonu gör ya da iptal et') } : { url: v.pageUrl, label: t(lang, 'Yeni rezervasyon iste') };
  const footer = t(lang, 'Bu e-postayı rezervasyon isterken adresinizi yazdığınız için aldınız. Adresiniz ziyaretten bir gün sonra silinir.');
  return {
    subject,
    text: `${intro}\n\n${v.place}\n${details}\n\n${link.label}:\n${link.url}\n\n${footer}`,
    html: layout({ heading: subject, preheader: intro, body: para(intro) + para(`${v.place}\n${details}`) + button(link.url, link.label), footer, lang }),
  };
}

/** Takvime eklenen kayıt; aynı kimlikle gelen yeni sürüm eskisini günceller. Üç saat önce uyarır. */
export function reservationIcs(v: Visit, now: Date, lang: Lang): string {
  const title = t(lang, 'Rezervasyon: {isletme}', { isletme: v.place });
  return icsBody([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//roofpos//rezervasyon//TR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${v.id}@rezervasyon`, `DTSTAMP:${icsTime(now)}`, `SEQUENCE:${v.version}`,
    `DTSTART:${icsTime(v.startsAt)}`, `DTEND:${icsTime(v.endsAt)}`, `SUMMARY:${icsEsc(title)}`,
    ...(v.address ? [`LOCATION:${icsEsc(v.address)}`] : []),
    `DESCRIPTION:${icsEsc([t(lang, '{n} kişi', { n: v.partySize }), v.phone && t(lang, 'Telefon: {telefon}', { telefon: v.phone }), v.url].filter(Boolean).join('\n'))}`,
    'STATUS:CONFIRMED', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, 'TRIGGER:-PT3H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
  ]);
}
