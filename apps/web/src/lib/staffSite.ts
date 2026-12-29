import { isRegisterReturn } from './roofLinks';

/**
 * Personel adresi: platform ekibinin (yönetici, destek, operasyon) girdiği
 * ayrı alan adı. Aynı kurulum iki adresten açılır; sunucu açılışta
 * `/runtime-config.js` ile iki adresi de bildirir (deploy/Caddyfile:
 * SITE_ADDRESS, STAFF_SITE_ADDRESS).
 *
 * - Personel adresi boşsa hiçbir şey değişmez: yönetim paneli `/yonetim`.
 * - Tarayıcı personel adresindeyse yönetim paneli `/panel` altındadır;
 *   müşteri yolları (kayıt, müşteri paneli, satış ekranı...) açılmaz.
 * - Müşteri adresinde `/yonetim` personel adresine gönderilir.
 *
 * Bu yalnız yönlendirmedir; yetki değildir. Yönetim paneline giriş sunucuda
 * platform rolü ve iki adımlı doğrulama ile denetlenir.
 */

declare global {
  interface Window {
    __APP_SITE_HOST__?: string;
    __APP_STAFF_HOST__?: string;
  }
}

/** Yönetim panelinin müşteri adresindeki eski yeri. */
export const LEGACY_ADMIN_BASE = '/yonetim';
/** Personel adresinde yönetim panelinin yeri. */
export const STAFF_ADMIN_BASE = '/panel';

/** `https://Crm.Ornek.com/` → `crm.ornek.com`; kapı numarası varsa korunur. */
export function normalizeHost(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '');
}

function sameHost(configured: string, loc: Pick<Location, 'host' | 'hostname'>): boolean {
  if (!configured) return false;
  // Ayarda kapı varsa (ör. localhost:8443) tam eşleşme, yoksa yalnız ad.
  return configured.includes(':') ? configured === loc.host.toLowerCase() : configured === loc.hostname.toLowerCase();
}

export function roofPortal(hostname = window.location.hostname) {
  switch (hostname.toLowerCase()) {
    case 'hq.roofpos.com': return 'HQ';
    case 'team.roofpos.com': return 'Team';
    default: return null;
  }
}

export const TEAM_LOGIN = 'https://team.roofpos.com';
export const PARTNER_REQUEST = '/panel/destek?yeni=1&sayfa=partners';
const CUSTOMER_TARGETS = ['/panel/market', '/panel/market/api', '/panel/destek', PARTNER_REQUEST];

/** Destek yanıtı e-postasındaki talep bağlantısı (api platform-support.service.ts). */
const SUPPORT_TICKET = /^\/panel\/destek\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Only our own known module entrances survive sign-in and account selection. */
export function moduleTarget(value: unknown) {
  return typeof value === 'string' && (CUSTOMER_TARGETS.includes(value) || SUPPORT_TICKET.test(value) || isRegisterReturn(value)) ? value : null;
}

/** Düz sayfa adresi: yalnız harf, rakam ve kısa çizgiden oluşan bölümler; sorgu, kaçış ve üst dizin yok. */
const APP_PAGE = /^\/(?:panel|m)(?:\/[A-Za-z0-9][A-Za-z0-9-]*)+$/;
/** Telefona bağlama adresi tek kullanımlıktır, girişten sonra açılmaz. */
const ONE_TIME = /^\/m\/baglan(?:\/|$)/i;

/** Girişten sonra dönülecek sayfa: bilinen girişler ve kendi panel ile personel sayfalarımız. Yetkiyi sayfa ve sunucu ayrıca denetler. */
export function returnTarget(value: unknown): string | null {
  return moduleTarget(value) ?? (typeof value === 'string' && APP_PAGE.test(value) && !ONE_TIME.test(value) ? value : null);
}

/** Ayarlı personel adresi; boşsa ya da müşteri adresiyle aynıysa null. */
export function staffHost(w: Window = window): string | null {
  if (roofPortal(w.location.hostname)) return w.location.hostname.toLowerCase();
  if (w.location.hostname.toLowerCase().endsWith('.roofpos.com')) return 'team.roofpos.com';
  const staff = normalizeHost(w.__APP_STAFF_HOST__);
  if (!staff) return null;
  if (staff === normalizeHost(w.__APP_SITE_HOST__)) return null;
  return staff;
}

/** Tarayıcı şu an personel adresinde mi? */
export function isStaffSite(w: Window = window): boolean {
  const staff = staffHost(w);
  return !!staff && sameHost(staff, w.location);
}

/** Yönetim panelinin bu adresteki kökü + alt yol (ör. `adminPath('/hesaplar')`). */
export function adminPath(sub = '', w: Window = window): string {
  return (isStaffSite(w) ? STAFF_ADMIN_BASE : LEGACY_ADMIN_BASE) + sub;
}

/**
 * Müşteri adresinde `/yonetim...` açılınca gidilecek personel adresi
 * (`https://crm.../panel...`). Personel adresi ayarlı değilse ya da zaten
 * personel adresindeysek null: bugünkü davranış sürer.
 */
export function staffAdminUrl(pathname: string, search = '', hash = '', w: Window = window): string | null {
  const staff = staffHost(w);
  if (!staff || isStaffSite(w)) return null;
  const rest = pathname.startsWith(LEGACY_ADMIN_BASE) ? pathname.slice(LEGACY_ADMIN_BASE.length) : '';
  const protocol = w.location.protocol === 'http:' ? 'http:' : 'https:';
  return `${protocol}//${staff}${STAFF_ADMIN_BASE}${rest.startsWith('/') ? rest : ''}${search}${hash}`;
}

/** Personel adresinden müşteri adresine bağlantı (bilgi ekranı için); bilinmiyorsa null. */
export function customerSiteUrl(path = '/', w: Window = window): string | null {
  const site = roofPortal(w.location.hostname) ? 'app.roofpos.com' : normalizeHost(w.__APP_SITE_HOST__);
  if (!site) return null;
  const protocol = w.location.protocol === 'http:' ? 'http:' : 'https:';
  return `${protocol}//${site}${path}`;
}
