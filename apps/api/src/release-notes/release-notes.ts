/**
 * Yenilikler (sürüm notları, 51. aşama): saf kurallar.
 *
 * İçerik platform ekibinindir; hesaplar okur. Bir not hesabın açık
 * modüllerinden birine aitse (ya da hiçbir modüle bağlı değilse) "ilgili"
 * sayılır ve listede öne çıkar. "Dene" bağlantısı yalnızca kişinin o sayfayı
 * görme izni varsa verilir.
 */
export const RELEASE_KINDS = ['NEW', 'IMPROVEMENT', 'FIX'] as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[number];
export const RELEASE_SCOPES = ['PANEL', 'API'] as const;
export type ReleaseScope = (typeof RELEASE_SCOPES)[number];

export const KIND_LABEL: Record<ReleaseKind, string> = { NEW: 'Yeni', IMPROVEMENT: 'İyileştirme', FIX: 'Düzeltme' };
export const SCOPE_LABEL: Record<ReleaseScope, string> = { PANEL: 'Panel', API: 'API' };

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** "Dene" bağlantısı: yalnızca panel içi yol. */
export const RELATED_PATH_RE = /^\/panel(\/[A-Za-z0-9/_?=&-]*)?$/;

const TR_MAP: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Başlıktan adres parçası: "Stok sayımı geldi!" → "stok-sayimi-geldi". */
export function slugify(title: string): string {
  const s = title
    .toLocaleLowerCase('tr')
    .split('')
    .map((c) => TR_MAP[c] ?? c)
    .join('')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
  return s || 'yenilik';
}

/** Not hesabın açık modülleriyle ilgili mi (modülsüz not herkesi ilgilendirir). */
export function isRelevant(moduleKey: string | null, enabled: (key: string) => boolean): boolean {
  return !moduleKey || enabled(moduleKey);
}

/** Yayın durumu (platform listesi için). */
export function noteState(n: { publishedAt: Date | null; archivedAt: Date | null }, now: Date): 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED' {
  if (n.archivedAt) return 'ARCHIVED';
  if (!n.publishedAt) return 'DRAFT';
  return n.publishedAt > now ? 'SCHEDULED' : 'PUBLISHED';
}

/**
 * Yayında kime bildirim gider: kırıcı API değişikliği hesap sahiplerine
 * (hesap kategorisi: kapatılamaz, e-postası da gider); "bildirim gönder"
 * işaretli not ilgili izni olan kişilere (yenilikler kategorisi). İkisi de
 * değilse kimseye.
 */
export function notifyAudience(n: { breaking: boolean; scope: ReleaseScope; notify: boolean }): 'OWNERS' | 'PERMITTED' | null {
  if (n.breaking) return 'OWNERS';
  if (n.notify) return 'PERMITTED';
  return null;
}
