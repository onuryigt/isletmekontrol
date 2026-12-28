/** Dış sisteme olay bildirimi ekranının etiketleri (docs/sozlesme/dis-olay-bildirimi.md). */
import type { WebhookDeliveryStatus } from '../api/types';
import type { Status } from '../components/ui';
import { t, tx } from '../i18n';

const EVENT_LABEL: Record<string, string> = {
  'sale.completed': tx('Satış tamamlandı'),
  'sale.updated': tx('Satış değişti'),
  'sale.cancelled': tx('Satış iptal edildi'),
  'sale.refunded': tx('İade yapıldı'),
  'stock.changed': tx('Stok hareketi oldu'),
  'webhook.test': tx('Deneme'),
};

/** Tanınmayan olay (yeni sunucu) kendi adıyla görünür. */
export const eventLabel = (event: string): string => (EVENT_LABEL[event] ? t(EVENT_LABEL[event]) : event);

export const DELIVERY_STATUS: Record<WebhookDeliveryStatus, { status: Status; label: string }> = {
  PENDING: { status: 'info', label: tx('Sırada') },
  DELIVERED: { status: 'ahead', label: tx('Ulaştı') },
  FAILED: { status: 'critical', label: tx('Gönderilemedi') },
  CANCELLED: { status: 'locked', label: tx('İptal edildi') },
};

const ERROR_TEXT: Record<string, string> = {
  ADDRESS: tx('Adres bulunamadı ya da iç ağa ait. Adresi kontrol edin.'),
  TIMEOUT: tx('Alıcı süresinde yanıt vermedi.'),
  CONNECTION: tx('Alıcıya bağlanılamadı.'),
  TLS: tx('Alıcının güvenlik sertifikası geçersiz.'),
  REDIRECT: tx('Alıcı başka bir adrese yönlendirdi. Son adresi doğrudan yazın.'),
  SECRET: tx('İmza anahtarı okunamadı. İmza anahtarını yenileyin.'),
  OUTBOUND_CLOSED: tx('Bu kurulumda bildirim gönderilmez.'),
};

export function webhookErrorText(error: string | null, status: number | null): string {
  if (error === 'HTTP_STATUS') return t('Alıcı {kod} yanıtı verdi.', { kod: status ?? '?' });
  return error && ERROR_TEXT[error] ? t(ERROR_TEXT[error]) : (error ?? t('Bilinmeyen neden'));
}

/** Eski imza anahtarının geçerli kalacağı süre seçenekleri (saat). */
export const GRACE_HOURS = [24, 72, 168, 0];

/** Sunucunun reddedeceği adresi yazarken söyler; boş alan hata sayılmaz. Son sözü sunucu söyler. */
export function webhookUrlProblem(raw: string): string | null {
  const s = raw.trim();
  if (!s || 'https://'.startsWith(s.toLowerCase())) return null;
  if (!/^https:\/\//i.test(s)) return t('Adres https:// ile başlamalı.');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return t('Geçerli bir adres yazın.');
  }
  if (u.username || u.password || u.hash) return t('Adreste kullanıcı adı, şifre ya da # olamaz.');
  if (u.port && u.port !== '8443') return t('Yalnız 443 ve 8443 kapıları kullanılabilir.');
  if (!u.hostname.includes('.') || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith('[')) return t('İnternetten açılan bir alan adı yazın; IP adresi olmaz.');
  return null;
}
