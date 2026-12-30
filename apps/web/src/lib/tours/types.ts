/**
 * Rehber turlarının ortak türleri ve seçicileri. Turlar bölüm bölüm ayrı
 * dosyalarda yazılır (`lib/tours/*.ts`) ve `lib/guides.ts` içinde tek
 * listede (`TOURS`) toplanır.
 */
import type { BusinessModel } from '../../api/types';
import type { ModuleKey } from '../modules';
import type { PermissionKey } from '../permissions';
import { tx } from '../../i18n';

/** Rehberler sayfasındaki bölümler; sıra da budur. */
export const TOUR_SECTIONS = [
  tx('Başlangıç'),
  tx('Anasayfa'),
  tx('Menü'),
  tx('Stok'),
  tx('Salon'),
  tx('POS ayarları'),
  tx('Sadakat'),
  tx('Abonelik'),
  tx('Muhasebe'),
  tx('Personel'),
  tx('Raporlar'),
  tx('QR ve müşteri'),
  tx('Entegrasyonlar'),
  tx('Yönetim'),
] as const;

export type TourSection = (typeof TOUR_SECTIONS)[number];

export interface TourStep {
  /** İşaret edilecek öğe (CSS seçicisi). Yoksa balon ortada çıkar. */
  target?: string;
  /**
   * Öğe sayfada yoksa (ör. boş listede tablo, yetkisi olmayana gizli düğme)
   * adım sessizce atlanır. Yalnız `target` ile birlikte anlamlıdır.
   */
  optional?: boolean;
  /** Adım başka sayfadaysa o sayfa; verilmezse turun sayfası (`path`). Tur oraya gidip sürer. */
  path?: string;
  title: string;
  text: string;
}

export interface TourDef {
  /** Sunucudaki ilerleme anahtarı: küçük harf, rakam ve tire (Türkçe harf yok), en çok 60 karakter. */
  key: string;
  title: string;
  /** Turun açıldığı sayfa (sondaki eğik çizgi olmadan). */
  path: string;
  section: TourSection;
  summary: string;
  permission?: PermissionKey;
  anyOf?: readonly PermissionKey[];
  ownerOnly?: boolean;
  /** Yalnız bu işletme türlerinde (menü öğesindeki `models` ile aynı). */
  models?: readonly BusinessModel[];
  /** İznin yanında bu modül de açık olmalı (menü öğesindeki `needsModule` ile aynı). */
  needsModule?: ModuleKey;
  /** Masasız çalışan işletmede gösterilmez. */
  needsTables?: boolean;
  /** Menüden türeyen kısa sayfa tanıtımı (elle yazılmış tur değil). */
  intro?: boolean;
  /** Birkaç sayfada süren tur: uğradığı sayfanın kendi turunun yerine geçmez. */
  journey?: boolean;
  steps: TourStep[];
}

/** Sık kullanılan seçiciler. */
export const TITLE = 'main h1';
export const PRIMARY = 'main .MuiButton-containedPrimary';
export const TABLE = 'main table';
export const TABS = 'main [role="tablist"]';
export const MENU = 'nav[aria-label="Ana menü"]'; // i18n-ignore: CSS seçicisi (görünmez)
/** Sayfadaki `data-tour="ad"` çapası. */
export const anchor = (name: string) => `[data-tour="${name}"]`;
