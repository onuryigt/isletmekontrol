/**
 * İsteğe bağlı modüller (27. aşama). Sunucudaki kayıtla aynı eşleme:
 * modül kapalıyken bağlı izinler `/me/access` yanıtında gelmez, bu yüzden
 * menüler kendiliğinden gizlenir. Bu dosya yalnızca "modül kapalı"
 * durumunu "yetkiniz yok"tan ayırmak için.
 */
import type { MyAccess } from '../api/types';
import type { PermissionKey } from './permissions';
import { tx } from '../i18n';

export type ModuleKey = 'SALES' | 'BONUS' | 'POS_HUB' | 'FINANCE' | 'STOCK' | 'API_ACCESS' | 'LOYALTY' | 'AI' | 'POS' | 'QR' | 'CHANNELS' | 'RESERVATION';

export const MODULE_LABEL: Record<ModuleKey, string> = {
  SALES: tx('Satış ve kasa'),
  BONUS: tx('Prim ve hedef'),
  POS_HUB: tx('Kasa bağlantı merkezi'),
  FINANCE: tx('Gider ve kasa'),
  STOCK: tx('Stok'),
  LOYALTY: tx('Sadakat'),
  API_ACCESS: tx("Veri API'si ve dış bağlantılar"),
  AI: tx('Yapay zekâ asistanı'),
  POS: tx('Satış ekranı'),
  QR: tx('QR menü ve kiosk'),
  CHANNELS: tx('Yemek platformları'),
  RESERVATION: tx('Rezervasyon'),
};

/** Standart abonelikte gelen modüller; ek modül olarak satılmaz. */
export const STANDARD_MODULES: readonly ModuleKey[] = ['SALES', 'POS'];

/** Bu modül standart aboneliğin parçası mı? Eski sunucu işaret göndermezse anahtardan bilinir. */
export const isStandardModule = (m: { key: string; standard?: boolean }) =>
  m.standard ?? (STANDARD_MODULES as readonly string[]).includes(m.key);

const MODULE_OF: Partial<Record<PermissionKey, ModuleKey>> = {
  SALES_VIEW: 'SALES',
  SALES_MANAGE: 'SALES',
  BONUS_SELF: 'BONUS',
  BONUS_MANAGE: 'BONUS',
  POS_HUB_MANAGE: 'POS_HUB',
  FINANCE_VIEW: 'FINANCE',
  FINANCE_MANAGE: 'FINANCE',
  FINANCE_APPROVE: 'FINANCE',
  CASH_CLOSE_SUBMIT: 'FINANCE',
  CASH_CLOSE_EDIT: 'FINANCE',
  CASH_CLOSE_DELETE: 'FINANCE',
  INVOICE_CREATE: 'FINANCE',
  INVOICE_APPROVE: 'FINANCE',
  INVOICE_DELETE: 'FINANCE',
  STOCK_VIEW: 'STOCK',
  STOCK_MANAGE: 'STOCK',
  STOCK_ENTRY: 'STOCK',
  STOCK_WASTE: 'STOCK',
  STOCK_ADJUST: 'STOCK',
  STOCK_COUNT: 'STOCK',
  STOCK_TRANSFER: 'STOCK',
  PRODUCTION_MANAGE: 'STOCK',
  PRODUCTION_APPROVE: 'STOCK',
  STOCK_REQUEST: 'STOCK',
  LOYALTY_MANAGE: 'LOYALTY',
  LOYALTY_OPERATE: 'LOYALTY',
  MOBILE_CONTENT: 'LOYALTY',
  MOBILE_NOTIFY: 'LOYALTY',
  MOBILE_PAYMENT: 'LOYALTY',
  API_MANAGE: 'API_ACCESS',
  AI_USE: 'AI',
  AI_MANAGE: 'AI',
  POS_REPORTS_VIEW: 'POS',
  POS_CASH_DRAWER: 'POS',
  POS_SELL: 'POS',
  POS_MANAGE: 'POS',
  POS_WIFI: 'POS',
  POS_TABLE_TAKEOVER: 'POS',
  POS_STOCK_OUT: 'POS',
  POS_ASSIGN_WAITER: 'POS',
  POS_TICKET_CANCEL: 'POS',
  POS_REPRINT: 'POS',
  POS_RESERVATION: 'RESERVATION',
  POS_GUEST_HISTORY: 'RESERVATION',
};

export const MODULES_PATH = '/panel/ayarlar/moduller';

/**
 * Modül kategorileri (57. aşama); sunucudaki MODULE_CATEGORIES ile aynı.
 * Adres çubuğunda ?kategori=<slug> olarak durur.
 */
export const MODULE_CATEGORIES = [
  { key: 'sales', slug: 'satis', label: tx('Satış ve müşteri') },
  { key: 'staff', slug: 'personel', label: tx('Personel') },
  { key: 'finance', slug: 'finans', label: tx('Finans ve stok') },
  { key: 'connections', slug: 'baglantilar', label: tx('Bağlantılar ve yapay zekâ') },
] as const;

export type ModuleCategoryKey = (typeof MODULE_CATEGORIES)[number]['key'];

/** Adresteki kategori adından kategori; tanınmayan ad hepsini gösterir. */
export const categoryOfSlug = (slug: string | null) => MODULE_CATEGORIES.find((c) => c.slug === slug);

/** Modül açık mı? Sunucu modül bilgisi göndermiyorsa açık sayılır. */
export function moduleOn(access: MyAccess | undefined | null, module: ModuleKey): boolean {
  return access?.modules?.[module] !== false;
}

/** Bu izin kapalı bir modüle mi bağlı? Öyleyse modülün anahtarı. */
export function moduleBlocking(access: MyAccess | undefined | null, permission: PermissionKey): ModuleKey | undefined {
  const module = MODULE_OF[permission];
  return module && !moduleOn(access, module) ? module : undefined;
}

/** İznin bağlı olduğu modül (yoksa undefined). Ek paket kartındaki "açtığı sayfalar" listesi kullanır. */
export function moduleOfPermission(permission: PermissionKey): ModuleKey | undefined {
  return MODULE_OF[permission];
}
