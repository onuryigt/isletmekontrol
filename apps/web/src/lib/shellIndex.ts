/**
 * Kabuk dizini (51. aşama): üst çubuktaki konum satırı ve komut paletindeki
 * sayfa ve ayar araması. Menü öğeleri (NAV_GROUPS) ana kaynaktır; menüde
 * olmayan alt sayfalar ve arama için eş anlamlı sözcükler burada tutulur.
 */
import type { MyAccess } from '../api/types';
import { navDescription } from './navDescriptions';
import { can, canAny, type PermissionKey } from './permissions';

export interface ShellNavItem {
  to: string;
  label: string;
  keywords?: string;
  section?: string;
  desc?: string;
}

export interface ShellNavGroup {
  id?: string;
  label: string;
  items: ShellNavItem[];
}

export interface PageEntry {
  to: string;
  label: string;
  group: string;
  keywords: string;
  /** Ayarlar bölümünde de listelenir. */
  setting: boolean;
  /** Grup içi alt başlık (ör. Muhasebe › "Gider ve kasa"). */
  section?: string;
  /** Tek satırlık sayfa açıklaması. */
  desc?: string;
}

/** Menüdeki öğeler için aramada da tutan sözcükler. */
export const NAV_KEYWORDS: Record<string, string> = {
  '/panel': 'pano anasayfa ana sayfa özet dashboard',
  '/panel/kisiler': 'personel çalışan ekip davet kullanıcı',
  '/panel/onaylar': 'talep bekleyen onay',
  '/panel/vardiya': 'nöbet çalışma planı program',
  '/panel/giris-cikis': 'pdks yoklama kart basma devam mesai kaydı',
  '/panel/puantaj': 'mesai cetveli çizelge maaş hesabı',
  '/panel/izinler': 'tatil rapor yıllık izin',
  '/panel/gorevler': 'kontrol listesi iş checklist',
  '/panel/personel-maliyeti': 'işçilik maliyet ücret',
  '/panel/satislar': 'ciro hasılat satış',
  '/panel/fisler': 'adisyon makbuz fiş',
  '/panel/satis-kaynaklari': 'kasa entegrasyon pos',
  '/panel/finans/faturalar': 'e-fatura alış satış fatura',
  '/panel/finans/tedarikciler': 'cari satıcı',
  '/panel/finans/kasa-kapanisi': 'gün sonu z raporu',
  '/panel/stok/durum': 'envanter depo stok',
  '/panel/roller': 'yetki izin rol',
  '/panel/gizlilik': 'kvkk veri dışa aktar hesabı kapat',
  '/panel/abonelik': 'ödeme plan fatura paket',
  '/panel/ayarlar/moduller': 'paket özellik aç kapat',
  '/panel/yapay-zeka': 'asistan ai yapay zeka kredi chatgpt claude mcp',
  '/panel/satis-ekrani/katalog': 'pos menü ürün fiyat şube fiyatı reçete kâr marjı',
  '/panel/satis-ekrani/secenekler': 'pos seçim grubu opsiyon porsiyon boy ekstra set menü bölüm hazır not',
  '/panel/satis-ekrani/odeme-yontemleri': 'pos ödeme tipi kasa kapanışı',
  '/panel/satis-ekrani/terminaller': 'pos tablet eşleme kodu personel pin kilidi',
  '/satis': 'pos satış ekranı hızlı satış',
};

/** Ayarlar başlığı altında da çıkan sayfalar. */
export const SETTING_PATHS = new Set([
  '/panel/ayarlar/moduller',
  '/panel/planlama-ayarlari',
  '/panel/mesai-kurallari',
  '/panel/hatirlatmalar',
  '/panel/finans/ayarlar',
  '/panel/stok/tanimlar',
  '/panel/roller',
  '/panel/gizlilik',
  '/panel/abonelik',
  '/panel/vardiya-sablonlari',
  '/panel/denetimler/formlar',
  '/panel/satis-ekrani/katalog',
  '/panel/satis-ekrani/secenekler',
  '/panel/satis-ekrani/odeme-yontemleri',
  '/panel/satis-ekrani/terminaller',
]);

interface ExtraPage {
  to: string;
  label: string;
  parent: string;
  permission?: PermissionKey;
  anyOf?: readonly PermissionKey[];
  keywords?: string;
}

/** Menüde olmayan ama aranınca bulunması gereken alt sayfalar. */
export const EXTRA_PAGES: ExtraPage[] = [
  { to: '/panel/gorevler/bugun', label: 'Günün görevleri', parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/gorevler/rapor', label: 'Görev raporu', parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/gorevler/sablonlar', label: 'Görev şablonları', parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/giris-cikis/kiosk', label: 'Kiosk cihazları', parent: '/panel/giris-cikis', permission: 'ATTENDANCE_MANAGE', keywords: 'tablet qr' },
  { to: '/panel/satis-raporlari/gruplar', label: 'Rapor grupları', parent: '/panel/satis-raporlari', permission: 'SALES_VIEW' },
  { to: '/panel/satis-raporlari/is-gunu', label: 'İş günü kuralı', parent: '/panel/satis-raporlari', permission: 'SALES_VIEW', keywords: 'gece yarısı kapanış' },
  { to: '/panel/yapay-zeka?sekme=baglantilar', label: 'Dış asistan bağlantıları', parent: '/panel/yapay-zeka', permission: 'AI_USE', keywords: 'chatgpt claude mcp' },
  { to: '/panel/yapay-zeka?sekme=kredi', label: 'Yapay zekâ kredi kullanımı', parent: '/panel/yapay-zeka', permission: 'AI_MANAGE', keywords: 'kota harcama' },
];

/** Ayrıntı sayfaları: konum satırındaki son halka. */
const DETAIL_PATTERNS: { re: RegExp; label: string; parent: string }[] = [
  { re: /^\/panel\/kisiler\/[^/]+$/, label: 'Kişi kartı', parent: '/panel/kisiler' },
  { re: /^\/panel\/finans\/cariler\/[^/]+$/, label: 'Cari kartı', parent: '/panel/finans/tedarikciler' },
  { re: /^\/panel\/stok\/urunler\/[^/]+$/, label: 'Ürün kartı', parent: '/panel/stok/urunler' },
  { re: /^\/panel\/stok\/sayim\/kontrol$/, label: 'Sayım kontrolü', parent: '/panel/stok/sayim' },
  { re: /^\/panel\/stok\/sayim\/[^/]+$/, label: 'Sayım', parent: '/panel/stok/sayim' },
  { re: /^\/panel\/denetimler\/[^/]+$/, label: 'Denetim', parent: '/panel/denetimler' },
  { re: /^\/panel\/belge-onaylari\/[^/]+$/, label: 'Belge', parent: '/panel/belge-onaylari' },
  { re: /^\/panel\/satis-raporlari\/[^/]+$/, label: 'Rapor', parent: '/panel/satis-raporlari' },
  { re: /^\/panel\/yenilikler\/[^/]+$/, label: 'Yenilik', parent: '/panel/yenilikler' },
];

const visibleExtra = (access: MyAccess | undefined | null, e: ExtraPage) => (e.anyOf ? canAny(access, e.anyOf) : !e.permission || can(access, e.permission));

/** Kişinin açabileceği bütün sayfalar (menü sırasıyla, sonra alt sayfalar). */
export function pageIndex(groups: ShellNavGroup[], access: MyAccess | undefined | null): PageEntry[] {
  const out: PageEntry[] = [];
  const groupOf = new Map<string, string>();
  for (const g of groups) {
    for (const i of g.items) {
      groupOf.set(i.to, g.label);
      out.push({ to: i.to, label: i.label, group: g.label, keywords: [i.keywords, NAV_KEYWORDS[i.to]].filter(Boolean).join(' '), setting: SETTING_PATHS.has(i.to), section: i.section, desc: navDescription(i) });
    }
  }
  for (const e of EXTRA_PAGES) {
    const group = groupOf.get(e.parent);
    if (!group || !visibleExtra(access, e)) continue;
    out.push({ to: e.to, label: e.label, group, keywords: e.keywords ?? '', setting: false });
  }
  return out;
}

/** Türkçe harfleri sadeleştirir: "Giriş-çıkış" ve "giris cikis" aynı aranır. */
export function fold(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c] ?? c)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Sayfa eşleşme puanı: 0 eşleşmez; başlangıç > sözcük başı > içerir > eş anlamlı. */
export function matchScore(e: Pick<PageEntry, 'label' | 'group' | 'keywords'>, q: string): number {
  const nq = fold(q);
  if (!nq) return 1;
  const label = fold(e.label);
  const words = nq.split(' ');
  if (label.startsWith(nq)) return 100;
  if (label.split(' ').some((w) => w.startsWith(nq))) return 80;
  if (label.includes(nq)) return 60;
  const hay = `${label} ${fold(e.group)} ${fold(e.keywords)}`;
  if (words.every((w) => hay.split(' ').some((h) => h.startsWith(w)))) return 40;
  if (words.every((w) => hay.includes(w))) return 20;
  return 0;
}

export function searchPages<T extends PageEntry>(entries: T[], q: string, limit = 8): T[] {
  return entries
    .map((e, i) => ({ e, i, s: matchScore(e, q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.e);
}

export interface Crumb {
  label: string;
  to?: string;
}

/**
 * Konum satırı: "Grup › Sayfa" ya da "Grup › Sayfa › Ayrıntı". En uzun
 * eşleşen menü yolu esas alınır.
 */
export function crumbsFor(pathname: string, groups: ShellNavGroup[], access: MyAccess | undefined | null): Crumb[] {
  const path = pathname.replace(/\/+$/, '') || '/panel';
  const entries = pageIndex(groups, access);
  const exact = entries.find((e) => e.to === path);
  if (exact) {
    if (exact.to === '/panel') return [{ label: exact.label }];
    const parentExtra = EXTRA_PAGES.find((x) => x.to === exact.to);
    const parent = parentExtra ? entries.find((e) => e.to === parentExtra.parent) : undefined;
    return [{ label: exact.group }, ...(parent ? [{ label: parent.label, to: parent.to }] : []), { label: exact.label }];
  }
  const detail = DETAIL_PATTERNS.find((d) => d.re.test(path));
  if (detail) {
    const parent = entries.find((e) => e.to === detail.parent);
    if (parent) return [{ label: parent.group }, { label: parent.label, to: parent.to }, { label: detail.label }];
  }
  const prefix = entries.filter((e) => e.to !== '/panel' && path.startsWith(`${e.to}/`)).sort((a, b) => b.to.length - a.to.length)[0];
  if (prefix) return [{ label: prefix.group }, { label: prefix.label, to: prefix.to }];
  return [];
}

/** Komut paletinin kayıt türü adları (sunucu da aynısını döner). */
export const SEARCH_TYPE_LABEL: Record<string, string> = {
  person: 'Kişiler',
  business: 'İşletmeler',
  branch: 'Şubeler',
  task: 'Görevler',
  receipt: 'Fişler',
  party: 'Cariler',
  invoice: 'Faturalar',
  product: 'Ürünler',
};
