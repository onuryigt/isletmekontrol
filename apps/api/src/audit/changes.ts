/**
 * İşlem kaydında değişen alanların eski ve yeni değeri.
 *
 * Yazarken `changed` (tek kaydın alanları) ve `changeRows` (çok satırlı
 * işlemler: toplu fiyat, fatura kalemi, rol izni) kullanılır. Okurken
 * `auditChanges` eski kayıtların öteki biçimlerini de tek listeye çevirir;
 * böylece yayından önce yazılmış kayıt da eski ve yeni değeri gösterir.
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { PERMISSIONS } from '../access/permissions';

type Row = Record<string, unknown>;
export interface ChangeRow {
  /** Değişen satır: ürün, seçenek, rol, izin ya da fatura kalemi. */
  item?: string | null;
  branchId?: string | null;
  channel?: string | null;
  field: string;
  before: unknown;
  after: unknown;
}

/** Tek kayda en çok bu kadar satır yazılır; fazlasının sayısı `changeRowsTotal` alanındadır. */
export const CHANGE_ROWS_MAX = 200;

const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Değişen alanlar; `after` içinde olmayan ya da `undefined` olan alan değişmemiştir. */
export function fieldChanges(old: object | null | undefined, next: object, keys: readonly string[] = Object.keys(next)): Record<string, { before: unknown; after: unknown }> {
  const [before, after] = [old as Row | null | undefined, next as Row];
  const out: Record<string, { before: unknown; after: unknown }> = {};
  for (const k of keys) {
    if (after[k] === undefined || same(before?.[k], after[k])) continue;
    out[k] = { before: before?.[k] ?? null, after: after[k] ?? null };
  }
  return out;
}

/** İşlem kaydına eklenecek `changes`; değişen yoksa alan hiç yazılmaz. */
export function changed(before: object | null | undefined, after: object, keys?: readonly string[]) {
  const changes = fieldChanges(before, after, keys);
  return Object.keys(changes).length ? { changes } : {};
}

/** Satırın değişen alanları, `changeRows` biçiminde. */
export const rowsOf = (at: Pick<ChangeRow, 'item' | 'branchId' | 'channel'>, before: object | null | undefined, after: object, keys?: readonly string[]): ChangeRow[] =>
  Object.entries(fieldChanges(before, after, keys)).map(([field, v]) => ({ ...at, field, ...v }));

/** Çok satırlı değişiklik; satır yoksa alan hiç yazılmaz. */
export function changeRows(rows: ChangeRow[]) {
  if (!rows.length) return {};
  return { changeRows: rows.slice(0, CHANGE_ROWS_MAX), ...(rows.length > CHANGE_ROWS_MAX ? { changeRowsTotal: rows.length } : {}) };
}

/** Kayda sığmadığı için yazılmayan satır sayısı. */
export function omittedRows(meta: unknown): number {
  if (!isRow(meta) || typeof meta.changeRowsTotal !== 'number' || !Array.isArray(meta.changeRows)) return 0;
  return Math.max(0, meta.changeRowsTotal - meta.changeRows.length);
}

// ---- Okuma ----

export type ChangeKind = 'text' | 'money' | 'rateBp' | 'percent' | 'number' | 'bool' | 'date' | 'list' | 'code';

const FIELDS: Record<string, readonly [label: string, kind: ChangeKind]> = {
  name: [tmsg('Ad'), 'text'],
  description: [tmsg('Açıklama'), 'text'],
  price: [tmsg('Fiyat'), 'money'],
  priceDelta: [tmsg('Fiyat farkı'), 'money'],
  taxRateBp: [tmsg('KDV oranı'), 'rateBp'],
  vatRate: [tmsg('KDV oranı'), 'percent'],
  printBill: [tmsg('Hesap fişinde yaz'), 'bool'],
  printKitchen: [tmsg('Mutfak fişinde yaz'), 'bool'],
  active: [tmsg('Etkin'), 'bool'],
  enabled: [tmsg('Etkin'), 'bool'],
  archived: [tmsg('Arşivde'), 'bool'],
  available: [tmsg('Satışta'), 'bool'],
  code: [tmsg('Kod'), 'text'],
  barcode: [tmsg('Barkod'), 'text'],
  category: [tmsg('Kategori'), 'text'],
  openPrice: [tmsg('Açık fiyat'), 'bool'],
  kind: [tmsg('Tür'), 'code'],
  type: [tmsg('Tür'), 'code'],
  status: [tmsg('Durum'), 'code'],
  scope: [tmsg('Kapsam'), 'code'],
  permission: [tmsg('İzin'), 'code'],
  role: [tmsg('Rol'), 'text'],
  roles: [tmsg('Roller'), 'list'],
  units: [tmsg('Birimler'), 'list'],
  // İndirim, promosyon ve servis ücreti
  discountRateBp: [tmsg('İndirim oranı'), 'rateBp'],
  discountAmount: [tmsg('İndirim tutarı'), 'money'],
  effectAmount: [tmsg('Tutar'), 'money'],
  effectType: [tmsg('Etki'), 'code'],
  maxAmount: [tmsg('En çok indirim tutarı'), 'money'],
  noteRequired: [tmsg('Açıklama zorunlu'), 'bool'],
  staffRequired: [tmsg('Personel seçimi zorunlu'), 'bool'],
  referenceRequired: [tmsg('Referans numarası zorunlu'), 'bool'],
  allowedDiscountRates: [tmsg('İzin verilen indirim oranları'), 'list'],
  onlyDefinedDiscounts: [tmsg('Yalnız tanımlı indirimler'), 'bool'],
  serviceChargeType: [tmsg('Servis ücreti türü'), 'code'],
  serviceChargeRateBp: [tmsg('Servis ücreti oranı'), 'rateBp'],
  serviceChargeAmount: [tmsg('Servis ücreti tutarı'), 'money'],
  serviceChargeAuto: [tmsg('Servis ücreti otomatik eklenir'), 'bool'],
  tipDistribution: [tmsg('Bahşiş kuralı'), 'code'],
  threshold: [tmsg('Onay sınırı'), 'money'],
  maxDiscountPercent: [tmsg('En çok indirim oranı'), 'percent'],
  maxDiscountAmount: [tmsg('En çok indirim tutarı'), 'money'],
  maxTreatDaily: [tmsg('Günlük ikram sınırı'), 'money'],
  maxVoidCountDaily: [tmsg('Günlük iptal sayısı sınırı'), 'number'],
  maxVoidAmountDaily: [tmsg('Günlük iptal tutarı sınırı'), 'money'],
  maxPriceDropPercent: [tmsg('En çok fiyat düşürme oranı'), 'percent'],
  minSubtotal: [tmsg('En az adisyon tutarı'), 'money'],
  startsAt: [tmsg('Başlangıç'), 'date'],
  endsAt: [tmsg('Bitiş'), 'date'],
  couponCode: [tmsg('Kupon kodu'), 'text'],
  applyMode: [tmsg('Uygulama biçimi'), 'code'],
  buyQty: [tmsg('Alınacak adet'), 'number'],
  payQty: [tmsg('Ödenecek adet'), 'number'],
  dailyStart: [tmsg('Başlangıç saati'), 'text'],
  dailyEnd: [tmsg('Bitiş saati'), 'text'],
  weekdays: [tmsg('Haftanın günleri'), 'list'],
  schedule: [tmsg('Haftalık program'), 'list'],
  usageLimit: [tmsg('Kullanım sınırı'), 'number'],
  customerLimit: [tmsg('Müşteri başına sınır'), 'number'],
  stackable: [tmsg('Başka promosyonla birleşir'), 'bool'],
  appHidden: [tmsg('Uygulamada gizli'), 'bool'],
  appFeatured: [tmsg('Uygulamada öne çıkar'), 'bool'],
  appPin: [tmsg('Uygulamadaki sabit sıra'), 'number'],
  appText: [tmsg('Uygulamadaki açıklama'), 'text'],
  appImage: [tmsg('Uygulamadaki görsel'), 'bool'],
  requireCustomer: [tmsg('Müşteri seçimi zorunlu'), 'bool'],
  members: [tmsg('Tanımlı üyeler'), 'list'],
  customerTypes: [tmsg('Müşteri türleri'), 'list'],
  orderTypes: [tmsg('Sipariş türleri'), 'list'],
  serviceChargeOrderTypes: [tmsg('Servis ücretinin sipariş türleri'), 'list'],
  items: [tmsg('Ürünler'), 'list'],
  categories: [tmsg('Kategoriler'), 'list'],
  branches: [tmsg('Şubeler'), 'list'],
  categoryRates: [tmsg('Kategori oranları'), 'list'],
  conditions: [tmsg('Kampanya koşulları'), 'list'],
  accountsEnabled: [tmsg('Cari hesaba satış'), 'bool'],
  excludeAccountFromAvg: [tmsg('Cari satış ortalamaya girmez'), 'bool'],
  excludeTreatFromAvg: [tmsg('İkram ortalamaya girmez'), 'bool'],
  branchStaffPoints: [tmsg('Şubeler personel puanı belirler'), 'bool'],
  staffNoFreeExtras: [tmsg('Personele ücretsiz ek yok'), 'bool'],
  staffAllowed: [tmsg('Personel alabilir'), 'bool'],
  staffPoints: [tmsg('Personel puanı'), 'number'],
  minSelect: [tmsg('En az seçim'), 'number'],
  maxSelect: [tmsg('En çok seçim'), 'number'],
  favorite: [tmsg('Favori'), 'bool'],
  calories: [tmsg('Kalori'), 'number'],
  prepMinutes: [tmsg('Hazırlama süresi (dakika)'), 'number'],
  platformTarget: [tmsg('Platform kodunun eşlendiği ürün'), 'text'],
  saleWindow: [tmsg('Satış saatleri'), 'text'],
  allergens: [tmsg('Alerjenler'), 'list'],
  tags: [tmsg('Etiketler'), 'list'],
  fields: [tmsg('Ek alanlar'), 'list'],
  quick: [tmsg('Hızlı süzgeç'), 'bool'],
  saleUnit: [tmsg('Satış birimi'), 'code'],
  // Stok
  critical: [tmsg('Kritik seviye'), 'number'],
  max: [tmsg('Azami seviye'), 'number'],
  markupBp: [tmsg('Transfer fiyat farkı'), 'rateBp'],
  // Sadakat
  stampThreshold: [tmsg('Damga hedefi'), 'number'],
  stampReward: [tmsg('Damga ödülü'), 'text'],
  earnRateBp: [tmsg('Kazanım oranı'), 'rateBp'],
  minSpend: [tmsg('En az harcama'), 'money'],
  discountCap: [tmsg('En çok indirim tutarı'), 'money'],
  discountFrequency: [tmsg('İndirim sıklığı'), 'code'],
  expiryDays: [tmsg('Bakiyenin geçerli olduğu gün'), 'number'],
  resetMonths: [tmsg('Kademede sayılan ay'), 'number'],
  tierThreshold: [tmsg('Kademe başlangıcı'), 'money'],
  tierRateBp: [tmsg('Kademe oranı'), 'rateBp'],
  tierCap: [tmsg('Alışveriş başına üst sınır'), 'money'],
  // Ödeme yöntemi ve kasa
  method: [tmsg('Ödeme yöntemi'), 'text'],
  paymentMethod: [tmsg('Ödeme yöntemi'), 'code'],
  provider: [tmsg('Sağlayıcı'), 'text'],
  shortcut: [tmsg('Kısayol tuşu'), 'text'],
  terminalType: [tmsg('Ödeme cihazı'), 'code'],
  closingLine: [tmsg('Gün sonu satırı'), 'text'],
  allowTip: [tmsg('Bahşiş alınır'), 'bool'],
  loyaltyAllowed: [tmsg('Sadakat puanı kazandırır'), 'bool'],
  fastPayment: [tmsg('Hızlı ödeme'), 'bool'],
  openDrawer: [tmsg('Para çekmecesini açar'), 'bool'],
  printReceipt: [tmsg('Fiş yazdırır'), 'bool'],
  showChangeCalculator: [tmsg('Para üstü hesaplar'), 'bool'],
  allowCloseWithoutIntegration: [tmsg('Cihaz bağlantısı olmadan kapatılır'), 'bool'],
  singleMode: [tmsg('Tek ödemede sınır aşılırsa'), 'code'],
  singleLimit: [tmsg('Tek ödemede nakit sınırı'), 'money'],
  tillLimit: [tmsg('Kasada nakit sınırı'), 'money'],
  monthlyLimit: [tmsg('Aylık limit'), 'money'],
  rateBp: [tmsg('Komisyon oranı'), 'rateBp'],
  shareMethod: [tmsg('Dağıtım kuralı'), 'code'],
  tipPool: [tmsg('Havuz bahşişten gelir'), 'bool'],
  poolAmount: [tmsg('Havuz'), 'money'],
  periodStart: [tmsg('Başlangıç'), 'date'],
  periodEnd: [tmsg('Bitiş'), 'date'],
  // Vardiya kuralı, izin ayarı, giriş kaydı ve çalışma bölümü
  minRestHours: [tmsg('Vardiyalar arası en az dinlenme (saat)'), 'number'],
  restMode: [tmsg('Dinlenme kısa kalırsa'), 'code'],
  maxConsecutiveDays: [tmsg('Üst üste en çok çalışma günü'), 'number'],
  consecutiveMode: [tmsg('Üst üste gün sınırı aşılırsa'), 'code'],
  weeklyMode: [tmsg('Haftalık sınır aşılırsa'), 'code'],
  dailyMode: [tmsg('Günlük sınır aşılırsa'), 'code'],
  rejectReasonRequired: [tmsg('İzin reddinde neden zorunlu'), 'bool'],
  clockInAt: [tmsg('Giriş saati'), 'date'],
  clockOutAt: [tmsg('Çıkış saati'), 'date'],
  department: [tmsg('Çalışma bölümü'), 'text'],
  sortOrder: [tmsg('Sıra'), 'number'],
  // Merkez onayı, denetim itirazı ve eğitim
  approvalRequired: [tmsg('Merkez onayı ister'), 'bool'],
  scorePct: [tmsg('Denetim puanı'), 'percent'],
  passed: [tmsg('Denetimi geçti'), 'bool'],
  score: [tmsg('Sınav puanı'), 'number'],
  // Fatura
  documentNo: [tmsg('Belge no'), 'text'],
  documentDate: [tmsg('Belge tarihi'), 'date'],
  dueDate: [tmsg('Vade'), 'date'],
  partyName: [tmsg('Cari'), 'text'],
  isReturn: [tmsg('İade'), 'bool'],
  grandTotal: [tmsg('Genel toplam'), 'money'],
  settlementDiscount: [tmsg('Ödeme iskontosu'), 'money'],
  invoiceDiscount: [tmsg('Fatura iskontosu'), 'money'],
  shipping: [tmsg('Nakliye'), 'money'],
  rounding: [tmsg('Yuvarlama'), 'money'],
  product: [tmsg('Ürün'), 'text'],
  quantity: [tmsg('Miktar'), 'number'],
  unit: [tmsg('Birim'), 'text'],
  unitPrice: [tmsg('Birim fiyat'), 'money'],
  lineDiscount: [tmsg('Satır iskontosu'), 'money'],
  lineTotal: [tmsg('Satır toplamı'), 'money'],
  vatIncluded: [tmsg('KDV dahil'), 'bool'],
  withheldVat: [tmsg('Tevkifat'), 'money'],
  withholdingCode: [tmsg('Tevkifat kodu'), 'text'],
  withholdingRate: [tmsg('Tevkifat oranı (onda)'), 'number'],
  exemptionCode: [tmsg('KDV istisna kodu'), 'text'],
};

const ORDER_TYPES = { DINE_IN: tmsg('Salon'), TAKEAWAY: tmsg('Gel al'), DELIVERY: tmsg('Paket') };
const RULE_MODES = { WARN: tmsg('Uyar'), BLOCK: tmsg('Engelle') };

/** Değeri sabit kod olan alanlarda kodun adı. */
const CODES: Record<string, Record<string, string>> = {
  permission: { ACCOUNT: tmsg('Bütün hesap'), BUSINESS: tmsg('İşletme'), BRANCH: tmsg('Şube'), OWN: tmsg('Yalnız kendisi') },
  scope: { ANY: tmsg('Hepsi'), LINE: tmsg('Ürün'), TICKET: tmsg('Adisyon') },
  status: { ACTIVE: tmsg('Aktif'), DISABLED: tmsg('Pasif'), DRAFT: tmsg('Taslak'), PENDING: tmsg('Onay bekliyor'), APPROVED: tmsg('Onaylandı'), REJECTED: tmsg('Reddedildi'), CANCELLED: tmsg('İptal edildi') },
  shareMethod: { EQUAL: tmsg('Eşit'), HOURS: tmsg('Çalışılan saate göre'), ROLE: tmsg('Rol katsayısına göre'), HOURS_ROLE: tmsg('Saat × rol katsayısı'), MANUAL: tmsg('Elle yüzde') },
  type: { PERCENT: tmsg('Yüzde'), AMOUNT: tmsg('Tutar'), STAMP: tmsg('Damga kartı'), POINTS: tmsg('Para puan'), DISCOUNT: tmsg('Yüzde indirim') },
  discountFrequency: { DAILY: tmsg('Günde bir'), WEEKLY: tmsg('Haftada bir'), MONTHLY: tmsg('Ayda bir'), UNLIMITED: tmsg('Sınırsız') },
  serviceChargeType: { NONE: tmsg('Yok'), PERCENT: tmsg('Yüzde'), FIXED: tmsg('Tutar'), PER_GUEST: tmsg('Kişi başı') },
  effectType: { PERCENT: tmsg('Yüzde'), AMOUNT: tmsg('Tutar'), FIXED_PRICE: tmsg('Sabit fiyat'), BUY_X_PAY_Y: tmsg('X al Y öde'), FREE_ITEM: tmsg('Ücretsiz ürün'), CONDITIONS: tmsg('Kampanya koşulları') },
  applyMode: { AUTO: tmsg('Otomatik'), MANUAL: tmsg('Elle'), COUPON: tmsg('Kupon') },
  orderTypes: ORDER_TYPES,
  serviceChargeOrderTypes: ORDER_TYPES,
  singleMode: { OFF: tmsg('Sınır yok'), WARN: tmsg('Uyar'), BLOCK: tmsg('Engelle') },
  restMode: RULE_MODES,
  consecutiveMode: RULE_MODES,
  weeklyMode: RULE_MODES,
  dailyMode: RULE_MODES,
  saleUnit: { PIECE: tmsg('Adet'), KG: tmsg('Kilogram'), LODGING: tmsg('Konaklama') },
  tipDistribution: { TAKER: tmsg('Ödemeyi alan personel'), WAITER: tmsg('Masanın garsonu'), POOL: tmsg('Havuz (o gün ödeme alanlara eşit)') },
  terminalType: { NONE: tmsg('Yok'), CASH: tmsg('Nakit'), CARD: tmsg('Kart'), MOBILE: tmsg('Mobil'), MEAL_CARD_APP: tmsg('Yemek kartı'), BANK_QR: tmsg('Banka QR') },
  kind: { CASH: tmsg('Nakit'), CARD: tmsg('Kart'), MEAL_CARD: tmsg('Yemek kartı'), ONLINE: tmsg('Online'), MOBILE: tmsg('Mobil'), ACCOUNT: tmsg('Cari'), LOYALTY: tmsg('Sadakat puanı'), UNPAID: tmsg('Ödenmez'), STAFF_POINTS: tmsg('Personel puanı'), OTHER: tmsg('Diğer'), ITEM: tmsg('Ürün'), SET: tmsg('Menü') },
  paymentMethod: { CASH_REGISTER: tmsg('Kasadan nakit'), CASH: tmsg('Nakit'), CARD: tmsg('Kart'), ONLINE: tmsg('Online'), BANK_TRANSFER: tmsg('Havale/EFT'), OTHER: tmsg('Diğer') },
};
const PERMISSION_LABEL = new Map<string, string>(PERMISSIONS.map((p) => [p.key, p.label]));

export interface AuditChange {
  field: string;
  label: string;
  kind: ChangeKind;
  item: string | null;
  branchId: string | null;
  channel: string | null;
  from: unknown;
  to: unknown;
  /** Sabit kodun okunur adı; başka türde boş. */
  fromText: string | null;
  toText: string | null;
}

const GIVEN = (v: unknown) => v !== undefined && v !== null;
/** Veritabanı nesnenin alan sırasını korumaz; alanlar tablodaki sırayla döner, adı bilinmeyen sona kalır. */
const ORDER = new Map(Object.keys(FIELDS).map((k, i) => [k, i]));
const inOrder = (o: Row) => Object.entries(o).sort(([a], [b]) => (ORDER.get(a) ?? 999) - (ORDER.get(b) ?? 999));

function* rawRows(meta: Row): Generator<ChangeRow> {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRow) : []);
  for (const r of [...list(meta.changeRows), ...list(meta.changes)]) {
    if (!('before' in r) && !('after' in r)) continue;
    // Satır tek alanı değil, birkaç alanın eski ve yeni halini taşıyor (şube seviyesi).
    if (typeof r.field !== 'string' && isRow(r.after)) {
      for (const [field] of inOrder(r.after)) yield { item: (r.item ?? null) as string, branchId: r.branchId as string, field, before: isRow(r.before) ? r.before[field] : null, after: r.after[field] };
      continue;
    }
    yield { item: (r.item ?? r.option) as string, branchId: r.branchId as string, channel: r.channel as string, field: typeof r.field === 'string' ? r.field : 'price', before: r.before, after: r.after };
  }
  // Dış programdan gelen seçenekler: { name, priceDelta: { before, after } }.
  for (const o of list(meta.options)) for (const [field, v] of inOrder(o)) if (isRow(v) && ('before' in v || 'after' in v)) yield { item: o.name as string, field, before: v.before, after: v.after };
  if (isRow(meta.changes)) for (const [field, v] of inOrder(meta.changes)) if (isRow(v) && ('before' in v || 'after' in v)) yield { field, before: v.before, after: v.after };
  if (isRow(meta.changed)) for (const [field, v] of inOrder(meta.changed)) if (Array.isArray(v) && v.length === 2 && field !== 'recipeLines') yield { field, before: v[0], after: v[1] };
  const [a, b] = isRow(meta.after) ? [meta.before, meta.after] : [meta.old, meta.new];
  // İki tarafta da olmayan alan (ör. yalnız öncekine yazılmış durum) değişiklik değildir.
  if (isRow(a) && isRow(b)) for (const [field] of inOrder(b)) if (field in a) yield { field, before: a[field], after: b[field] };
  if (GIVEN(meta.newPrice) || GIVEN(meta.oldPrice)) yield { field: 'price', before: meta.oldPrice, after: meta.newPrice };
  if ('current' in meta && GIVEN(meta.price)) yield { field: 'price', before: meta.current, after: meta.price };
  if (GIVEN(meta.nameFrom)) yield { field: 'name', before: meta.nameFrom, after: meta.name };
  if (GIVEN(meta.previousName)) yield { field: 'name', before: meta.previousName, after: meta.name };
  if (GIVEN(meta.roleFrom) || GIVEN(meta.roleTo)) yield { field: 'role', before: meta.roleFrom, after: meta.roleTo };
  if (GIVEN(meta.statusFrom) || GIVEN(meta.statusTo)) yield { field: 'status', before: meta.statusFrom, after: meta.statusTo };
}

/** Kaydın eski ve yeni değerleri. Maliyeti gizlenecek kayıtta `meta` önce süzülür. */
export function auditChanges(input: unknown, lang: Lang = 'tr'): AuditChange[] {
  if (!isRow(input)) return [];
  const out: AuditChange[] = [];
  const seen = new Set<string>();
  for (const r of rawRows(input)) {
    if (same(r.before, r.after)) continue;
    const key = JSON.stringify([r.item, r.branchId, r.channel, r.field, r.before, r.after]);
    if (seen.has(key)) continue;
    seen.add(key);
    const [label, kind] = FIELDS[r.field] ?? [r.field, 'text' as const];
    const text = (v: unknown) => {
      const names = CODES[r.field];
      if (!names) return null;
      if (Array.isArray(v)) return v.map((x) => (names[x as string] ? t(lang, names[x as string]) : String(x))).join(', ');
      return typeof v === 'string' && names[v] ? t(lang, names[v]) : null;
    };
    const item = r.item ?? null;
    out.push({
      field: r.field,
      label: t(lang, label),
      kind,
      item: item && r.field === 'permission' ? t(lang, PERMISSION_LABEL.get(item) ?? item) : item,
      branchId: r.branchId ?? null,
      channel: r.channel ?? null,
      from: r.before ?? null,
      to: r.after ?? null,
      fromText: text(r.before),
      toText: text(r.after),
    });
  }
  return out;
}
