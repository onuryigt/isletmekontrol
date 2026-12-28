/**
 * Kabuk dizini (51. aşama): üst çubuktaki konum satırı ve komut paletindeki
 * sayfa ve ayar araması. Menü öğeleri (NAV_GROUPS) ana kaynaktır; menüde
 * olmayan alt sayfalar ve arama için eş anlamlı sözcükler burada tutulur.
 */
import type { MyAccess } from '../api/types';
import { navDescription } from './navDescriptions';
import { can, canAny, type PermissionKey } from './permissions';
import { t, tx } from '../i18n';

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
// Arama sözcükleri ekranda görünmez; çevrilmez (çevrilmiş ad ve açıklama ayrıca aranır).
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
  { to: '/panel/gorevler/bugun', label: tx('Günün görevleri'), parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/gorevler/takvim', label: tx('Görev takvimi'), parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/gorevler/rapor', label: tx('Görev raporu'), parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/gorevler/sablonlar', label: tx('Görev şablonları'), parent: '/panel/gorevler', permission: 'TASK_MANAGE' },
  { to: '/panel/giris-cikis/kiosk', label: tx('Kiosk cihazları'), parent: '/panel/giris-cikis', permission: 'ATTENDANCE_MANAGE', keywords: 'tablet qr' },
  { to: '/panel/satis-raporlari/gruplar', label: tx('Rapor grupları'), parent: '/panel/satis-raporlari', permission: 'SALES_VIEW' },
  { to: '/panel/satis-raporlari/is-gunu', label: tx('İş günü kuralı'), parent: '/panel/satis-raporlari', permission: 'SALES_VIEW', keywords: 'gece yarısı kapanış' },
  { to: '/panel/yapay-zeka?sekme=baglantilar', label: tx('Dış asistan bağlantıları'), parent: '/panel/yapay-zeka', permission: 'AI_USE', keywords: 'chatgpt claude mcp' },
  { to: '/panel/yardim?bolum=ag', label: tx('Ağ adresleri ve kapılar'), parent: '/panel/yardim', keywords: 'port firewall güvenlik duvarı ip internet' },
  { to: '/panel/yapay-zeka?sekme=kredi', label: tx('Yapay zekâ kredi kullanımı'), parent: '/panel/yapay-zeka', permission: 'AI_MANAGE', keywords: 'kota harcama' },
];

/** Ayrıntı sayfaları: konum satırındaki son halka. */
const DETAIL_PATTERNS: { re: RegExp; label: string; parent: string }[] = [
  { re: /^\/panel\/kisiler\/[^/]+$/, label: tx('Kişi kartı'), parent: '/panel/kisiler' },
  { re: /^\/panel\/finans\/cariler\/[^/]+$/, label: tx('Cari kartı'), parent: '/panel/finans/tedarikciler' },
  { re: /^\/panel\/stok\/urunler\/[^/]+$/, label: tx('Ürün kartı'), parent: '/panel/stok/urunler' },
  { re: /^\/panel\/stok\/sayim\/kontrol$/, label: tx('Sayım kontrolü'), parent: '/panel/stok/sayim' },
  { re: /^\/panel\/stok\/sayim\/[^/]+$/, label: tx('Sayım'), parent: '/panel/stok/sayim' },
  { re: /^\/panel\/denetimler\/[^/]+$/, label: tx('Denetim'), parent: '/panel/denetimler' },
  { re: /^\/panel\/belge-onaylari\/[^/]+$/, label: tx('Belge'), parent: '/panel/belge-onaylari' },
  { re: /^\/panel\/satis-raporlari\/[^/]+$/, label: tx('Rapor'), parent: '/panel/satis-raporlari' },
  { re: /^\/panel\/yenilikler\/[^/]+$/, label: tx('Yenilik'), parent: '/panel/yenilikler' },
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
    out.push({ to: e.to, label: t(e.label), group, keywords: [e.keywords, e.label].filter(Boolean).join(' '), setting: false });
  }
  return out;
}

/**
 * Arama için metni sadeleştirir: "Giriş-çıkış" ve "giris cikis" aynı aranır.
 * Bütün yazı sistemlerindeki harf ve rakamlar korunur (Kiril, Arap, …).
 * Aksan ve birleşik işaretler atılır (é → e, ё → е, Arapça hareke ve
 * hemze/medde işaretleri); Arapça uzatma çizgisi (tatweel) silinir.
 */
export function fold(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c] ?? c)
    .normalize('NFD')
    .replace(/[\p{M}\u0640]/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Sayfa eşleşme puanı: 0 eşleşmez; başlangıç > sözcük başı > içerir > eş anlamlı. Boş sorgu her şeyle eşleşir; harfsiz sorgu hiçbir şeyle. */
export function matchScore(e: Pick<PageEntry, 'label' | 'group' | 'keywords'>, q: string): number {
  if (!q.trim()) return 1;
  const nq = fold(q);
  if (!nq) return 0;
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

/** Bir sözcükte hoş görülen yazım hatası: 4 harften kısada ve rakamlıda yok, 4-7 harfte bir, daha uzunda iki. */
const typoLimit = (w: string) => (w.length < 4 || /\p{N}/u.test(w) ? 0 : w.length < 8 ? 1 : 2);

/**
 * Yazılan sözcük, hedef sözcüğün başına (sözcük henüz bitmemiş olabilir) en
 * çok `limit` düzeltmeyle uyar mı. Düzeltme: harf eksik, fazla, yanlış ya da
 * yan yana iki harf yer değiştirmiş.
 */
function nearPrefix(typed: string, target: string, limit: number): boolean {
  let before: number[] = [];
  let prev = Array.from({ length: target.length + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    for (let j = 1; j <= target.length; j++) {
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (typed[i - 1] === target[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && typed[i - 1] === target[j - 2] && typed[i - 2] === target[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      row.push(d);
    }
    if (Math.min(...row) > limit) return false;
    before = prev;
    prev = row;
  }
  return Math.min(...prev) <= limit;
}

/** Birebir eşleşme yokken: her sözcük bir yazım hatasıyla bulunuyor mu. */
function typoMatch(e: Pick<PageEntry, 'label' | 'group' | 'keywords'>, q: string): number {
  const words = fold(q).split(' ').filter(Boolean);
  if (!words.some((w) => typoLimit(w) > 0)) return 0;
  const hit = (text: string) => {
    const hay = fold(text).split(' ');
    return words.every((w) => hay.some((h) => h.startsWith(w) || (typoLimit(w) > 0 && nearPrefix(w, h, typoLimit(w)))));
  };
  return hit(e.label) ? 10 : hit(`${e.label} ${e.group} ${e.keywords}`) ? 5 : 0;
}

export function searchPages<T extends Pick<PageEntry, 'label' | 'group' | 'keywords'>>(entries: T[], q: string, limit = 8): T[] {
  const scored = entries.map((e, i) => ({ e, i, s: matchScore(e, q) }));
  // Yazım hatası yalnız doğru yazılmış sonuç yokken denenir: benzeyenler doğru sonuca karışmaz.
  const rows = scored.some((x) => x.s > 0) ? scored : scored.map((x) => ({ ...x, s: typoMatch(x.e, q) }));
  return rows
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
    if (parent) return [{ label: parent.group }, { label: parent.label, to: parent.to }, { label: t(detail.label) }];
  }
  const prefix = entries.filter((e) => e.to !== '/panel' && path.startsWith(`${e.to}/`)).sort((a, b) => b.to.length - a.to.length)[0];
  if (prefix) return [{ label: prefix.group }, { label: prefix.label, to: prefix.to }];
  return [];
}

/** Komut paletinin kayıt türü adları (sunucu da aynısını döner). */
export const SEARCH_TYPE_LABEL: Record<string, string> = {
  person: tx('Kişiler'),
  business: tx('İşletmeler'),
  branch: tx('Şubeler'),
  task: tx('Görevler'),
  receipt: tx('Fişler'),
  party: tx('Cariler'),
  invoice: tx('Faturalar'),
  product: tx('Ürünler'),
};
