/**
 * Satış ekranı işlem kuralları (POS-4) — panel: servis ücreti ve izinli
 * indirim oranları, indirim türleri, sebep listeleri, onay kuralları, rol
 * limitleri ve işlem günlüğü ("şüpheli işlemler"). Tutarlar kuruş; yüzdeli
 * servis ücreti ve yüzdeli indirim türü on binde (1000 = %10); rol
 * limitlerindeki ve izinli oranlardaki yüzdeler tam yüzde.
 */
import { useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import type { BranchRule, OpsBranch } from './posApprovals';
import { fmtMoney } from './format';
import { parseTl } from './posHub';
import { useSession } from './session';
import { currentLocale, t as translate, tx } from '../i18n';

// ---- Tipler ----

export type ServiceChargeKind = 'NONE' | 'FIXED' | 'PERCENT' | 'PER_GUEST';
export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
export type ReasonKindKey = 'VOID' | 'WASTE' | 'TREAT' | 'CANCEL' | 'DISCOUNT' | 'PRICE' | 'UNPAID' | 'REFUND' | 'PAYMENT_VOID' | 'REOPEN';
export type OpsDiscountType = 'PERCENT' | 'AMOUNT';
export type DiscountScope = 'ANY' | 'LINE' | 'TICKET';
export type ApprovalActionKey = 'LINE_VOID' | 'TICKET_CANCEL' | 'TREAT' | 'PRICE_DROP' | 'PAYMENT_DELETE' | 'WASTE' | 'DISCOUNT' | 'REFUND' | 'PAYMENT_EDIT' | 'REOPEN';

export interface OpsPolicy {
  serviceChargeType: ServiceChargeKind;
  /** FIXED, PER_GUEST: kuruş; PERCENT: on binde. */
  serviceChargeValue: number;
  serviceChargeAuto: boolean;
  serviceChargeOrderTypes: OrderType[];
  /** Tam yüzde (10 = %10). */
  allowedDiscountRates: number[];
  onlyDefinedDiscounts: boolean;
  // ---- POS-5 (eski sunucuda yok) ----
  accountsEnabled?: boolean;
  tipDistribution?: 'TAKER' | 'WAITER' | 'POOL';
  branchStaffPoints?: boolean;
  staffNoFreeExtras?: boolean;
  excludeAccountFromAvg?: boolean;
  excludeTreatFromAvg?: boolean;
  updatedByName?: string | null;
  updatedAt?: string | null;
}

export interface OpsReason {
  id: string;
  kind: ReasonKindKey;
  name: string;
  needsNote: boolean;
  sortOrder: number;
  archived: boolean;
  /** POS-4b: zayi nedenleri stoktaki zayi nedenleriyle ortak (STOCK). */
  source?: 'POS' | 'STOCK';
  /** POS-4b: stokta yerleşik neden (ör. "Diğer"). */
  builtin?: boolean;
}

/** Kategoriye göre oran, on binde; 0: bu kategori indirilmez. */
export interface OpsCategoryRate { categoryId: string; value: number }

export interface OpsDiscount {
  id: string;
  name: string;
  type: OpsDiscountType;
  /** PERCENT: on binde; AMOUNT: kuruş. */
  value: number;
  scope: DiscountScope;
  sortOrder: number;
  archived: boolean;
  // ---- POS-4b ----
  /** Yüzdeli türde tek seferde en çok indirim (kuruş); null: sınırsız. */
  maxAmount?: number | null;
  /** Uygulanırken açıklama zorunlu. */
  noteRequired?: boolean;
  /** Hangi çalışan için yapıldığı ve referans numarası zorunlu; eski sunucuda yoktur. */
  staffRequired?: boolean;
  referenceRequired?: boolean;
  /** Yalnız bu roller onaysız uygular; boş: herkes. */
  roleIds?: string[];
  /** Pasif tür satış ekranında görünmez (arşivden farklı: listede kalır). */
  active?: boolean;
  /** Geçerli olduğu şubeler; boş: hepsi. Kapsam alanları eski sunucuda yoktur. */
  branchIds?: string[];
  categoryRates?: OpsCategoryRate[];
  nameI18n?: Record<string, string> | null;
  /** Son 30 gün kullanım. */
  usage?: { count: number; amount: number };
}

export interface OpsRule {
  action: ApprovalActionKey;
  label: string;
  enabled: boolean;
  /** Kuruş; bu tutar ve üstü onay ister. 0 = her zaman. */
  threshold: number;
  permission: string;
  laterStage: string | null;
}

export interface RoleLimitValues {
  /** Tam yüzde. */
  maxDiscountPercent: number | null;
  /** Kuruş. */
  maxDiscountAmount: number | null;
  /** Kuruş (günlük ikram toplamı). */
  maxTreatDaily: number | null;
  /** Adet (günlük iptal/zayi). */
  maxVoidCountDaily: number | null;
  /** Kuruş (günlük iptal/zayi toplamı). */
  maxVoidAmountDaily: number | null;
  /** Tam yüzde. */
  maxPriceDropPercent: number | null;
}

export interface OpsRoleLimit extends RoleLimitValues {
  roleId: string;
  roleName: string;
  /** Rol POS_APPROVE taşıyor: limit ve kural uygulanmaz. */
  approver: boolean;
}

/** Kişiye özel limit: dolu alan rolünkinin yerine geçer. */
export interface OpsMemberLimit {
  membershipId: string;
  name: string;
  roleId: string;
  roleName: string;
  limit: (RoleLimitValues & { updatedByName: string | null; updatedAt: string | null }) | null;
}

export interface OpsAdmin {
  /** Limitin geçtiği kişiler; alan yoksa sunucu eskidir. */
  memberLimits?: OpsMemberLimit[];
  /** Sunucu sebep önerilerini veriyor; eski sunucuda yok. */
  reasonSuggestions?: true;
  business: { id: string; name: string };
  policy: OpsPolicy;
  reasonKinds: { key: ReasonKindKey; label: string }[];
  reasons: OpsReason[];
  defaultReasons: Partial<Record<ReasonKindKey, string[]>>;
  discounts: OpsDiscount[];
  /** Kategori oranı olan indirimde üst sınır da kullanılabilir (eski sunucuda yok). */
  discountRateCap?: boolean;
  rules: OpsRule[];
  /** İade kuralı onay yetkisi olan kişiye de uygulanıyor mu (eski sunucuda yok). */
  refundSecondApproval?: { enabled: boolean; canTurnOff: boolean };
  /** Alınmış ödemeyi silmek de iade sınırında onay istiyor mu (eski sunucuda yok). */
  paymentVoidApproval?: { enabled: boolean; canTurnOff: boolean };
  limits: OpsRoleLimit[];
  mergeUndoMinutes: number;
  /** POS-4b: şube kuralları (o işlem için işletme kuralını ezer). */
  branchRules?: BranchRule[];
  /** POS-4b: şubeler ve her birinde onay verebilecek (PIN'i olan) kişi sayısı. */
  branches?: OpsBranch[];
  /** POS-4b: işletme genelinde onay verebilecek kişi sayısı. */
  approverCount?: number;
  /** POS-4b: sebep listesinin kaynağı (WASTE: STOCK = stoktaki zayi nedenleri). */
  reasonSources?: Partial<Record<ReasonKindKey, 'POS' | 'STOCK'>>;
  /** POS-4b: indirim türü rol kısıtı için roller. */
  roles?: { id: string; name: string }[];
}

export interface OpsLogFlag {
  key: string;
  label: string;
}

export interface OpsLogEvent {
  id: string;
  at: string;
  type: string;
  label: string;
  branchName: string | null;
  ticketId: string | null;
  ticketNumber: number | string | null;
  tableName: string | null;
  actorName: string;
  amount: number | null;
  reason: string | null;
  note: string | null;
  detail: Record<string, unknown> | null;
  approvalMethod?: string | null;
  approverName: string | null;
  approvalReasons: string[];
  flags: OpsLogFlag[];
  /** POS-4b: ikramda reçete maliyeti (kuruş); yoksa costNote ("Reçete yok"). */
  cost?: number | null;
  costNote?: string | null;
  /** POS-4b: işlem geri alındıysa zamanı. */
  undoneAt?: string | null;
}

export interface OpsStaffSummary {
  name: string;
  counts: Record<string, number>;
  amounts: Record<string, number>;
  approved: number;
  flagged: number;
}

export interface OpsLog {
  from: string;
  to: string;
  events: OpsLogEvent[];
  truncated: boolean;
  byStaff: OpsStaffSummary[];
  flagLabels: Record<string, string>;
  typeLabels: Record<string, string>;
}

// ---- Adresler ve sorgular ----

/** Kural değişince panel verisi yeniden okunur. */
export const POS_OPS_INVALIDATE = ['pos-ops'];

export function usePosOps(businessId: string | undefined) {
  const { api, accountId } = useSession();
  const path = `/pos/ops${financeQs({ businessId })}`;
  return useQuery({ queryKey: ['pos-ops', accountId, path], queryFn: () => api.get<OpsAdmin>(path), enabled: !!accountId && !!businessId });
}

export interface ReasonSuggestions { days: number; suggestions: { kind: string; text: string; uses: number; days: number }[]; unused: { id: string; kind: string; name: string }[] }

/** `enabled`: sunucu öneriyi biliyor (`reasonSuggestions`). */
export function useReasonSuggestions(businessId: string, enabled: boolean) {
  const { api, accountId } = useSession();
  const path = `/pos/ops/reasons/suggestions${financeQs({ businessId })}`;
  return useQuery({ queryKey: ['pos-ops', accountId, path], queryFn: () => api.get<ReasonSuggestions>(path), enabled: enabled && !!accountId });
}

export interface OpsLogParams {
  businessId: string | undefined;
  branchId?: string;
  /** "YYYY-MM-DD" (yerel gün). */
  from: string;
  to: string;
  suspicious?: boolean;
}

/** Günlük sorgusunun adresi: günler yerel gün başı/sonu olarak gönderilir. */
export function opsLogPath(p: OpsLogParams): string {
  return `/pos/ops/log${financeQs({ businessId: p.businessId, branchId: p.branchId, from: dayStartIso(p.from), to: dayEndIso(p.to), suspicious: p.suspicious ? 'true' : undefined })}`;
}

export function usePosOpsLog(p: OpsLogParams, enabled = true) {
  const { api, accountId } = useSession();
  const path = opsLogPath(p);
  return useQuery({
    queryKey: ['pos-ops-log', accountId, path],
    queryFn: () => api.get<OpsLog>(path),
    enabled: !!accountId && !!p.businessId && enabled,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId ? prev : undefined),
  });
}

function dayStartIso(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}

function dayEndIso(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
}

// ---- Etiketler ----

export const SERVICE_CHARGE_LABEL: Record<ServiceChargeKind, string> = {
  NONE: tx('Servis ücreti yok'),
  FIXED: tx('Sabit tutar (adisyon başına)'),
  PERCENT: tx('Yüzde (adisyon tutarından)'),
  PER_GUEST: tx('Kişi başı tutar'),
};

export const SERVICE_CHARGE_HINT: Record<ServiceChargeKind, string> = {
  NONE: tx('Adisyonlara servis ücreti eklenmez.'),
  FIXED: tx('Her adisyona bir kez eklenir.'),
  PERCENT: tx('İndirimlerden sonraki adisyon tutarı üzerinden hesaplanır.'),
  PER_GUEST: tx('Adisyondaki kişi sayısıyla çarpılır; kişi sayısı girilmemişse satış ekranı sorar.'),
};

export const ORDER_TYPES: OrderType[] = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'];
export const ORDER_TYPE_TEXT: Record<OrderType, string> = { DINE_IN: tx('Masada'), TAKEAWAY: tx('Gel-al'), DELIVERY: tx('Paket servis') };

export const DISCOUNT_SCOPE_LABEL: Record<DiscountScope, string> = {
  ANY: tx('Kalemde ve adisyonda'),
  LINE: tx('Yalnız kalemde'),
  TICKET: tx('Yalnız adisyonun tamamında'),
};

export const LIMIT_FIELDS: { key: keyof RoleLimitValues; label: string; unit: 'percent' | 'money' | 'count'; hint: string }[] = [
  { key: 'maxDiscountPercent', label: tx('İndirim en çok'), unit: 'percent', hint: tx('Tek seferde yapılabilecek en yüksek indirim yüzdesi.') },
  { key: 'maxDiscountAmount', label: tx('İndirim tutarı en çok'), unit: 'money', hint: tx('Tek seferde yapılabilecek en yüksek indirim tutarı.') },
  { key: 'maxTreatDaily', label: tx('Günlük ikram'), unit: 'money', hint: tx('Kişinin bir günde yapabileceği ikramların toplam tutarı.') },
  { key: 'maxVoidCountDaily', label: tx('Günlük iptal adedi'), unit: 'count', hint: tx('Kalem iptali, zayi ve adisyon iptali birlikte sayılır.') },
  { key: 'maxVoidAmountDaily', label: tx('Günlük iptal tutarı'), unit: 'money', hint: tx('Kalem iptali, zayi ve adisyon iptalinin günlük toplamı.') },
  { key: 'maxPriceDropPercent', label: tx('Fiyat düşürme en çok'), unit: 'percent', hint: tx('Satışta fiyat bu yüzdeden fazla düşürülemez.') },
];

export const LIMIT_KEYS = LIMIT_FIELDS.map((f) => f.key);

// ---- Para ve yüzde ----

/** Kuruş → giriş metni: 2500 → "25", 1250 → "12,50", 0 → "0". */
export function kurusInput(kurus: number): string {
  const whole = Math.trunc(kurus / 100);
  const rest = Math.abs(kurus % 100);
  return `${whole}${rest ? `,${String(rest).padStart(2, '0')}` : ''}`;
}

/** TL girişi → kuruş (eksi olamaz); boş ya da geçersizse null. */
export function kurusOf(text: string): number | null {
  const tl = parseTl(text);
  if (tl === null || tl < 0) return null;
  return Math.round(tl * 100);
}

/** On binde → giriş metni: 1000 → "10", 1250 → "12,5". */
export function bpInput(bp: number): string {
  return String(bp / 100).replace('.', ',');
}

/** Yüzde girişi ("%12,5", "10") → on binde; 0 < değer ≤ 100 değilse null. */
export function bpOf(text: string): number | null {
  const t = text.trim().replace('%', '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 100);
  return v > 0 && v <= 10_000 ? v : null;
}

/** On binde → "%12,5". */
export function bpText(bp: number): string {
  return `%${(bp / 100).toLocaleString(currentLocale(), { maximumFractionDigits: 2 })}`;
}

/** Tam yüzde girişi (0-100) → sayı; geçersizse null. */
export function wholePercentOf(text: string, min = 0): number | null {
  const t = text.trim().replace('%', '');
  if (!/^\d{1,3}$/.test(t)) return null;
  const v = Number(t);
  return v >= min && v <= 100 ? v : null;
}

/** Servis ücreti değeri metni: "%10", "₺25,00", "kişi başı ₺15,00". */
export function serviceChargeText(p: Pick<OpsPolicy, 'serviceChargeType' | 'serviceChargeValue'>): string {
  switch (p.serviceChargeType) {
    case 'NONE':
      return translate('Yok');
    case 'PERCENT':
      return bpText(p.serviceChargeValue);
    case 'FIXED':
      return fmtMoney(p.serviceChargeValue);
    case 'PER_GUEST':
      return translate('kişi başı {tutar}', { tutar: fmtMoney(p.serviceChargeValue) });
  }
}

/** İndirim türünün değeri: "%10" ya da "₺25,00". */
export function discountValueText(d: Pick<OpsDiscount, 'type' | 'value' | 'categoryRates'>): string {
  if (d.categoryRates?.length) return d.value ? translate('{oran} · kategoriye göre değişir', { oran: bpText(d.value) }) : translate('Kategoriye göre');
  return d.type === 'PERCENT' ? bpText(d.value) : fmtMoney(d.value);
}

/** Onay kuralının eşik metni. */
export function thresholdText(threshold: number): string {
  return threshold > 0 ? translate('{tutar} ve üstü onay ister', { tutar: fmtMoney(threshold) }) : translate('Her zaman onay ister');
}

// ---- Günlük ----

/** Onay nedeni (sunucudaki ApprovalReason). */
export const APPROVAL_REASON_TEXT: Record<string, string> = {
  ROLE: tx('rol kısıtı'),
  PERMISSION: tx('yetkisi yok'),
  LIMIT: tx('limit'),
  RULE: tx('işletme kuralı'),
};

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Olay ayrıntısının kısa metni: "2 × Latte", "₺85,00 → ₺60,00", "Bahçe 3 → Salon 5". */
export function eventDetailText(e: Pick<OpsLogEvent, 'type' | 'detail'>): string {
  const d = obj(e.detail);
  if (!d) return '';
  const parts: string[] = [];
  const name = typeof d.name === 'string' ? d.name : null;
  const qty = typeof d.quantity === 'number' ? d.quantity : null;
  if (name) parts.push(qty && qty !== 1 ? `${qty.toLocaleString(currentLocale())} × ${name}` : name);
  if (e.type === 'PRICE_OVERRIDE' && typeof d.from === 'number' && typeof d.to === 'number') parts.push(`${fmtMoney(d.from)} → ${fmtMoney(d.to)}`);
  if (e.type === 'DISCOUNT') {
    if (typeof d.discountName === 'string') parts.push(d.discountName);
    if (typeof d.percent === 'number') parts.push(`%${d.percent.toLocaleString(currentLocale(), { maximumFractionDigits: 1 })}`);
    if (d.scope === 'TICKET' && !name) parts.push(translate('adisyonun tamamı'));
  }
  if (e.type === 'MOVE_TABLE') {
    const from = obj(d.from);
    const to = obj(d.to);
    const toName = to && typeof to.name === 'string' ? to.name : null;
    if (toName) parts.push(`${from && typeof from.name === 'string' ? from.name : translate('Masasız')} → ${toName}`);
  }
  if (e.type === 'MERGE') {
    const into = obj(d.into);
    if (into && into.number != null) parts.push(translate('#{no} adisyonuna', { no: String(into.number) }));
  }
  if (e.type === 'MOVE_LINES') {
    const to = obj(d.to);
    if (to && to.number != null) parts.push(translate('#{no} adisyonuna', { no: `${String(to.number)}${typeof to.tableName === 'string' ? ` (${to.tableName})` : ''}` }));
  }
  if (e.type === 'TAKEOVER') {
    const from = obj(d.from);
    if (from && typeof from.name === 'string') parts.push(translate('{name} kişisinden', { name: from.name }));
  }
  return parts.join(' · ');
}

/** İşlemin gerektirdiği yetkinin adı (onay kuralı satırında). */
export const OPS_PERMISSION_TEXT: Record<string, string> = {
  POS_VOID: tx('kalem iptali yetkisi'),
  POS_TICKET_CANCEL: tx('adisyon iptali yetkisi'),
  POS_TREAT: tx('ikram yetkisi'),
  POS_PRICE_OVERRIDE: tx('fiyat düşürme yetkisi'),
  POS_PRICE_INCREASE: tx('fiyat artırma yetkisi'),
  POS_WASTE: tx('zayi yetkisi'),
  POS_DISCOUNT: tx('indirim yetkisi'),
  // POS-5
  POS_PAYMENT_VOID: tx('ödeme silme yetkisi'),
  POS_PAYMENT_EDIT: tx('ödeme düzenleme yetkisi'),
  POS_REFUND: tx('iade yetkisi'),
  POS_REOPEN: tx('yeniden açma yetkisi'),
};

// ---- Limit alanları ----

export const UNIT_ADORN = { percent: '%', money: '₺', count: 'adet' } as const;

export function limitInput(unit: 'percent' | 'money' | 'count', v: number | null): string {
  if (v === null) return '';
  return unit === 'money' ? kurusInput(v) : String(v);
}

/** Limit alanının metni → değer; boş null (sınırsız); geçersizse undefined. */
export function limitValue(unit: 'percent' | 'money' | 'count', text: string): number | null | undefined {
  if (text.trim() === '') return null;
  if (unit === 'money') return kurusOf(text) ?? undefined;
  if (unit === 'percent') return wholePercentOf(text) ?? undefined;
  const t = text.trim();
  return /^\d{1,5}$/.test(t) && Number(t) <= 10_000 ? Number(t) : undefined;
}
