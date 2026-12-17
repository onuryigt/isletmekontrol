/**
 * Ayar dizini (54. aşama): ayarlar merkezindeki bütün kartlar tek listede.
 * Her kayıt başlığı, kısa açıklaması, arama sözcükleri, gittiği sayfa,
 * görmek için gereken izin ve hangi düzeyde (hesap, işletme, şube, kişi)
 * etkili olduğunu söyler. Komut paleti (51. aşama) de bu dizini okuyabilir:
 * `searchSettings` ve `visibleSettings` paylaşılan girişlerdir.
 */
import type { MyAccess } from '../../../api/types';
import { can, canAny, isOwner, type PermissionKey } from '../../../lib/permissions';

export type SettingsTab = 'isletme' | 'subeler' | 'personel' | 'mesai' | 'bildirim' | 'finans' | 'stok' | 'satis' | 'moduller' | 'hesap';

export const SETTINGS_TABS: { key: SettingsTab; label: string }[] = [
  { key: 'isletme', label: 'İşletme' },
  { key: 'subeler', label: 'Şubeler' },
  { key: 'personel', label: 'Personel ve planlama' },
  { key: 'mesai', label: 'Mesai ve mola' },
  { key: 'bildirim', label: 'Bildirim ve hatırlatma' },
  { key: 'finans', label: 'Finans' },
  { key: 'stok', label: 'Stok' },
  { key: 'satis', label: 'Satış' },
  { key: 'moduller', label: 'Modüller' },
  { key: 'hesap', label: 'Hesap' },
];

/** Ayarın etkili olduğu düzey: kartın yanında "hangi şubeleri etkiler" bundan yazılır. */
export type SettingsLevel = 'account' | 'business' | 'branch' | 'user';

export interface SettingsEntry {
  id: string;
  tab: SettingsTab;
  title: string;
  description: string;
  keywords: string[];
  /** Gidilecek sayfa. `inline` ise kart ayarlar merkezinde yerinde açılır. */
  to: string;
  inline?: 'workingHours';
  level: SettingsLevel;
  permission?: PermissionKey;
  anyOf?: readonly PermissionKey[];
  ownerOnly?: boolean;
  /** `GET /settings/overview` sayımlarındaki anahtar (ör. kaç şablon var). */
  countKey?: string;
  countLabel?: string;
}

export const SETTINGS_INDEX: SettingsEntry[] = [
  // İşletme
  { id: 'business-info', tab: 'isletme', title: 'İşletme bilgileri', description: 'Ünvan, vergi bilgileri, şirket türü, adres, telefon, e-posta ve logo.', keywords: ['ünvan', 'vergi', 'logo', 'adres', 'telefon', 'şirket türü', 'iletişim'], to: '/panel/isletmeler', level: 'business', permission: 'BUSINESS_VIEW', countKey: 'businesses', countLabel: 'işletme' },
  { id: 'hr-score', tab: 'isletme', title: 'İK karnesi ağırlıkları', description: 'Dakiklik, devamsızlık, mola, görev, denetim ve uyarı ölçütlerinin ağırlığı; personelin kendi karnesini görmesi.', keywords: ['karne', 'puan', 'ağırlık', 'performans', 'en iyi'], to: '/panel/ik-karnesi?ayarlar=1', level: 'business', permission: 'BUSINESS_UPDATE' },
  // Şubeler
  { id: 'branches', tab: 'subeler', title: 'Şube bilgileri ve konum', description: 'Şube adı, adresi ve giriş-çıkış için konum alanı.', keywords: ['şube', 'adres', 'konum', 'harita', 'gps'], to: '/panel/subeler', level: 'branch', permission: 'BRANCH_VIEW', countKey: 'branches', countLabel: 'şube' },
  { id: 'working-hours', tab: 'subeler', title: 'Çalışma saatleri', description: 'Gün gün açılış, kapanış ve kapalı günler; iş günü kesim saati önerisi.', keywords: ['açılış', 'kapanış', 'kapalı gün', 'mesai saatleri', 'kesim saati', 'iş günü'], to: '/panel/ayarlar?sekme=subeler', inline: 'workingHours', level: 'branch', permission: 'BRANCH_VIEW' },
  { id: 'quiet-hours', tab: 'subeler', title: 'Sessiz saatler', description: 'Şubede bildirim gönderilmeyen saatler.', keywords: ['sessiz', 'bildirim saati', 'rahatsız etme'], to: '/panel/subeler', level: 'branch', permission: 'BRANCH_UPDATE', countKey: 'quietHours', countLabel: 'şube ayarlı' },
  { id: 'kiosk', tab: 'subeler', title: 'Kiosk cihazları', description: 'Şubedeki ortak tablette QR ile giriş-çıkış.', keywords: ['kiosk', 'tablet', 'qr', 'cihaz'], to: '/panel/giris-cikis/kiosk', level: 'branch', permission: 'ATTENDANCE_MANAGE' },
  { id: 'day-rule', tab: 'subeler', title: 'İş günü kuralı', description: 'Gece yarısından sonraki satışların hangi güne yazılacağı.', keywords: ['iş günü', 'kesim saati', 'gece yarısı', 'gün sonu'], to: '/panel/satis-raporlari/is-gunu', level: 'branch', permission: 'SALES_VIEW' },
  // Personel ve planlama
  { id: 'roles', tab: 'personel', title: 'Roller ve izinler', description: 'Rollerin izinleri ve kapsamı; kişiye özel izin istisnaları kişi kartında.', keywords: ['rol', 'yetki', 'izin', 'istisna', 'kapsam'], to: '/panel/roller', level: 'account', permission: 'ROLE_VIEW', countKey: 'roles', countLabel: 'rol' },
  { id: 'people', tab: 'personel', title: 'Kişiler ve davetler', description: 'Çalışanlar, davetler, kişi kartı ve izin istisnaları.', keywords: ['kişi', 'personel', 'davet', 'çalışan'], to: '/panel/kisiler', level: 'branch', permission: 'MEMBER_VIEW', countKey: 'members', countLabel: 'kişi' },
  { id: 'planning', tab: 'personel', title: 'Planlama ayarları', description: 'Vardiya kuralları, istasyonlar ve personel ihtiyacı.', keywords: ['planlama', 'vardiya kuralı', 'istasyon', 'ihtiyaç'], to: '/panel/planlama-ayarlari', level: 'business', permission: 'SHIFT_MANAGE' },
  { id: 'shift-templates', tab: 'personel', title: 'Vardiya şablonları', description: 'Sık kullanılan vardiya saatleri.', keywords: ['şablon', 'vardiya'], to: '/panel/vardiya-sablonlari', level: 'branch', permission: 'SHIFT_MANAGE', countKey: 'shiftTemplates', countLabel: 'şablon' },
  { id: 'leave-types', tab: 'personel', title: 'İzin türleri ve bakiyeler', description: 'İzin türleri, yıllık izin hakları ve izin atama.', keywords: ['izin türü', 'yıllık izin', 'bakiye'], to: '/panel/izinler', level: 'business', permission: 'LEAVE_APPROVE', countKey: 'leaveTypes', countLabel: 'izin türü' },
  { id: 'task-templates', tab: 'personel', title: 'Görev şablonları', description: 'Tekrarlanan görevler ve görev kütüphanesi.', keywords: ['görev', 'şablon', 'kontrol listesi'], to: '/panel/gorevler/sablonlar', level: 'branch', permission: 'TASK_MANAGE' },
  // Mesai ve mola
  { id: 'attendance-rules', tab: 'mesai', title: 'Mola ve mesai kuralları', description: 'Mola hakları, erken giriş ve geç çıkış payı, kod ile giriş.', keywords: ['mola', 'mesai', 'tolerans', 'erken giriş', 'geç çıkış', 'kod'], to: '/panel/mesai-kurallari', level: 'business', permission: 'ATTENDANCE_MANAGE', countKey: 'attendancePolicies', countLabel: 'işletme ayarlı' },
  { id: 'overtime', tab: 'mesai', title: 'Fazla mesai', description: 'Fazla mesai bildirimleri ve onayı.', keywords: ['fazla mesai', 'ek mesai'], to: '/panel/fazla-mesai', level: 'branch', permission: 'ATTENDANCE_MANAGE' },
  // Bildirim ve hatırlatma
  { id: 'reminders', tab: 'bildirim', title: 'Otomatik hatırlatmalar', description: 'Vardiya, görev, giriş-çıkış ve duyuru hatırlatmaları.', keywords: ['hatırlatma', 'bildirim', 'otomatik'], to: '/panel/hatirlatmalar', level: 'business', anyOf: ['BUSINESS_UPDATE', 'ATTENDANCE_VIEW', 'SHIFT_MANAGE', 'TASK_MANAGE', 'ANNOUNCEMENT_MANAGE'], countKey: 'reminderPolicies', countLabel: 'kural' },
  { id: 'my-notifications', tab: 'bildirim', title: 'Kendi bildirim tercihlerim', description: 'Hangi bildirimlerin size geleceği: üst çubuktaki zil > Ayarlar.', keywords: ['bildirim tercihi', 'e-posta bildirimi', 'zil'], to: '/panel/hesabim', level: 'user' },
  // Finans
  { id: 'finance-settings', tab: 'finans', title: 'Gider ve kasa ayarları', description: 'Gider kategorileri, ödeme türleri ve şube kasa ayarları.', keywords: ['gider', 'kategori', 'kasa', 'ödeme türü'], to: '/panel/finans/ayarlar', level: 'branch', anyOf: ['FINANCE_VIEW', 'FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT'], countKey: 'expenseCategories', countLabel: 'kategori' },
  { id: 'vat', tab: 'finans', title: 'KDV grupları', description: 'Fatura ve rapor için KDV oranları.', keywords: ['kdv', 'vergi oranı'], to: '/panel/finans/kdv-raporlari', level: 'account', anyOf: ['FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'], countKey: 'vatGroups', countLabel: 'grup' },
  { id: 'ledger-tags', tab: 'finans', title: 'Etiketler', description: 'Cari ve faturaları gruplayan etiketler.', keywords: ['etiket', 'cari'], to: '/panel/finans/etiketler', level: 'account', anyOf: ['FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'] },
  // Stok
  { id: 'stock-definitions', tab: 'stok', title: 'Stok tanımları', description: 'Depolar, birimler ve ürün kategorileri.', keywords: ['depo', 'birim', 'ürün kategorisi', 'stok'], to: '/panel/stok/tanimlar', level: 'branch', anyOf: ['STOCK_VIEW', 'STOCK_MANAGE'], countKey: 'stockWarehouses', countLabel: 'depo' },
  // Satış
  { id: 'sales-sources', tab: 'satis', title: 'Satış kaynakları', description: 'Kasa ve satış kanalı bağlantıları.', keywords: ['kasa', 'pos', 'satış kaynağı', 'entegrasyon'], to: '/panel/satis-kaynaklari', level: 'branch', permission: 'SALES_MANAGE', countKey: 'salesSources', countLabel: 'kaynak' },
  { id: 'pos-hub', tab: 'satis', title: 'Kasa bağlantı merkezi', description: 'Kasa ajanı ve bağlantı durumu.', keywords: ['kasa ajanı', 'bağlantı', 'pos'], to: '/panel/kasa-merkezi', level: 'branch', permission: 'POS_HUB_MANAGE' },
  { id: 'sales-targets', tab: 'satis', title: 'Ciro hedefleri ve uyarılar', description: 'Şube ciro hedefi, gün içi kontrol ve şüpheli işlem uyarıları.', keywords: ['ciro hedefi', 'hedef', 'uyarı', 'şüpheli'], to: '/panel/satislar', level: 'branch', permission: 'SALES_MANAGE' },
  // Modüller
  { id: 'market', tab: 'moduller', title: 'Market', description: 'Modülleri inceleyin, entegrasyonları şube bazında kurun ve güncelleyin.', keywords: ['uygulama', 'mağaza', 'entegrasyon', 'kurulum', 'güncelleme'], to: '/panel/market', level: 'branch', permission: 'ACCOUNT_MANAGE' },
  { id: 'modules', tab: 'moduller', title: 'Modüller', description: 'Satış, finans, stok gibi modülleri açıp kapatma.', keywords: ['modül', 'paket', 'özellik aç'], to: '/panel/ayarlar/moduller', level: 'account', permission: 'ACCOUNT_MANAGE' },
  { id: 'billing', tab: 'moduller', title: 'Abonelik', description: 'Plan, şube hakkı ve ödemeler.', keywords: ['abonelik', 'ödeme', 'plan', 'fatura'], to: '/panel/abonelik', level: 'account', ownerOnly: true },
  // Hesap
  { id: 'my-account', tab: 'hesap', title: 'Hesabım', description: 'Profil, telefon, parola, e-posta ve açık oturumlar.', keywords: ['profil', 'parola', 'şifre', 'e-posta', 'oturum', 'cihaz', 'telefon'], to: '/panel/hesabim', level: 'user' },
  { id: 'audit', tab: 'hesap', title: 'İşlem geçmişi', description: 'Hesapta kimin neyi ne zaman değiştirdiği.', keywords: ['işlem geçmişi', 'kayıt', 'log', 'değişiklik'], to: '/panel/islem-gecmisi', level: 'account', permission: 'AUDIT_VIEW' },
  { id: 'support', tab: 'hesap', title: 'Destek talepleri', description: 'Destek ekibine talep açın ve yazışmaları izleyin.', keywords: ['destek', 'yardım', 'talep', 'sorun'], to: '/panel/destek', level: 'user', permission: 'SUPPORT_CREATE' },
  { id: 'privacy', tab: 'hesap', title: 'Verilerim ve gizlilik', description: 'Verilerinizi indirme, hesap kapatma ve gizlilik.', keywords: ['kvkk', 'gizlilik', 'veri indir', 'hesap kapat'], to: '/panel/gizlilik', level: 'user' },
];

export function settingVisible(e: SettingsEntry, access: MyAccess | undefined | null): boolean {
  if (e.ownerOnly) return isOwner(access);
  if (isOwner(access)) return true;
  if (e.anyOf) return canAny(access, e.anyOf);
  return !e.permission || can(access, e.permission);
}

export function visibleSettings(access: MyAccess | undefined | null, index: SettingsEntry[] = SETTINGS_INDEX): SettingsEntry[] {
  return index.filter((e) => settingVisible(e, access));
}

/** Türkçe büyük-küçük harf ve şapkadan bağımsız karşılaştırma için sadeleştirir. */
export function normalizeTr(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/[âà]/g, 'a')
    .replace(/[îì]/g, 'i')
    .replace(/[ûù]/g, 'u')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .trim();
}

/** Başlık, açıklama ve anahtar sözcüklerde arar; başlıkta geçenler öne. */
export function searchSettings(query: string, entries: SettingsEntry[]): SettingsEntry[] {
  const words = normalizeTr(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  const scored = entries
    .map((e) => {
      const title = normalizeTr(e.title);
      const hay = `${title} ${normalizeTr(e.description)} ${e.keywords.map(normalizeTr).join(' ')}`;
      if (!words.every((w) => hay.includes(w))) return null;
      return { e, score: words.filter((w) => title.includes(w)).length };
    })
    .filter((x): x is { e: SettingsEntry; score: number } => !!x);
  return scored.sort((a, b) => b.score - a.score).map((x) => x.e);
}

/** "Hangi şubeleri etkiler" metni. */
export function levelText(level: SettingsLevel, branchCount: number, businessCount?: number): string {
  if (level === 'account') return 'Bütün hesap';
  if (level === 'user') return 'Yalnız siz';
  if (level === 'business') return businessCount ? `İşletme başına (${businessCount} işletme)` : 'İşletme başına';
  return branchCount === 1 ? 'Şube başına (1 şube)' : `Şube başına (${branchCount} şube)`;
}

/** Komut paleti (51. aşama) için ayar girişi: kişinin görebildiği her ayar kartı. */
export interface SettingsPaletteEntry {
  id: string;
  to: string;
  label: string;
  group: string;
  keywords: string;
  setting: true;
}

/**
 * Ayar dizinini komut paletinin arama biçimine çevirir. Grup adı ayarlar
 * merkezindeki sekmedir ("Ayarlar › Şubeler"); açıklama ve anahtar sözcükler
 * aramada tutar.
 */
export function settingsPaletteEntries(access: MyAccess | undefined | null): SettingsPaletteEntry[] {
  const tabLabel = new Map(SETTINGS_TABS.map((t) => [t.key, t.label]));
  return visibleSettings(access).map((e) => ({
    id: e.id,
    to: e.to,
    label: e.title,
    group: `Ayarlar › ${tabLabel.get(e.tab) ?? ''}`,
    keywords: [e.description, ...e.keywords].join(' '),
    setting: true,
  }));
}
