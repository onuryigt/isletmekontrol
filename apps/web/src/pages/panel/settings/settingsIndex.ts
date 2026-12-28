/**
 * Ayar dizini (54. aşama): ayarlar merkezindeki bütün kartlar tek listede.
 * Her kayıt başlığı, kısa açıklaması, arama sözcükleri, gittiği sayfa,
 * görmek için gereken izin ve hangi düzeyde (hesap, işletme, şube, kişi)
 * etkili olduğunu söyler. Komut paleti (51. aşama) de bu dizini okuyabilir:
 * `searchSettings` ve `visibleSettings` paylaşılan girişlerdir.
 */
import type { MyAccess } from '../../../api/types';
import { can, canAny, isOwner, type PermissionKey } from '../../../lib/permissions';
import { t as translate, tx } from '../../../i18n';

export type SettingsTab = 'isletme' | 'subeler' | 'personel' | 'mesai' | 'bildirim' | 'finans' | 'stok' | 'satis' | 'moduller' | 'hesap';

export const SETTINGS_TABS: { key: SettingsTab; label: string }[] = [
  { key: 'isletme', label: tx('İşletme') },
  { key: 'subeler', label: tx('Şubeler') },
  { key: 'personel', label: tx('Personel ve planlama') },
  { key: 'mesai', label: tx('Mesai ve mola') },
  { key: 'bildirim', label: tx('Bildirim ve hatırlatma') },
  { key: 'finans', label: tx('Finans') },
  { key: 'stok', label: tx('Stok') },
  { key: 'satis', label: tx('Satış') },
  { key: 'moduller', label: tx('Modüller') },
  { key: 'hesap', label: tx('Hesap') },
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
  { id: 'business-info', tab: 'isletme', title: tx('İşletme bilgileri'), description: tx('Ünvan, vergi bilgileri, şirket türü, adres, telefon, e-posta ve logo.'), keywords: ['ünvan', 'vergi', 'logo', 'adres', 'telefon', 'şirket türü', 'iletişim'], to: '/panel/isletmeler', level: 'business', permission: 'BUSINESS_VIEW', countKey: 'businesses', countLabel: tx('işletme') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'hr-score', tab: 'isletme', title: tx('İK karnesi ağırlıkları'), description: tx('Dakiklik, devamsızlık, mola, görev, denetim ve uyarı ölçütlerinin ağırlığı; personelin kendi karnesini görmesi.'), keywords: ['karne', 'puan', 'ağırlık', 'performans', 'en iyi'], to: '/panel/ik-karnesi?ayarlar=1', level: 'business', permission: 'BUSINESS_UPDATE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Şubeler
  { id: 'branches', tab: 'subeler', title: tx('Şube bilgileri ve konum'), description: tx('Şube adı, adresi ve giriş-çıkış için konum alanı.'), keywords: ['şube', 'adres', 'konum', 'harita', 'gps'], to: '/panel/subeler', level: 'branch', permission: 'BRANCH_VIEW', countKey: 'branches', countLabel: tx('şube') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'working-hours', tab: 'subeler', title: tx('Çalışma saatleri|şube'), description: tx('Gün gün açılış, kapanış ve kapalı günler; iş günü kesim saati önerisi.'), keywords: ['açılış', 'kapanış', 'kapalı gün', 'mesai saatleri', 'kesim saati', 'iş günü'], to: '/panel/ayarlar?sekme=subeler', inline: 'workingHours', level: 'branch', permission: 'BRANCH_VIEW' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'quiet-hours', tab: 'subeler', title: tx('Sessiz saatler'), description: tx('Şubede bildirim gönderilmeyen saatler.'), keywords: ['sessiz', 'bildirim saati', 'rahatsız etme'], to: '/panel/subeler', level: 'branch', permission: 'BRANCH_UPDATE', countKey: 'quietHours', countLabel: tx('şube ayarlı') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'kiosk', tab: 'subeler', title: tx('Kiosk cihazları'), description: tx('Şubedeki ortak tablette QR ile giriş-çıkış.'), keywords: ['kiosk', 'tablet', 'qr', 'cihaz'], to: '/panel/giris-cikis/kiosk', level: 'branch', permission: 'ATTENDANCE_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'day-rule', tab: 'subeler', title: tx('İş günü kuralı'), description: tx('Gece yarısından sonraki satışların hangi güne yazılacağı.'), keywords: ['iş günü', 'kesim saati', 'gece yarısı', 'gün sonu'], to: '/panel/satis-raporlari/is-gunu', level: 'branch', permission: 'SALES_VIEW' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Personel ve planlama
  { id: 'roles', tab: 'personel', title: tx('Roller ve izinler'), description: tx('Rollerin izinleri ve kapsamı; kişiye özel izin istisnaları kişi kartında.'), keywords: ['rol', 'yetki', 'izin', 'istisna', 'kapsam'], to: '/panel/roller', level: 'account', permission: 'ROLE_VIEW', countKey: 'roles', countLabel: tx('rol') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'people', tab: 'personel', title: tx('Kişiler ve davetler'), description: tx('Çalışanlar, davetler, kişi kartı ve izin istisnaları.'), keywords: ['kişi', 'personel', 'davet', 'çalışan'], to: '/panel/kisiler', level: 'branch', permission: 'MEMBER_VIEW', countKey: 'members', countLabel: tx('kişi') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'planning', tab: 'personel', title: tx('Planlama ayarları'), description: tx('Vardiya kuralları, istasyonlar ve personel ihtiyacı.'), keywords: ['planlama', 'vardiya kuralı', 'istasyon', 'ihtiyaç'], to: '/panel/planlama-ayarlari', level: 'business', permission: 'SHIFT_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'shift-templates', tab: 'personel', title: tx('Vardiya şablonları'), description: tx('Sık kullanılan vardiya saatleri.'), keywords: ['şablon', 'vardiya'], to: '/panel/vardiya-sablonlari', level: 'branch', permission: 'SHIFT_MANAGE', countKey: 'shiftTemplates', countLabel: tx('şablon') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'leave-types', tab: 'personel', title: tx('İzin türleri ve bakiyeler'), description: tx('İzin türleri, yıllık izin hakları ve izin atama.'), keywords: ['izin türü', 'yıllık izin', 'bakiye'], to: '/panel/izinler', level: 'business', permission: 'LEAVE_APPROVE', countKey: 'leaveTypes', countLabel: tx('izin türü') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'task-templates', tab: 'personel', title: tx('Görev şablonları'), description: tx('Tekrarlanan görevler ve görev kütüphanesi.'), keywords: ['görev', 'şablon', 'kontrol listesi'], to: '/panel/gorevler/sablonlar', level: 'branch', permission: 'TASK_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Mesai ve mola
  { id: 'attendance-rules', tab: 'mesai', title: tx('Mola ve mesai kuralları'), description: tx('Mola hakları, çalışma bölümleri, erken giriş ve geç çıkış payı, kod ile giriş.'), keywords: ['mola', 'bölüm', 'departman', 'mesai', 'tolerans', 'erken giriş', 'geç çıkış', 'kod'], to: '/panel/mesai-kurallari', level: 'business', permission: 'ATTENDANCE_MANAGE', countKey: 'attendancePolicies', countLabel: tx('işletme ayarlı') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'overtime', tab: 'mesai', title: tx('Fazla mesai'), description: tx('Fazla mesai bildirimleri ve onayı.'), keywords: ['fazla mesai', 'ek mesai'], to: '/panel/fazla-mesai', level: 'branch', permission: 'ATTENDANCE_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Bildirim ve hatırlatma
  { id: 'reminders', tab: 'bildirim', title: tx('Otomatik hatırlatmalar'), description: tx('Vardiya, görev, giriş-çıkış ve duyuru hatırlatmaları.'), keywords: ['hatırlatma', 'bildirim', 'otomatik'], to: '/panel/hatirlatmalar', level: 'business', anyOf: ['BUSINESS_UPDATE', 'ATTENDANCE_VIEW', 'SHIFT_MANAGE', 'TASK_MANAGE', 'ANNOUNCEMENT_MANAGE'], countKey: 'reminderPolicies', countLabel: tx('kural') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'my-notifications', tab: 'bildirim', title: tx('Kendi bildirim tercihlerim'), description: tx('Hangi bildirimlerin size geleceği: üst çubuktaki zil > Ayarlar.'), keywords: ['bildirim tercihi', 'e-posta bildirimi', 'zil'], to: '/panel/hesabim', level: 'user' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Finans
  { id: 'finance-settings', tab: 'finans', title: tx('Gider ve kasa ayarları'), description: tx('Gider kategorileri, ödeme türleri ve şube kasa ayarları.'), keywords: ['gider', 'kategori', 'kasa', 'ödeme türü'], to: '/panel/finans/ayarlar', level: 'branch', anyOf: ['FINANCE_VIEW', 'FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT'], countKey: 'expenseCategories', countLabel: tx('kategori') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'vat', tab: 'finans', title: tx('KDV grupları'), description: tx('Fatura ve rapor için KDV oranları.'), keywords: ['kdv', 'vergi oranı'], to: '/panel/finans/kdv-raporlari', level: 'account', anyOf: ['FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'], countKey: 'vatGroups', countLabel: tx('grup') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'ledger-tags', tab: 'finans', title: tx('Etiketler'), description: tx('Cari ve faturaları gruplayan etiketler.'), keywords: ['etiket', 'cari'], to: '/panel/finans/etiketler', level: 'account', anyOf: ['FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'] }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Stok
  { id: 'stock-definitions', tab: 'stok', title: tx('Stok tanımları'), description: tx('Depolar, birimler ve ürün kategorileri.'), keywords: ['depo', 'birim', 'ürün kategorisi', 'stok'], to: '/panel/stok/tanimlar', level: 'branch', anyOf: ['STOCK_VIEW', 'STOCK_MANAGE'], countKey: 'stockWarehouses', countLabel: tx('depo') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Satış
  { id: 'sales-sources', tab: 'satis', title: tx('Satış kaynakları'), description: tx('Kasa ve satış kanalı bağlantıları.'), keywords: ['kasa', 'pos', 'satış kaynağı', 'entegrasyon'], to: '/panel/satis-kaynaklari', level: 'branch', permission: 'SALES_MANAGE', countKey: 'salesSources', countLabel: tx('kaynak') }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'pos-hub', tab: 'satis', title: tx('Kasa bağlantı merkezi'), description: tx('Kasa ajanı ve bağlantı durumu.'), keywords: ['kasa ajanı', 'bağlantı', 'pos'], to: '/panel/kasa-merkezi', level: 'branch', permission: 'POS_HUB_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'sales-targets', tab: 'satis', title: tx('Ciro hedefleri ve uyarılar'), description: tx('Şube ciro hedefi, gün içi kontrol ve şüpheli işlem uyarıları.'), keywords: ['ciro hedefi', 'hedef', 'uyarı', 'şüpheli'], to: '/panel/satislar', level: 'branch', permission: 'SALES_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Modüller
  { id: 'market', tab: 'moduller', title: tx('Market'), description: tx('Modülleri inceleyin, entegrasyonları şube bazında kurun ve güncelleyin.'), keywords: ['uygulama', 'mağaza', 'entegrasyon', 'kurulum', 'güncelleme'], to: '/panel/market', level: 'branch', permission: 'ACCOUNT_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'modules', tab: 'moduller', title: tx('Modüller'), description: tx('Satış, finans, stok gibi modülleri açıp kapatma.'), keywords: ['modül', 'paket', 'özellik aç'], to: '/panel/ayarlar/moduller', level: 'account', permission: 'ACCOUNT_MANAGE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'billing', tab: 'moduller', title: tx('Abonelik'), description: tx('Plan, şube hakkı ve ödemeler.'), keywords: ['abonelik', 'ödeme', 'plan', 'fatura'], to: '/panel/abonelik', level: 'account', ownerOnly: true }, // i18n-ignore: arama sözcükleri Türkçe kalır
  // Hesap
  { id: 'my-account', tab: 'hesap', title: tx('Hesabım'), description: tx('Profil, telefon, parola, e-posta ve açık oturumlar.'), keywords: ['profil', 'parola', 'şifre', 'e-posta', 'oturum', 'cihaz', 'telefon'], to: '/panel/hesabim', level: 'user' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'audit', tab: 'hesap', title: tx('İşlem geçmişi'), description: tx('Hesapta kimin neyi ne zaman değiştirdiği.'), keywords: ['işlem geçmişi', 'kayıt', 'log', 'değişiklik'], to: '/panel/islem-gecmisi', level: 'account', permission: 'AUDIT_VIEW' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'support', tab: 'hesap', title: tx('Destek talepleri'), description: tx('Destek ekibine talep açın ve yazışmaları izleyin.'), keywords: ['destek', 'yardım', 'talep', 'sorun'], to: '/panel/destek', level: 'user', permission: 'SUPPORT_CREATE' }, // i18n-ignore: arama sözcükleri Türkçe kalır
  { id: 'privacy', tab: 'hesap', title: tx('Verilerim ve gizlilik'), description: tx('Verilerinizi indirme, hesap kapatma ve gizlilik.'), keywords: ['kvkk', 'gizlilik', 'veri indir', 'hesap kapat'], to: '/panel/gizlilik', level: 'user' }, // i18n-ignore: arama sözcükleri Türkçe kalır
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
      const title = `${normalizeTr(translate(e.title))} ${normalizeTr(e.title)}`;
      const hay = `${title} ${normalizeTr(translate(e.description))} ${normalizeTr(e.description)} ${e.keywords.map(normalizeTr).join(' ')}`;
      if (!words.every((w) => hay.includes(w))) return null;
      return { e, score: words.filter((w) => title.includes(w)).length };
    })
    .filter((x): x is { e: SettingsEntry; score: number } => !!x);
  return scored.sort((a, b) => b.score - a.score).map((x) => x.e);
}

/** "Hangi şubeleri etkiler" metni. */
export function levelText(level: SettingsLevel, branchCount: number, businessCount?: number): string {
  if (level === 'account') return translate('Bütün hesap');
  if (level === 'user') return translate('Yalnız siz');
  if (level === 'business') return businessCount ? translate('İşletme başına ({businessCount} işletme)', { businessCount }) : translate('İşletme başına');
  return branchCount === 1 ? translate('Şube başına (1 şube)') : translate('Şube başına ({branchCount} şube)', { branchCount });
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
    label: translate(e.title),
    group: `${translate('Ayarlar')} › ${translate(tabLabel.get(e.tab) ?? '')}`,
    keywords: [translate(e.description), e.title, e.description, ...e.keywords].join(' '),
    setting: true,
  }));
}
