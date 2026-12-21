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
export function disputeMail(t: DisputeMailInput): { subject: string; text: string; html: string } {
  const subject = `Fatura itirazı – ${t.documentNo} – ${t.businessName}`;
  const sentence = `${trDate(t.documentDate)} tarihli ${t.documentNo} numaralı ${money(t.invoiceTotal)} TL tutarlı faturanızın ${money(t.amount)} TL'lik bölümüne itiraz ediyoruz.`;
  const ask = 'Aşağıdaki bağlantıdan itirazı görüp "Kabul ediyoruz" ya da "Kabul etmiyoruz" cevabını açıklamanızla birlikte doğrudan verebilirsiniz.';
  const text = [`Sayın ${t.partyName} yetkilisi,`, '', sentence, '', `Gerekçe: ${t.reason}`, '', ask, '', t.link, '', 'Saygılarımızla,', t.businessName].join('\n');
  const html = [
    `<p>Sayın ${esc(t.partyName)} yetkilisi,</p>`,
    `<p>${esc(sentence)}</p>`,
    `<p><strong>Gerekçe:</strong> ${esc(t.reason)}</p>`,
    `<p>${esc(ask)}</p>`,
    `<p><a href="${esc(t.link)}">İtirazı açın ve cevaplayın</a></p>`,
    `<p>Saygılarımızla,<br/>${esc(t.businessName)}</p>`,
  ].join('\n');
  return { subject, text, html };
}
