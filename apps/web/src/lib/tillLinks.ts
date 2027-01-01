/** Kasada dış uygulama ya da site açan düğmeler. Kurallar sunucudakiyle aynıdır (`pos/settings.ts`). */
import { t } from '../i18n';

/** Adisyonun işlemler menüsü dışında düğmenin konabildiği ekranlar. Hesap bölme ödeme ekranındadır. */
export type LinkScreen = 'PAYMENT' | 'DISCOUNT' | 'REFUND' | 'CLOSED';
export interface TillLink { name: string; url: string; screens?: LinkScreen[]; color?: string; wide?: boolean }
export const TILL_LINK_MAX = 6;

const CLOSED_SCHEME = /^(javascript|vbscript|data|file|filesystem|blob|about|view-source|intent|content|resource|chrome.*|edge.*|ms-.*):/i;
const TAGS = /\{(adisyon|masa|tutar|kimlik)\}/g;

export const linkAllowed = (url: string) => url.length <= 400 && !CLOSED_SCHEME.test(url) &&
  /^[a-z][a-z0-9+.-]{1,30}:\/\/[^\s/?#{}@\\]+([/?#]\S*)?$/i.test(url) && !/[{}]/.test(url.replace(TAGS, ''));

export function tillLinksProblem(links: TillLink[] = []): string | null {
  const seen = new Set<string>();
  for (const { name, url } of links) {
    const key = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
    if (!key || key.length > 30) return t('Bağlantı düğmesinin adı 1 ile 30 karakter arasında olmalı.');
    if (seen.has(key)) return t('Aynı bağlantı düğmesi adı iki kez yazılmış.');
    seen.add(key);
    if (!linkAllowed(url.trim())) return `${name} · ${t('Bağlantı https:// ile ya da uygulamanın kendi adresiyle başlamalı.')}`;
  }
  return null;
}

type LinkTicket = { id: string; number: number | string; tableName?: string | null; total: number; paidTotal: number; pendingTotal?: number; status?: string };

/** Yer tutucuları adisyonun bilgisiyle doldurur; `{tutar}` kalan tutardır (125.50); kapanmış ve iptal edilmiş adisyonda 0.00. */
export function fillLink(url: string, ticket: LinkTicket): string {
  const value: Record<string, string> = {
    adisyon: String(ticket.number),
    masa: ticket.tableName ?? '',
    tutar: ((ticket.status === 'CANCELLED' ? 0 : Math.max(0, ticket.total - ticket.paidTotal - (ticket.pendingTotal ?? 0))) / 100).toFixed(2),
    kimlik: ticket.id,
  };
  return url.replace(TAGS, (_all, tag: string) => encodeURIComponent(value[tag]));
}
