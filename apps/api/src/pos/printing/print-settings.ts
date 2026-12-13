/**
 * POS-6: yazdırma ayarları (Kardo'nun 14 anahtarı + fazlası) ve kural tablosu.
 * Kardo karşılıkları `K pos/05:17-28`, `K pos/16:63-66`.
 * SÖZLEŞME: `DEFAULT_PRINT_SETTINGS`, `PrintSettingsValues`, `targetsFor`.
 */
import type { PrintChannel, PrintEvent, PrintRule } from './print-types';

export interface PrintSettingsValues {
  // ---- Kardo "Yazdırma" anahtarları (1–14) ----
  /** 1 Sipariş girilince (mutfağa gönderilince) yazdır. */
  printOnOrder: boolean;
  /** 2 Fişte logo. */
  logoOnReceipt: boolean;
  /** 3 Masa değişikliğinde (taşımada) yazdır. */
  printOnTableMove: boolean;
  /** 4 Masa birleşmede yazdır. */
  printOnMerge: boolean;
  /** 5 İptal/iade yazdır. */
  printOnVoid: boolean;
  /** 6 Masalı satışta kapanışta (ödeme) adisyon fişi yazdır. */
  printOnCloseTable: boolean;
  /** 7 Hızlı satışta kapanışta yazdır. */
  printOnCloseQuick: boolean;
  /** 8 Paket servis çıktısı onaylanınca gelsin (POS-7 olayı). */
  printOnDeliveryConfirm: boolean;
  /** 9 Mutfak fişinde küçük yazı. */
  kitchenSmallFont: boolean;
  /** 10 Menü ürünlerini tek satırda birleştir (ürün bayrağı `printAsSingleLine` de bunu yapar). */
  setMenuSingleLine: boolean;
  /** 11 Hesap yazdırılınca masa rengi değişsin (5 dk nötr; masa "hesap istendi"). */
  billPrintedColor: boolean;
  /** 12 Fişte fiş (adisyon) numarası. */
  receiptNumber: boolean;
  /** 13 Fişte personel adı. */
  staffName: boolean;
  /** 14 Adisyon yazdırırken notları göster. */
  notesOnBill: boolean;
  // ---- Genel bölümden ----
  /** 15 Hızlı satışta ürünleri mutfağa gönder/yazdır (KDS ve numaratörü etkiler). */
  quickSaleKitchen: boolean;
  /** Marş (kurs) sistemi. */
  coursesEnabled: boolean;
  /** Marş adları (1. marş = ilk ad). */
  courseNames: string[];
  /** Menü bileşenlerini kendi istasyonlarına ayrı kart/fiş olarak böl. */
  splitSetComponents: boolean;
  /** Sipariş zil numarası: OFF, TICKET (adisyon no), MANUAL (garson girer). */
  callNumberMode: 'OFF' | 'TICKET' | 'MANUAL';
  /** Ürünün kendi yazıcısı istasyon yönlendirmesinden önce (`use_own_printers_on_products`). */
  useOwnPrinters: boolean;
  /** Gel-al siparişinde yazdır. */
  printOnTakeaway: boolean;
  /** Yeni kuver eklenince yazdır. */
  printOnNewCover: boolean;
  /** Tek fiş: aynı istasyonun kalemleri tek fişte (kapalıysa kalem başına fiş). */
  singleTicket: boolean;
  /** Kapanışta müşteri nüshası. */
  customerCopy: boolean;
  /** Yazıcıya serbest mesaj (200 karakter). */
  printerMessages: boolean;
  /** Mutfak fişinde fiyat yok; adisyon fişinde KDV tablosu. */
  taxTableOnBill: boolean;
  // ---- Kuyruk ----
  /** Deneme hakkı (iş başına). */
  maxAttempts: number;
  /** Art arda bu kadar hatadan sonra yedek yazıcıya aktar. */
  failoverAfter: number;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettingsValues = {
  printOnOrder: true,
  logoOnReceipt: false,
  printOnTableMove: true,
  printOnMerge: true,
  printOnVoid: true,
  printOnCloseTable: false,
  printOnCloseQuick: false,
  printOnDeliveryConfirm: true,
  kitchenSmallFont: false,
  setMenuSingleLine: false,
  billPrintedColor: true,
  receiptNumber: true,
  staffName: true,
  notesOnBill: true,
  quickSaleKitchen: true,
  coursesEnabled: false,
  courseNames: ['Başlangıç', 'Ana yemek', 'Tatlı'],
  splitSetComponents: true,
  callNumberMode: 'TICKET',
  useOwnPrinters: true,
  printOnTakeaway: true,
  printOnNewCover: false,
  singleTicket: true,
  customerCopy: false,
  printerMessages: true,
  taxTableOnBill: true,
  maxAttempts: 6,
  failoverAfter: 2,
};

/**
 * Bir olay ve kanal için uygulanan kurallar (etkin olanlar, kopya sayısıyla).
 * Kurallar boşsa ayarlardan türetilen varsayılan kurallar kullanılır.
 */
export function targetsFor(rules: PrintRule[], event: PrintEvent, channel: PrintChannel): PrintRule[] {
  return rules.filter((r) => r.enabled && r.event === event && (!r.channels.length || r.channels.includes(channel)));
}
