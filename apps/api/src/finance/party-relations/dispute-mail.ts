/**
 * Fatura itirazının karşı tarafa e-postası ve imzalı cevap bağlantısı
 * (u-muhasebe B15; mutabakat mektubundaki yolun aynısı).
 *
 * Bağlantı hesap + itiraz kimliğiyle HMAC imzalıdır ve amacı mutabakattan
 * ayrıdır: mutabakat bağlantısı itiraz için, itiraz bağlantısı mutabakat için
 * kullanılamaz. Oturum açmadan yalnız o itirazı gösterir ve "Kabul ediyoruz /
 * Kabul etmiyoruz" cevabını alır. İtiraz sonuçlanınca bağlantı cevap almaz.
 */
import { ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { trDate } from '../../accounting/accounting';
import { t, type Lang } from '../../i18n/dictionary';

const PURPOSE = 'itiraz-cevap:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function disputeLinkToken(accountId: string, disputeId: string): string {
  const key = process.env.JWT_SECRET;
  if (!key || key.length < 32) throw new Error('İtiraz bağlantısı için sunucu anahtarı gerekli.');
  const data = `${accountId}.${disputeId}`;
  return `${data}.${createHmac('sha256', key).update(PURPOSE + data).digest('base64url')}`;
}

/** Bağlantıyı doğrular; geçersizse 403. */
export function disputeLinkScope(raw = ''): { accountId: string; disputeId: string } {
  const invalid = () => new ForbiddenException('İtiraz bağlantısı geçersiz.');
  if (raw.length > 150) throw invalid();
  const [accountId, disputeId] = raw.split('.');
  if (!accountId || !disputeId || !UUID.test(accountId) || !UUID.test(disputeId)) throw invalid();
  const signature = Buffer.from(disputeLinkToken(accountId, disputeId));
  if (signature.length !== Buffer.byteLength(raw) || !timingSafeEqual(signature, Buffer.from(raw))) throw invalid();
  return { accountId, disputeId };
}

const money = (kurus: number) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(kurus) / 100);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export interface DisputeMailInput {
  businessName: string;
  partyName: string;
  documentNo: string;
  documentDate: string;
  invoiceTotal: number;
  amount: number;
  reason: string;
  link: string;
}

/** E-posta: konu, düz metin ve HTML. */
export function disputeMail(p: DisputeMailInput, lang: Lang = 'tr'): { subject: string; text: string; html: string } {
  const subject = t(lang, 'Fatura itirazı – {no} – {business}', { no: p.documentNo, business: p.businessName });
  const sentence = t(lang, "{date} tarihli {no} numaralı {total} TL tutarlı faturanızın {amount} TL'lik bölümüne itiraz ediyoruz.", {
    date: trDate(p.documentDate),
    no: p.documentNo,
    total: money(p.invoiceTotal),
    amount: money(p.amount),
  });
  const ask = t(lang, 'Aşağıdaki bağlantıdan itirazı görüp "Kabul ediyoruz" ya da "Kabul etmiyoruz" cevabını açıklamanızla birlikte doğrudan verebilirsiniz.');
  const dear = (name: string) => t(lang, 'Sayın {name} yetkilisi,', { name });
  const reasonLabel = t(lang, 'Gerekçe:');
  const regards = t(lang, 'Saygılarımızla,');
  const text = [dear(p.partyName), '', sentence, '', `${reasonLabel} ${p.reason}`, '', ask, '', p.link, '', regards, p.businessName].join('\n');
  const html = [
    `<p>${dear(esc(p.partyName))}</p>`,
    `<p>${esc(sentence)}</p>`,
    `<p><strong>${reasonLabel}</strong> ${esc(p.reason)}</p>`,
    `<p>${esc(ask)}</p>`,
    `<p><a href="${esc(p.link)}">${esc(t(lang, 'İtirazı açın ve cevaplayın'))}</a></p>`,
    `<p>${regards}<br/>${esc(p.businessName)}</p>`,
  ].join('\n');
  return { subject, text, html };
}
