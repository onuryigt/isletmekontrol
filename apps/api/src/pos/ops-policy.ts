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
 * bir onaycı onaylar). İade ayrıdır: işletme ayarı kapatmadıkça iade kuralı
 * onaycıyı da bağlar, yalnız hesap sahibi beklemez. Alınmış ödemeyi silmek de
 * (ayrı ayarla) aynı iade sınırına uyar. Onaylayan kişide hem POS_APPROVE hem
 * işlemin yetkisi bulunmalıdır ve isteyenle aynı kişi olamaz.
 */

import { tmsg } from '../i18n/msg';
import { moneyText } from './money';

/** Onay kuralı işlemleri: Kardo'nun 7 işlemi + iade; POS-5: ödeme düzenleme ve yeniden açma. */
export const APPROVAL_ACTIONS = ['LINE_VOID', 'TICKET_CANCEL', 'TREAT', 'PRICE_DROP', 'PAYMENT_DELETE', 'WASTE', 'DISCOUNT', 'REFUND', 'PAYMENT_EDIT', 'REOPEN'] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
/**
 * Yanıtı kaybolan ödeme "alınmadı" diye kapatıldı: aynı kimlikle gelen ödeme artık işlenmez.
 * Onayı kurala bağlı değildir; bu yüzden `APPROVAL_ACTIONS` içinde yer almaz (o liste kural ekranını besler).
 */
export const PAYMENT_ABANDONED = 'PAYMENT_ABANDONED';
/** Kapatılmış ödemenin kartı çekilmişti, tutar ödeme cihazından iade ya da iptal edildi (yetkili onaylı beyan). Kimliği `payload.of`. */
export const DEVICE_RETURNED = 'PAYMENT_DEVICE_RETURNED';
/** Başka personelin ayrı cihazdan çektiği kartın ödeme olarak yazılması. Onayı kurala bağlı değildir. */
export const CHARGE_RECORD = 'CHARGE_RECORD';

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

/** Onay kapısından geçen işlemler: kural işlemleri + taşıma/birleştirme + fiyat artırma (POS-4b; yalnız yetki). */
export type GateAction = ApprovalAction | 'MOVE_TABLE' | 'MERGE' | 'MOVE_LINES' | 'PRICE_INCREASE';

/** İşlem → gereken yetki. */
export const ACTION_PERMISSION: Record<GateAction, string> = {
  LINE_VOID: 'POS_VOID',
  // Adisyon iptali kendi yetkisiyle (kalem iptalinden ayrı; Kardo'da da ayrı işlemdir).
  TICKET_CANCEL: 'POS_TICKET_CANCEL',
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
  // POS-4b: fiyat düşürme POS_PRICE_OVERRIDE, artırma POS_PRICE_INCREASE.
  PRICE_INCREASE: 'POS_PRICE_INCREASE',
};

/** Kural ve limit dışı (yalnız yetki) işlemlerin adı. */
export const GATE_ONLY_LABEL: Record<Exclude<GateAction, ApprovalAction>, string> = { MOVE_TABLE: 'Masa taşıma', MERGE: 'Birleştirme', MOVE_LINES: 'Ürün taşıma', PRICE_INCREASE: 'Fiyat artırma' };

/** ROLE (POS-4b): rolü kısıtlı indirim türünü rolü listede olmayan kişi uygular. */
export type ApprovalReason = 'PERMISSION' | 'LIMIT' | 'RULE' | 'ROLE';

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
  action: GateAction;
  /** Açıklamalardaki tutarların para birimi; boşsa lira. */
  currency?: string;
  /** İşlemin parasal etkisi (kuruş). */
  amount: number;
  /** İndirim ya da fiyat düşüşü yüzdesi (tam yüzde). */
  percent?: number;
  hasPermission: boolean;
  isApprover: boolean;
  limit: (RoleLimitValues & { /** Kişiye özel girilmiş alanlar. */ personal?: (keyof RoleLimitValues)[] }) | null;
  /** Bugün bu kişinin aynı türde yaptıkları (günlük limit). */
  usedToday?: { amount: number; count: number };
  /** Bu işlemdeki kalem sayısı; boşsa 1. */
  count?: number;
  rule: { enabled: boolean; threshold: number } | null;
  /** İade kuralı onay yetkisi olan bu kişiye de uygulanır. */
  bindsApprover?: boolean;
  /** Aynı satışta bugün daha önce iade edilen tutar: eşik toplamla karşılaştırılır. */
  refundedToday?: number;
  /** Aynı satışta bugün silinen alınmış ödemeler: iadelerle birlikte toplanır. */
  voidedToday?: number;
  /** Silinen ödemenin bahşişi: müşteriye ödemeyle birlikte döner, sınıra girer. */
  tip?: number;
  /** Alınmış ödemeyi silmede iade kuralı (hesap sahibi hariç herkese). */
  payoutRule?: { enabled: boolean; threshold: number } | null;
}

/** Aynı satıştan bugün çıkan parayla birlikte iade sınırı aşılıyor mu. */
export const overRefundLimit = (rule: { enabled: boolean; threshold: number } | null | undefined, amount: number, before: number) => !!rule?.enabled && amount > 0 && before + amount >= rule.threshold;


export function decide(i: DecisionInput): Decision {
  const tl = (k: number) => moneyText(k, i.currency);
  const reasons = new Set<ApprovalReason>();
  const details: string[] = [];
  if (!i.hasPermission) {
    reasons.add('PERMISSION');
    details.push('Bu işlem için yetkiniz yok.');
  }
  if (!i.isApprover) {
    const l = i.limit;
    if (l) {
      const from = (k: keyof RoleLimitValues) => (l.personal?.includes(k) ? 'Kişi limiti' : 'Rol limiti');
      if (i.action === 'DISCOUNT') {
        if (l.maxDiscountPercent !== null && (i.percent ?? 0) > l.maxDiscountPercent) {
          reasons.add('LIMIT');
          details.push(`${from('maxDiscountPercent')}: indirim en çok %${l.maxDiscountPercent}.`);
        }
        if (l.maxDiscountAmount !== null && i.amount > l.maxDiscountAmount) {
          reasons.add('LIMIT');
          details.push(`${from('maxDiscountAmount')}: indirim en çok ${tl(l.maxDiscountAmount)}.`);
        }
      }
      if (i.action === 'TREAT' && l.maxTreatDaily !== null && (i.usedToday?.amount ?? 0) + i.amount > l.maxTreatDaily) {
        reasons.add('LIMIT');
        details.push(`${from('maxTreatDaily')}: günde en çok ${tl(l.maxTreatDaily)} ikram (bugün ${tl(i.usedToday?.amount ?? 0)}).`);
      }
      if (i.action === 'LINE_VOID' || i.action === 'WASTE' || i.action === 'TICKET_CANCEL') {
        if (l.maxVoidCountDaily !== null && (i.usedToday?.count ?? 0) + (i.count ?? 1) > l.maxVoidCountDaily) {
          reasons.add('LIMIT');
          details.push(`${from('maxVoidCountDaily')}: günde en çok ${l.maxVoidCountDaily} iptal (bugün ${i.usedToday?.count ?? 0}).`);
        }
        if (l.maxVoidAmountDaily !== null && (i.usedToday?.amount ?? 0) + i.amount > l.maxVoidAmountDaily) {
          reasons.add('LIMIT');
          details.push(`${from('maxVoidAmountDaily')}: günde en çok ${tl(l.maxVoidAmountDaily)} iptal.`);
        }
      }
      if (i.action === 'PRICE_DROP' && l.maxPriceDropPercent !== null && (i.percent ?? 0) > l.maxPriceDropPercent) {
        reasons.add('LIMIT');
        details.push(`${from('maxPriceDropPercent')}: fiyat en çok %${l.maxPriceDropPercent} düşürülebilir.`);
      }
    }
  }
  const before = (i.refundedToday ?? 0) + (i.voidedToday ?? 0);
  const out = i.amount + (i.tip ?? 0);
  const totalToday = () => i.voidedToday
    ? tmsg('Bu satışta bugün iade edilen ve silinen ödemelerin toplamı {tutar} oluyor.', { tutar: tl(before + out) })
    : `Bu satışta bugünkü iadelerin toplamı ${tl(before + i.amount)} oluyor.`;
  if (!i.isApprover || (i.action === 'REFUND' && i.bindsApprover)) {
    if (i.rule?.enabled && (i.action === 'REFUND' ? before : 0) + i.amount >= i.rule.threshold && i.amount > 0) {
      reasons.add('RULE');
      details.push(i.rule.threshold > 0 ? `İşletme kuralı: ${tl(i.rule.threshold)} ve üstü onay ister.` : 'İşletme kuralı: bu işlem her zaman onay ister.');
      if (i.action === 'REFUND' && before && i.rule.threshold > 0) details.push(totalToday());
    }
  }
  if (i.payoutRule && overRefundLimit(i.payoutRule, out, before)) {
    reasons.add('RULE');
    details.push(i.payoutRule.threshold > 0
      ? tmsg('Alınmış ödemeyi silmek iade gibidir: {tutar} ve üstü onay ister.', { tutar: tl(i.payoutRule.threshold) })
      : tmsg('Alınmış ödemeyi silmek iade gibidir: her zaman onay ister.'));
    if (i.tip) details.push(tmsg('Ödemeyle birlikte {tutar} bahşiş de geri verilir.', { tutar: tl(i.tip) }));
    if (before && i.payoutRule.threshold > 0) details.push(totalToday());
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

/**
 * d1c (Kardo çizelgesi §6.4.1, K kod/A:82, 87): adisyon notu varken ayardan
 * gelen açıklama zorunluluğu bu işlemlerde karşılanmış sayılır (ikram, iptal,
 * zayi, adisyon iptali). Sebebin kendisi açıklama isterse ("Diğer") sayılmaz;
 * indirim ve fiyat değiştirmede de sayılmaz (tutara özgü gerekçe ister).
 */
export const TICKET_NOTE_COVERS: readonly ReasonKind[] = ['TREAT', 'VOID', 'WASTE', 'CANCEL'];

/** İşlem türü → olay günlüğündeki komut türleri (günlük limit sayımı). */
export const DAILY_EVENT_TYPES: Partial<Record<ApprovalAction, string[]>> = {
  TREAT: ['TREAT'],
  LINE_VOID: ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'],
  WASTE: ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'],
  TICKET_CANCEL: ['VOID_LINE', 'WASTE_LINE', 'CANCEL_TICKET'],
  // POS-5
  PAYMENT_DELETE: ['PAYMENT_VOID'],
  REFUND: ['REFUND', 'PAYMENT_RETURN'],
};

/** Birleştirmenin geri alınabileceği süre. */
export const MERGE_UNDO_MS = 30 * 60_000;

// ---- POS-4b: geri alma ----

/** Kalem çıkarma/iptal/zayiyi geri alma süresi (sunucu): terminal düğmeyi 5 sn gösterir, kalanı ağ gecikmesi payı. */
export const UNDO_REMOVE_MS = 15_000;
export const UNDO_REMOVE_BUTTON_SECONDS = 5;
/** Ürün ve masa taşımayı geri alma süresi (birleştirmeyle aynı). */
export const MOVE_UNDO_MS = MERGE_UNDO_MS;
/** Geri alınabilen olaylar → geri alma komutu. */
export const UNDO_OF: Record<string, 'UNDO_REMOVE' | 'UNDO_MOVE'> = {
  REMOVE_LINE: 'UNDO_REMOVE',
  VOID_LINE: 'UNDO_REMOVE',
  WASTE_LINE: 'UNDO_REMOVE',
  MOVE_LINES: 'UNDO_MOVE',
  MOVE_TABLE: 'UNDO_MOVE',
};

/** Geri alma süresi geçti mi. */
export function undoExpired(eventAt: Date, now: Date, windowMs: number): boolean {
  return now.getTime() - eventAt.getTime() > windowMs;
}
