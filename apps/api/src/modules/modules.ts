/**
 * İsteğe bağlı modüller (27. aşama).
 *
 * Bir modül, işletmenin kullanmayı seçebileceği bir özellik kümesidir.
 * Modül hesap bazında açılır veya kapanır (bir hesabın bütün işletme ve
 * şubelerine varsayılan olarak uygulanır). branch-policy.ts şube bazında
 * ek kısıtlama getirir. Modül hesapta kapalıyken ona bağlı izinler, rollerde kayıtlı
 * olsalar bile etkisizdir: menüde görünmez, uçlar 403 `MODULE_DISABLED`
 * döner, zamanlanmış işler o hesabı atlar. Veriler silinmez; modül yeniden
 * açılınca her şey kaldığı yerden görünür.
 *
 * `standard` modüller (satış ve kasa, satış ekranı) her aboneliğe dahildir:
 * ücretleri yoktur, satın alınmazlar. Öteki modüller ücretlidir (şube başına
 * aylık, src/billing/pricing.ts). Bir modülün çalışması için iki şey gerekir:
 *  - hesabın o modüle HAKKI olmalı: ücretli abonelikte satın alınmış olmalı;
 *    aboneliği olmayan hesapta (deneme, elle açılmış hesap) bütün modüller
 *    denenebilir;
 *  - hesap sahibi modülü AÇMIŞ olmalı (Ayarlar > Modüller).
 * Satın alınmamış modül açılamaz; abonelikten çıkan modül kendiliğinden
 * etkisiz olur (veriler silinmez).
 *
 * Saf mantık: veritabanına dokunmaz.
 */
import type { PermissionKey } from '../access/permissions';
import { tmsg } from '../i18n/msg';

/**
 * Modül kategorileri (57. aşama): Modüller sayfasında süzgeç ve gruplama.
 * Yeni modül eklerken `category` zorunludur (tür denetimi bunu ister).
 */
export const MODULE_CATEGORIES = [
  { key: 'sales', slug: 'satis', label: 'Satış ve müşteri' },
  { key: 'staff', slug: 'personel', label: 'Personel' },
  { key: 'finance', slug: 'finans', label: 'Finans ve stok' },
  { key: 'connections', slug: 'baglantilar', label: 'Bağlantılar ve yapay zekâ' },
] as const;

export type ModuleCategory = (typeof MODULE_CATEGORIES)[number]['key'];

export function moduleCategoryLabel(key: ModuleCategory): string {
  return MODULE_CATEGORIES.find((c) => c.key === key)!.label;
}

export interface ModuleDef {
  key: string;
  label: string;
  /** Modüller sayfasındaki kategori (57. aşama). */
  category: ModuleCategory;
  description: string;
  /** Yeni açılan hesapta açık mı? */
  defaultEnabled: boolean;
  /** Modül kapalıyken etkisiz kalan izinler. */
  permissions: readonly PermissionKey[];
  /** Satın alınabilmesi için abonelikte bulunması gereken diğer modüller. */
  requires: readonly string[];
  /** Her aboneliğe dahil: ayrıca satılmaz, ücreti yoktur. */
  standard?: boolean;
}

export const MODULES = [
  {
    key: 'SALES',
    label: 'Satış ve kasa',
    category: 'sales',
    description:
      'Kasa satışlarını dosyayla ya da kasa bağlantısıyla içeri alır; satış raporları, günlük ciro kartları, şube ciro hedefleri, ciro uyarıları ve personel maliyetinin ciroya oranı. Kasanız uygunsa açın. Kapatınca satış verileri silinmez, yalnızca gizlenir; kasa bağlantıları satış göndermeyi durdurur.',
    defaultEnabled: false,
    permissions: ['SALES_VIEW', 'SALES_MANAGE'],
    requires: [],
    standard: true,
  },
  {
    key: 'BONUS',
    label: 'Prim ve hedef',
    category: 'staff',
    description:
      'Personele kademeli satış hedefi primi ve puan-ödül sistemi. Prim satışa, vardiyaya ve tamamlanan görevlere göre hesaplanır; personel kendi primini ve hedef ilerlemesini görür, yönetici hakedişleri ödendi işaretler. Satışa bağlı hedefler için Satış ve kasa modülü de açık olmalı. Kapatınca planlar ve ödeme kayıtları silinmez.',
    defaultEnabled: false,
    permissions: ['BONUS_SELF', 'BONUS_MANAGE'],
    requires: [],
  },
  {
    key: 'POS_HUB',
    label: 'Kasa bağlantı merkezi',
    category: 'sales',
    description:
      'Kasanızı değiştirmeden satış verisini toplar: kasa firmasının API\'sinden düzenli çeker, kasadaki ürün, kategori, KDV ve ödeme adlarını sizin kategorilerinize eşler, garsonu personelinize bağlar (prim satışı yapana yazılır), gün sonu Z raporuyla tutmayan günleri ve tutarı hatalı fişleri işaretler, veri gelmeyen kasa için uyarır. Satış ve kasa modülü de açık olmalı. Kapatınca çekme durur, eşlemeler silinmez.',
    defaultEnabled: false,
    permissions: ['POS_HUB_MANAGE'],
    requires: ['SALES'],
  },
  {
    key: 'FINANCE',
    label: 'Gider ve kasa',
    category: 'finance',
    description:
      'Gider kaydı ve kategorileri, sabit maliyetler ve ödeme takvimi, diğer ödeme ve tahsilatlar, banknot sayımlı gün sonu kasa kapanışı (beyan ile sistem tutarı kalem kalem yan yana, onaylı), kasası bağlı olmayan işletme için elle ciro, günlük operasyon özeti, gider grafiği ve tahmini kâr-zarar görünümü; tedarikçi ve müşteri işletme carileri, onaylı fatura, ödeme, tahsilat ve irsaliye kayıtları, vade takibi, etiketler ve KDV raporları. Satış ve kasa modülü olmadan da çalışır; açıksa sistem tutarları kasadan gelir. Kapatınca kayıtlar silinmez.',
    defaultEnabled: false,
    permissions: ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'],
    requires: [],
  },
  {
    key: 'STOCK',
    label: 'Stok',
    category: 'finance',
    description:
      'Şube depoları, stok birimleri ve çevrimleri, kategorili ürün kartları (hammadde, yarı mamul, mamul; kritik seviye, barkod), fiyatlı stok girişi, depo bazında stok durumu ve değeri, tek hareket defteri, nedenli elle düzeltme, atık / zayi kaydı, kritik stok bildirimi, barkod okutma ve Excel ile içe-dışa aktarma; menü ürünü ve yarı mamul reçeteleri, satıştan otomatik stok düşümü, birim maliyet ve kâr marjı, onaylı envanter sayımı, depolar ve şubeler arası transfer (irsaliye ve faturasıyla), stok tüketim raporları. Başka modül gerektirmez. Kapatınca kayıtlar silinmez.',
    defaultEnabled: false,
    permissions: ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_ADJUST', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST', 'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'],
    requires: [],
  },
  {
    key: 'API_ACCESS',
    label: "Veri API'si ve dış bağlantılar",
    category: 'connections',
    description:
      "Kendi yazılımınızı, muhasebe programınızı ya da raporlama aracınızı hesabınıza bağlar: hesap düzeyinde salt okuma ya da okuma ve yazma anahtarları (şube kapsamı, son kullanma tarihi, iptal), şubeler, personel listesi, vardiyalar, giriş-çıkış, satış özeti ve fişler, stok seviyeleri için okuma uçları; anahtar başına günlük kullanım, nedenleriyle reddedilen istekler ve dışarıdan yapılan her yazmanın kaydı. Satış ve stok uçları ilgili modül açıksa çalışır. Kapatınca bütün anahtarlar istek kabul etmez; anahtarlar ve kayıtlar silinmez.",
    defaultEnabled: false,
    permissions: ['API_MANAGE'],
    requires: [],
  },
  {
    key: 'LOYALTY',
    label: 'Sadakat',
    category: 'sales',
    description:
      'Müşteri sadakat programı: damga kartı (n alışverişe 1 ödül), para puan (harcamanın yüzdesi) ya da yüzde indirim; açık rızalı üye kaydı, üye kart kodu (QR ya da barkod), personel ekranından puan verme ve SMS kodu ya da üye kartıyla doğrulanan ödül kullanımı, kasadan gelen fişte müşteri alanıyla kendiliğinden puan, üye hareketleri ve rapor (etkin üye, kazanılan ve kullanılan puan, geri gelme oranı). Gider ve kasa açıksa üye müşteri cari kartına bağlanır. Başka modül gerektirmez; satıştan puan için Satış ve kasa açık olmalı. Kapatınca kayıtlar silinmez.',
    defaultEnabled: false,
    permissions: ['LOYALTY_MANAGE', 'LOYALTY_OPERATE', 'MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT'],
    requires: [],
  },
  {
    key: 'AI',
    label: 'Yapay zekâ asistanı',
    category: 'connections',
    description:
      'Satış, stok ve ekip verileriniz hakkında hazır soruları kredi harcamadan sorun. Satış ekranı olan şubelerde yapay zekâ ile kurulum için menü fotoğraflarından ürün ve fiyat taslakları çıkarın, ürün görsellerini düzenleyin. Bu işlemler sağlayıcı ayarlarına ve şube iznine bağlıdır. Aylık krediyi tüm şubeler paylaşır. Kişi başına sınır belirleyin ve kullanımı izleyin. ChatGPT veya Claude gibi dış asistanlara salt okunur erişim verebilirsiniz. Modülü kapatınca konuşmalar ve kredi geçmişi korunur.',
    defaultEnabled: false,
    permissions: ['AI_USE', 'AI_CONNECT', 'AI_MANAGE'],
    requires: [],
  },
  {
    key: 'POS',
    label: 'Satış ekranı',
    category: 'sales',
    description:
      'Kendi satış ekranınız: dokunmatik ve klavyeyle hızlı satış, şubeye göre fiyatlı satış kataloğu (kategori, ürün, KDV, barkod, renk ve sıra), nakit, kart ve yemek kartı ödemesi, para üstü; terminal eşleme ve personel PIN girişi. Her satış Satışlar, Fişler ve satış raporlarına anında düşer; reçete bağlıysa stoktan, müşteri girildiyse sadakatten işlenir. Satış ve kasa modülü de açık olmalı. Kapatınca terminaller satış yapamaz, kayıtlar silinmez.',
    defaultEnabled: false,
    permissions: ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_MANAGE', 'POS_WIFI', 'POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER', 'POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MERGE_AREAS', 'POS_MOVE_LINES', 'POS_TREAT', 'POS_VOID', 'POS_WASTE', 'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_APPROVE', 'POS_TAKE_PAYMENT', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND', 'POS_UNPAID', 'POS_LOYALTY', 'POS_ACCOUNT_MANAGE', 'POS_REOPEN', 'POS_REPORTS_VIEW', 'POS_CASH_DRAWER', 'POS_TICKET_CANCEL', 'POS_REPRINT'],
    requires: ['SALES'],
    standard: true,
  },
  {
    key: 'QR',
    label: 'QR menü ve kiosk',
    category: 'sales',
    description:
      'Masadaki kodla açılan telefon menüsü, menüden sipariş ve garson çağırma, çok dilli içerik, basılı menü ve müşterinin kendi siparişini verdiği kiosk ekranı. Satış ekranı da açık olmalı. Kapatınca menü yayından kalkar; menü içeriği ve ayarlar silinmez.',
    defaultEnabled: false,
    permissions: [],
    requires: ['POS'],
  },
  {
    key: 'CHANNELS',
    label: 'Yemek platformları',
    category: 'sales',
    description:
      'Yemek platformlarından gelen siparişleri kasaya alır; platforma özel fiyat, komisyon ve sipariş karşılaştırması. Kendi paket servisiniz ve telefonla sipariş bu modülü istemez. Satış ekranı da açık olmalı. Kapatınca platformlardan sipariş alınmaz; bağlantı ayarları ve geçmiş siparişler silinmez.',
    defaultEnabled: false,
    permissions: [],
    requires: ['POS'],
  },
  {
    key: 'RESERVATION',
    label: 'Rezervasyon',
    category: 'sales',
    description:
      'Masa rezervasyonu, bekleme listesi ve misafir kartı; kasadaki masa planında yaklaşan rezervasyonlar. Satış ekranı da açık olmalı. Kapatınca kayıtlar silinmez.',
    defaultEnabled: false,
    permissions: ['POS_RESERVATION', 'POS_GUEST_HISTORY'],
    requires: ['POS'],
  },
] as const satisfies readonly ModuleDef[];

export type ModuleKey = (typeof MODULES)[number]['key'];

export const MODULE_KEYS: ModuleKey[] = MODULES.map((m) => m.key);

const BY_KEY = new Map<string, ModuleDef>(MODULES.map((m) => [m.key, m]));
const BY_PERMISSION = new Map<string, ModuleKey>(
  MODULES.flatMap((m) => m.permissions.map((p) => [p, m.key] as [string, ModuleKey])),
);

BY_PERMISSION.set('POS_ORDER_NOTIFY', 'POS');
BY_PERMISSION.set('POS_PAYMENT_NOTIFY', 'POS');
BY_PERMISSION.set('STOCK_CRITICAL_NOTIFY', 'STOCK');
BY_PERMISSION.set('STOCK_HANDOVER', 'STOCK');

/** Her aboneliğe dahil olan modüller. */
export const STANDARD_MODULES: ModuleKey[] = MODULES.filter((m: ModuleDef) => m.standard).map((m) => m.key);

export function isStandardModule(key: string): boolean {
  return (STANDARD_MODULES as string[]).includes(key);
}

/** Ayrıca satılan modüller; aboneliğe yalnız bunlar yazılır. Eski aboneliklerdeki standart modüller süzülür. */
export function paidModules(keys: readonly string[]): ModuleKey[] {
  return keys.filter(isModuleKey).filter((k) => !isStandardModule(k));
}

export function isModuleKey(key: string): key is ModuleKey {
  return BY_KEY.has(key);
}

export function getModule(key: string): ModuleDef | undefined {
  return BY_KEY.get(key);
}

/** Bu izin hangi modüle bağlı? Bağlı değilse `undefined` (her zaman açık). */
export function moduleOfPermission(permission: string): ModuleKey | undefined {
  return BY_PERMISSION.get(permission);
}

/**
 * Hesabın açık modülleri. Kaydı olmayan modül varsayılan değerini alır;
 * bilinmeyen kayıtlar (kaldırılmış eski modüller) yok sayılır.
 */
export function enabledModules(rows: { module: string; enabled: boolean }[]): ModuleKey[] {
  const saved = new Map(rows.map((r) => [r.module, r.enabled]));
  return MODULES.filter((m) => saved.get(m.key) ?? m.defaultEnabled).map((m) => m.key);
}

/** Modül hakkının kaynağı: abonelikte satın alınan ya da aboneliksiz hesapta (deneme) hepsi. */
export type ModuleEntitlementBasis = 'SUBSCRIPTION' | 'TRIAL' | 'ACCOUNT';

export interface ModuleEntitlement {
  keys: ModuleKey[];
  basis: ModuleEntitlementBasis;
}

/**
 * Hesabın hangi modüllere hakkı var? Ücretli aboneliği olan hesapta standart
 * modüller ve satın aldıkları; aboneliği olmayan hesapta (deneme, deneme sonrası salt
 * okunur, platformun elle açtığı hesap) hepsi. Platformun tanımladığı ücretsiz
 * süre (`free`) modül ekler; hesap yalnız onunla çalışıyorsa hak onunla sınırlıdır.
 */
export function entitledModules(
  accountStatus: string,
  subscription: { modules: string[] } | null,
  free?: { granted: boolean; keys: readonly ModuleKey[] } | null,
): ModuleEntitlement {
  if (subscription || free?.granted) {
    // Ödemesi biten hesapta satın alınanlar da biter: standart ve ücretsiz tanımlananlar kalır.
    const bought = new Set<string>([...STANDARD_MODULES, ...(free?.granted ? [] : subscription!.modules), ...(free?.keys ?? [])]);
    return { keys: MODULE_KEYS.filter((k) => bought.has(k)), basis: 'SUBSCRIPTION' };
  }
  return { keys: [...MODULE_KEYS], basis: accountStatus === 'TRIAL' ? 'TRIAL' : 'ACCOUNT' };
}

/**
 * Gerçekten çalışan modüller: hesap sahibinin açtığı VE hesabın hakkı olan.
 * Satış ekranının parçası olan modül (QR, platform, rezervasyon) ekran kapalıyken çalışmaz.
 */
export function activeModules(rows: { module: string; enabled: boolean }[], entitlement: ModuleEntitlement): ModuleKey[] {
  const allowed = new Set(entitlement.keys);
  const on = new Set(enabledModules(rows).filter((k) => allowed.has(k)));
  return [...on].filter((k) => on.has('POS') || !getModule(k)!.requires.includes('POS'));
}

/**
 * Satın alınacak modül listesini doğrular ve sıraya koyar. Bilinmeyen
 * anahtar ya da eksik bağımlılık hata metni döner. Standart modüller her
 * abonelikte olduğu için istenirse hata olmaz, listeden düşer.
 */
export function normalizeModuleSelection(keys: readonly string[]): { ok: true; modules: ModuleKey[] } | { ok: false; message: string } {
  const unknown = keys.filter((k) => !isModuleKey(k));
  if (unknown.length) return { ok: false, message: tmsg('Bilinmeyen modül: {modul}', { modul: unknown.join(', ') }) };
  const set = new Set(keys);
  for (const m of MODULES) {
    if (!set.has(m.key)) continue;
    const missing = m.requires.filter((r) => !set.has(r) && !isStandardModule(r));
    if (missing.length) {
      const names = missing.map((r) => getModule(r)?.label ?? r).join(', ');
      return { ok: false, message: tmsg('{modul} modülü için {gerekenler} modülü de gerekli.', { modul: m.label, gerekenler: names }) };
    }
  }
  return { ok: true, modules: paidModules(MODULE_KEYS.filter((k) => set.has(k))) };
}
