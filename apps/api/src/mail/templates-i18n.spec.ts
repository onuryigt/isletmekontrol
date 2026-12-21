import { readFileSync } from 'fs';
import { join } from 'path';
import { emailChangeConfirmMail, emailChangeNoticeMail, passwordChangedMail } from '../account/account-mail';
import { TRANSLATED_LANGUAGES, type Lang } from '../i18n/dictionary';
import { accessEndedMail, cardExpiringMail, formatTl, paymentFailedMail, receiptMail, trialEndingMail } from './billing-templates';
import { digestMail, emailVerificationMail, formatDate, invitationMail, notificationMail, passwordResetMail } from './templates';

/**
 * E-postalar alıcının dilinde: Türkçe çıktı dil desteğinden önceki çıktıyla
 * bayt bayt aynı (templates-i18n.tr.json eski koddan alındı), öteki altı dilde
 * konu ve gövde çevrilir, Türkçe kalıp kalmaz.
 */
const at = new Date('2026-12-18T10:00:00Z');
const items = [
  { title: 'Yeni görev', body: 'Kasa sayımı', link: '/panel/gorevler', createdAt: at },
  { title: 'Stok <az>', body: null, link: null, createdAt: at },
];

function cases(L?: Lang) {
  const a = (L ? [L] : []) as [Lang?];
  return {
    reset: passwordResetMail({ name: 'Ayşe', link: 'https://ornek.app/x#a' }, ...a),
    verify: emailVerificationMail({ name: 'Ayşe', code: '482913', link: 'https://ornek.app/v#x', minutes: 60 }, ...a),
    inv1: invitationMail({ accountName: 'Kahve Evi', inviterName: 'Mehmet', roleName: 'Şube Müdürü', link: 'https://ornek.app/d#t', expiresAt: at }, ...a),
    inv2: invitationMail({ accountName: 'Kahve Evi', inviterName: null, roleName: 'Kasiyer', link: 'https://ornek.app/d#t', expiresAt: at }, ...a),
    notif: notificationMail({ name: 'Ali', item: { title: 'Görev', body: 'Gövde\nikinci', link: '/panel' } }, ...a),
    notif2: notificationMail({ name: 'Ali', item: { title: 'Görev', body: null, link: null } }, ...a),
    dig1: digestMail({ name: 'Ali', items: items.slice(0, 1) }, ...a),
    dig2: digestMail({ name: 'Ali', items, timeZone: 'Europe/Berlin' }, ...a),
    rec1: receiptMail({ name: 'Ayşe', accountName: 'Deneme', description: 'Aylık', periodStart: at, periodEnd: at, netKurus: 158000, taxKurus: 31600, totalKurus: 189600, vatPercent: 20, paidAt: at, methodLabel: 'Kart •••• 4242', invoice: { status: 'ISSUED', number: 'GIB2026', documentType: 'E_FATURA' }, testMode: true, link: 'https://o.test' }, ...a),
    rec2: receiptMail({ name: 'Ayşe', accountName: 'Deneme', description: 'Aylık', periodStart: at, periodEnd: at, netKurus: 158000, taxKurus: 31600, totalKurus: 189600, vatPercent: 20, paidAt: at, methodLabel: null, invoice: { status: 'ISSUED', number: 'X1', documentType: 'E_ARSIV' }, testMode: false, link: 'https://o.test' }, ...a),
    rec3: receiptMail({ name: 'Ayşe', accountName: 'Deneme', description: 'Aylık', periodStart: at, periodEnd: at, netKurus: 1, taxKurus: 1, totalKurus: 2, vatPercent: 20, paidAt: at, methodLabel: null, invoice: { status: 'PENDING' }, testMode: false, link: 'https://o.test' }, ...a),
    fail1: paymentFailedMail({ name: 'Ayşe', accountName: 'Deneme', reason: 'Yetersiz bakiye', totalKurus: 189600, accessEndsAt: at, retryHours: 12, link: 'https://o.test' }, ...a),
    fail2: paymentFailedMail({ name: 'Ayşe', accountName: 'Deneme', reason: 'x', totalKurus: 189600, accessEndsAt: null, retryHours: 12, link: 'https://o.test' }, ...a),
    trial1: trialEndingMail({ name: 'A', accountName: 'B', trialEndsAt: at, daysLeft: 1, link: 'https://o.test' }, ...a),
    trial3: trialEndingMail({ name: 'A', accountName: 'B', trialEndsAt: at, daysLeft: 3, link: 'https://o.test' }, ...a),
    ended: (['TRIAL_ENDED', 'CANCELED', 'PAYMENT_FAILED', 'OTHER'] as never[]).map((reason) => accessEndedMail({ name: 'A', accountName: 'B', reason, link: 'https://o.test' }, ...a)),
    card1: cardExpiringMail({ name: 'A', accountName: 'B', label: 'Kart •••• 4242', expiresAt: at, link: 'https://o.test' }, ...a),
    card2: cardExpiringMail({ name: 'A', accountName: 'B', label: null, expiresAt: at, link: 'https://o.test', final: true }, ...a),
    tl: [formatTl(189600, ...a), formatDate(at, undefined, ...(a as [Lang]))],
    ac1: emailChangeConfirmMail({ name: 'A', newEmail: 'y@o.test', link: 'https://o.test', hours: 24 }, ...a),
    ac2: emailChangeNoticeMail({ name: 'A', newEmail: 'y@o.test', stage: 'requested' }, ...a),
    ac3: emailChangeNoticeMail({ name: 'A', newEmail: 'y@o.test', stage: 'changed' }, ...a),
    ac4: passwordChangedMail({ name: 'A', when: '18 Aralık 2026' }, ...a),
  };
}

type Mail = { subject: string; text: string; html: string };
const mails = (c: ReturnType<typeof cases>): [string, Mail][] =>
  Object.entries(c).flatMap(([k, v]) => (Array.isArray(v) ? v.flatMap((m, i) => (typeof m === 'string' ? [] : [[`${k}${i}`, m as Mail] as [string, Mail]])) : [[k, v as Mail]]));

/** Kalıp metinlerinde geçen, çeviride kalmaması gereken Türkçe sözcükler (girdi değerleri hariç). */
const TURKISH = ['Merhaba', 'hesabına davet', 'Parola', 'doğrulama', 'Ödemeniz', 'Deneme süreniz', 'salt okunur', 'kartınızın', 'Ayrıntılar', 'bildirim', 'adresiniz'];

describe('e-posta şablonları: alıcının dili', () => {
  const env = { APP_NAME: process.env.APP_NAME, APP_URL: process.env.APP_URL };
  beforeAll(() => {
    process.env.APP_NAME = '';
    delete process.env.APP_URL;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  it('Türkçe: dil verilmeden ve "tr" ile çıktı eskisiyle bayt bayt aynı', () => {
    const golden = JSON.parse(readFileSync(join(__dirname, 'templates-i18n.tr.json'), 'utf8'));
    expect(JSON.parse(JSON.stringify(cases()))).toEqual(golden);
    expect(JSON.parse(JSON.stringify(cases('tr')))).toEqual(golden);
  });

  it.each(TRANSLATED_LANGUAGES.map((l) => [l]))('%s: konu ve gövde çevrilir, Türkçe kalıp kalmaz', (lang) => {
    const tr = new Map(mails(cases('tr')));
    for (const [k, m] of mails(cases(lang as Lang))) {
      const old = tr.get(k)!;
      if (k !== 'notif' && k !== 'notif2' && k !== 'dig1') expect(m.subject).not.toBe(old.subject);
      expect(m.text).not.toBe(old.text);
      for (const w of TURKISH) {
        expect(m.subject).not.toContain(w);
        expect(m.text).not.toContain(w);
      }
      expect(m.html).toContain(`<html lang="${lang}"`);
      if (lang === 'ar') expect(m.html).toContain('dir="rtl"');
      else expect(m.html).not.toContain('dir="rtl"');
    }
  });

  it('örnek konular altı dilde', () => {
    const subj = (l: Lang) => passwordResetMail({ name: 'A', link: 'https://o.test' }, l).subject;
    expect(subj('en')).toMatch(/password/i);
    expect(subj('de')).toMatch(/Passwort/);
    expect(subj('fr')).toMatch(/mot de passe/i);
    expect(subj('es')).toMatch(/contraseña/i);
    expect(subj('ru')).toMatch(/пароль|пароля/i);
    expect(subj('ar')).toMatch(/كلمة المرور/);
    expect(emailVerificationMail({ name: 'A', code: '123456', link: 'https://o.test', minutes: 60 }, 'en').subject).toContain('123456');
  });

  it('tutar ve tarih dilin biçimiyle', () => {
    expect(formatTl(189600)).toBe('1.896,00 TL');
    expect(formatTl(189600, 'en')).toBe('1,896.00 TL');
    expect(formatTl(189600, 'de')).toBe('1.896,00 TL');
    expect(formatDate(at, undefined, 'en')).toBe('18 December 2026');
    expect(formatDate(at, undefined, 'de')).toBe('18. Dezember 2026');
  });
});
