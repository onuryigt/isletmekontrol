/**
 * Mutabakat mektubunun e-postası ve karşı tarafın cevap bağlantısı.
 *
 * Bağlantı imzalıdır (hesap + mektup kimliği, HMAC): oturum açmadan yalnız o
 * mektubu gösterir, PDF'ini verir ve "Mutabıkız / Mutabık değiliz" cevabını
 * alır. Tur kapanınca ya da cevap panelden yazılınca bağlantı cevap almaz.
 */
import { ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { trDate } from '../../accounting/accounting';
import { t, type Lang } from '../../i18n/dictionary';

const PURPOSE = 'mutabakat-cevap:';

export function letterLinkToken(accountId: string, letterId: string): string {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('Mutabakat bağlantısı için sunucu anahtarı gerekli.');
  const data = `${accountId}.${letterId}`;
  return `${data}.${createHmac('sha256', key).update(PURPOSE + data).digest('base64url')}`;
}

/** Bağlantıyı doğrular; geçersizse 403. */
export function letterLinkScope(raw = ''): { accountId: string; letterId: string } {
  const invalid = () => new ForbiddenException('Mutabakat bağlantısı geçersiz.');
  if (raw.length > 150) throw invalid();
  const [accountId, letterId] = raw.split('.');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!accountId || !letterId || !uuid.test(accountId) || !uuid.test(letterId)) throw invalid();
  const signature = Buffer.from(letterLinkToken(accountId, letterId));
  if (signature.length !== Buffer.byteLength(raw) || !timingSafeEqual(signature, Buffer.from(raw))) throw invalid();
  return { accountId, letterId };
}

const money = (kurus: number) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(kurus) / 100);

/** Bakiyenin karşı tarafa göre cümlesi (artı: cari bize borçlu). */
export function balanceText(net: number, lang: Lang = 'tr'): string {
  if (net > 0) return t(lang, 'firmanız bize {amount} TL borçlu görünmektedir.', { amount: money(net) });
  if (net < 0) return t(lang, 'firmanızın bizden {amount} TL alacağı görünmektedir.', { amount: money(net) });
  return t(lang, 'aramızda bakiye bulunmamaktadır.');
}

export interface LetterMailInput {
  businessName: string;
  partyName: string;
  cutoff: string;
  net: number;
  reference: string;
  link: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** E-posta: konu, düz metin ve HTML. PDF eki turun ayarına bağlıdır; bağlantı her durumda gider. */
export function letterMail(p: LetterMailInput, attached = false, lang: Lang = 'tr'): { subject: string; text: string; html: string } {
  const subject = t(lang, 'Cari hesap mutabakatı – {date} – {business}', { date: trDate(p.cutoff), business: p.businessName });
  const sentence = t(lang, 'Kayıtlarımıza göre {date} tarihi itibarıyla {balance}', { date: trDate(p.cutoff), balance: balanceText(p.net, lang) });
  const ask =
    (attached ? t(lang, 'Mutabakat mektubu bu e-postanın ekindedir.') + ' ' : '') +
    t(lang, 'Aşağıdaki bağlantıdan mektubu görüp PDF olarak indirebilir, kayıtlarınızla karşılaştırarak "Mutabıkız" ya da "Mutabık değiliz" cevabını (kendi kayıtlarınızdaki bakiyeyle) doğrudan verebilirsiniz.');
  const dear = (name: string) => t(lang, 'Sayın {name} yetkilisi,', { name });
  const ref = (no: string) => t(lang, 'Başvuru no: {no}', { no });
  const regards = t(lang, 'Saygılarımızla,');
  const text = [dear(p.partyName), '', sentence, '', ask, '', p.link, '', ref(p.reference), '', regards, p.businessName].join('\n');
  const html = [
    `<p>${dear(esc(p.partyName))}</p>`,
    `<p>${esc(sentence)}</p>`,
    `<p>${esc(ask)}</p>`,
    `<p><a href="${esc(p.link)}">${esc(t(lang, 'Mutabakat mektubunu açın ve cevaplayın'))}</a></p>`,
    `<p>${ref(esc(p.reference))}</p>`,
    `<p>${regards}<br/>${esc(p.businessName)}</p>`,
  ].join('\n');
  return { subject, text, html };
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
