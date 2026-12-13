/**
 * POS-4: adisyon işlemlerinin yetki, rol limiti ve onay kuralı kararı (saf
 * mantık). Bir işlem üç sebepten yerinde onaya düşer:
 *
 * - PERMISSION: kişinin işlemin yetkisi yok;
 * - LIMIT: rol limitini aşıyor (tek işlem ya da günlük toplam);
 * - RULE: işletmenin onay kuralı açık ve tutar eşiğe eşit ya da büyük
 *   (eşik 0 = her zaman; Kardo'nun kuralı).
 *
 * POS_APPROVE yetkisi olan kişi (onaycı) kendi işleminde kurallardan ve rol
 * limitlerinden muaftır; yine de işlemin kendi yetkisi gerekir (yoksa başka
 * bir onaycı onaylar). Onaylayan kişide hem POS_APPROVE hem işlemin yetkisi
 * bulunmalıdır ve isteyenle aynı kişi olamaz.
 */

/** Onay kuralı işlemleri: Kardo'nun 7 işlemi + iade; POS-5: ödeme düzenleme ve yeniden açma. */
export const APPROVAL_ACTIONS = ['LINE_VOID', 'TICKET_CANCEL', 'TREAT', 'PRICE_DROP', 'PAYMENT_DELETE', 'WASTE', 'DISCOUNT', 'REFUND', 'PAYMENT_EDIT', 'REOPEN'] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export const APPROVAL_ACTION_LABEL: Record<ApprovalAction, string> = {
  LINE_VOID: 'Kalem iptali',
  TICKET_CANCEL: 'Adisyon iptali',
  TREAT: 'İkram',
  PRICE_DROP: 'Fiyat düşürme',
  PAYMENT_DELETE: 'Ödeme silme',
  WASTE: 'Zayi',
  DISCOUNT: 'İndirim',
  REFUND: 'İade',
  // POS-5
  PAYMENT_EDIT: 'Ödeme düzenleme',
  REOPEN: 'Yeniden açma',
};

/** İşlem → gereken yetki. */
export const ACTION_PERMISSION: Record<ApprovalAction | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES', string> = {
  LINE_VOID: 'POS_VOID',
  TICKET_CANCEL: 'POS_VOID',
  TREAT: 'POS_TREAT',
  PRICE_DROP: 'POS_PRICE_OVERRIDE',
  PAYMENT_DELETE: 'POS_PAYMENT_VOID',
  WASTE: 'POS_WASTE',
  DISCOUNT: 'POS_DISCOUNT',
  REFUND: 'POS_REFUND',
  // POS-5
  PAYMENT_EDIT: 'POS_PAYMENT_EDIT',
  REOPEN: 'POS_REOPEN',
  MOVE_TABLE: 'POS_MOVE_TABLE',
  MERGE: 'POS_MERGE_TABLE',
  MOVE_LINES: 'POS_MOVE_LINES',
};

export type ApprovalReason = 'PERMISSION' | 'LIMIT' | 'RULE';

export interface RoleLimitValues {
  maxDiscountPercent: number | null;
  maxDiscountAmount: number | null;
  maxTreatDaily: number | null;
  maxVoidCountDaily: number | null;
  maxVoidAmountDaily: number | null;
  maxPriceDropPercent: number | null;
}

export interface Decision {
  required: boolean;
  reasons: ApprovalReason[];
  /** Kullanıcıya gösterilecek açıklamalar (ör. "Rol limiti: en çok %10"). */
  details: string[];
}

export interface DecisionInput {
  action: ApprovalAction | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES';
  /** İşlemin parasal etkisi (kuruş). */
  amount: number;
  /** İndirim ya da fiyat düşüşü yüzdesi (tam yüzde). */
  percent?: number;
  hasPermission: boolean;
  isApprover: boolean;
  limit: RoleLimitValues | null;
  /** Bugün bu kişinin aynı türde yaptıkları (günlük limit). */
  usedToday?: { amount: number; count: number };
  rule: { enabled: boolean; threshold: number } | null;
}

const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;

export function decide(i: DecisionInput): Decision {
  const reasons = new Set<ApprovalReason>();
  const details: string[] = [];
  if (!i.hasPermission) {
    reasons.add('PERMISSION');
    details.push('Bu işlem için yetkiniz yok.');
  }
  if (!i.isApprover) {
    const l = i.limit;
    if (l) {
      if (i.action === 'DISCOUNT') {
        if (l.maxDiscountPercent !== null && (i.percent ?? 0) > l.maxDiscountPercent) {
          reasons.add('LIMIT');
          details.push(`Rol limiti: indirim en çok %${l.maxDiscountPercent}.`);
        }
        if (l.maxDiscountAmount !== null && i.amount > l.maxDiscountAmount) {
          reasons.add('LIMIT');
          details.push(`Rol limiti: indirim en çok ${tl(l.maxDiscountAmount)}.`);
        }
      }
      if (i.action === 'TREAT' && l.maxTreatDaily !== null && (i.usedToday?.amount ?? 0) + i.amount > l.maxTreatDaily) {
        reasons.add('LIMIT');
        details.push(`Rol limiti: günde en çok ${tl(l.maxTreatDaily)} ikram (bugün ${tl(i.usedToday?.amount ?? 0)}).`);
      }
      if (i.action === 'LINE_VOID' || i.action === 'WASTE' || i.action === 'TICKET_CANCEL') {
        if (l.maxVoidCountDaily !== null && (i.usedToday?.count ?? 0) + 1 > l.maxVoidCountDaily) {
          reasons.add('LIMIT');
          details.push(`Rol limiti: günde en çok ${l.maxVoidCountDaily} iptal (bugün ${i.usedToday?.count ?? 0}).`);
        }
        if (l.maxVoidAmountDaily !== null && (i.usedToday?.amount ?? 0) + i.amount > l.maxVoidAmountDaily) {
          reasons.add('LIMIT');
          details.push(`Rol limiti: günde en çok ${tl(l.maxVoidAmountDaily)} iptal.`);
        }
      }
      if (i.action === 'PRICE_DROP' && l.maxPriceDropPercent !== null && (i.percent ?? 0) > l.maxPriceDropPercent) {
        reasons.add('LIMIT');
        details.push(`Rol limiti: fiyat en çok %${l.maxPriceDropPercent} düşürülebilir.`);
      }
    }
    if (i.rule?.enabled && i.amount >= i.rule.threshold && i.amount > 0) {
      reasons.add('RULE');
      details.push(i.rule.threshold > 0 ? `İşletme kuralı: ${tl(i.rule.threshold)} ve üstü onay ister.` : 'İşletme kuralı: bu işlem her zaman onay ister.');
    }
  }
  return { required: reasons.size > 0, reasons: [...reasons], details };
}

// ---- Sebepler ----

export const REASON_KINDS = ['VOID', 'WASTE', 'TREAT', 'CANCEL', 'DISCOUNT', 'PRICE', 'UNPAID', 'REFUND', 'PAYMENT_VOID', 'REOPEN'] as const;
export type ReasonKind = (typeof REASON_KINDS)[number];

export const REASON_KIND_LABEL: Record<ReasonKind, string> = {
  VOID: 'Kalem iptali',
  WASTE: 'Zayi',
  TREAT: 'İkram',
  CANCEL: 'Adisyon iptali',
  DISCOUNT: 'İndirim',
  PRICE: 'Fiyat değişikliği',
  // POS-5
  UNPAID: 'Ödenmez',
  REFUND: 'İade',
  PAYMENT_VOID: 'Ödeme silme',
  REOPEN: 'Yeniden açma',
};

/** İşletme kendi listesini tanımlamadıysa geçen hazır liste. "Diğer" açıklama ister. */
export const DEFAULT_REASONS: Record<ReasonKind, string[]> = {
  VOID: ['Müşteri vazgeçti', 'Yanlış giriş', 'Geç geldi', 'Diğer'],
  WASTE: ['Yere düştü / döküldü', 'Yanlış hazırlandı', 'Bozuk / bayat', 'Müşteri beğenmedi', 'Diğer'],
  TREAT: ['İşletme ikramı', 'Sadık müşteri', 'Gecikme telafisi', 'Personel', 'Diğer'],
  CANCEL: ['Müşteri ayrıldı', 'Yanlış adisyon', 'Deneme', 'Diğer'],
  DISCOUNT: ['Sadık müşteri', 'Şikâyet telafisi', 'Personel', 'Diğer'],
  PRICE: ['Fiyat hatalı', 'Açık fiyatlı ürün', 'Pazarlık', 'Diğer'],
  // POS-5
  UNPAID: ['İşletme hesabı', 'Personel yemeği', 'Müşteri şikâyeti', 'Ödemeden ayrıldı', 'Diğer'],
  REFUND: ['Müşteri iade etti', 'Ürün hatalı', 'Hatalı tahsilat', 'Şikâyet', 'Diğer'],
  PAYMENT_VOID: ['Yanlış yöntem', 'Yanlış tutar', 'Müşteri vazgeçti', 'Diğer'],
  REOPEN: ['Ödeme düzeltme', 'Ürün eklenecek', 'Yanlış kapatıldı', 'Diğer'],
};

export interface ReasonOption {
  id: string | null;
  name: string;
  needsNote: boolean;
}

export function defaultReasonOptions(kind: ReasonKind): ReasonOption[] {
  return DEFAULT_REASONS[kind].map((name) => ({ id: null, name, needsNote: name === 'Diğer' }));
}

/** Sebep → not ayarının anahtarı. */
export const NOTE_SETTING: Record<ReasonKind, 'noteOnVoid' | 'noteOnWaste' | 'noteOnTreat' | 'noteOnCancel' | 'noteOnDiscount' | 'noteOnPriceChange'> = {
  VOID: 'noteOnVoid',
  WASTE: 'noteOnWaste',
  TREAT: 'noteOnTreat',
  CANCEL: 'noteOnCancel',
  DISCOUNT: 'noteOnDiscount',
  PRICE: 'noteOnPriceChange',
  // POS-5: ayrı ayar yok; en yakın ayar geçerli (ödeme silme/iade iptal, ödenmez ikram, yeniden açma adisyon iptali gibi).
  UNPAID: 'noteOnTreat',
  REFUND: 'noteOnVoid',
  PAYMENT_VOID: 'noteOnVoid',
  REOPEN: 'noteOnCancel',
};

/** İşlem türü → olay günlüğündeki komut türleri (günlük limit sayımı). */
export const DAILY_EVENT_TYPES: Partial<Record<ApprovalAction, string[]>> = {
  TREAT: ['TREAT'],
  LINE_VOID: ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'],
  WASTE: ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'],
  TICKET_CANCEL: ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'],
  // POS-5
  PAYMENT_DELETE: ['PAYMENT_VOID'],
  REFUND: ['REFUND'],
};

/** Birleştirmenin geri alınabileceği süre. */
export const MERGE_UNDO_MS = 30 * 60_000;
