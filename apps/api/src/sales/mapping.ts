/**
 * Dosya sütun eşlemesi: CSV/Excel satırlarını satış fişlerine çevirir (saf
 * mantık). Eşleme kaynak başına bir kez kaydedilir; sonraki dosyalar aynı
 * eşlemeyle okunur.
 *
 * İki satır düzeni desteklenir:
 * - RECEIPT: her satır bir fiş (tarih, fiş no, toplam, ödeme...).
 * - ITEM: her satır bir ürün satırı; aynı fiş numaralı satırlar tek fişte
 *   toplanır.
 */
import { isBlank, cellText, Cell, DateOrder, DecimalSeparator, normKey, parseAmount, parseDateTime, parseQuantity, parseTime, wallToUtc } from './parse';
import { isCancelledText, isOpenText, isReturnText, isYesText, NormalizedItem, NormalizedRemovedItem, NormalizedSale, orderTypeOf, paymentMethodOf } from './normalized';
import { tmsg } from '../i18n/msg';

export const MAPPING_FIELDS = [
  'externalId',
  'date',
  'time',
  'branch',
  'total',
  'discount',
  'tax',
  'payment',
  'status',
  'type',
  'itemName',
  'category',
  'productCode',
  'quantity',
  'unitPrice',
  'lineTotal',
  // 38. aşama: isteğe bağlı ek alanlar.
  'staff',
  'table',
  'tableSection',
  'guestCount',
  'channel',
  'orderType',
  'tip',
  'serviceCharge',
  'discountName',
  'discountReason',
  'cancelNote',
  'cancelledBy',
  'device',
  'treat',
  'removed',
  'waste',
  'removedBy',
  'removeReason',
  'itemDiscount',
  'itemNote',
  'bank',
  'authCode',
  'reference',
  // 55. aşama: sadakat müşterisi (telefon ya da kart kodu).
  'customer',
] as const;
export type MappingField = (typeof MAPPING_FIELDS)[number];

export const FIELD_LABEL: Record<MappingField, string> = {
  externalId: 'Fiş / adisyon no',
  date: 'Tarih',
  time: 'Saat',
  branch: 'Şube',
  total: 'Fiş toplamı',
  discount: 'İndirim',
  tax: 'KDV',
  payment: 'Ödeme türü',
  status: 'Durum (iptal)',
  type: 'Belge türü (iade)',
  itemName: 'Ürün adı',
  category: 'Kategori',
  productCode: 'Ürün kodu',
  quantity: 'Miktar',
  unitPrice: 'Birim fiyat',
  lineTotal: 'Satır tutarı',
  staff: 'Garson / kasiyer',
  table: 'Masa',
  tableSection: 'Masa bölümü',
  guestCount: 'Kişi sayısı (kuver)',
  channel: 'Satış kanalı',
  orderType: 'Satış türü (masa, gel-al, paket)',
  tip: 'Bahşiş',
  serviceCharge: 'Servis ücreti',
  discountName: 'İndirim adı',
  discountReason: 'İndirim sebebi',
  cancelNote: 'İptal notu',
  cancelledBy: 'İptal eden / silen kişi',
  device: 'Cihaz',
  treat: 'İkram (evet/hayır)',
  removed: 'Silindi (evet/hayır)',
  waste: 'Atık (evet/hayır)',
  removedBy: 'Kalemi silen kişi',
  removeReason: 'Silme sebebi',
  itemDiscount: 'Satır indirimi',
  itemNote: 'Satır notu',
  bank: 'Banka',
  authCode: 'Yetki (provizyon) kodu',
  reference: 'Banka işlem no',
  customer: 'Müşteri (telefon ya da sadakat kart kodu)',
};

export interface SalesMapping {
  rowMode: 'RECEIPT' | 'ITEM';
  /** Alan → dosyadaki sütun başlığı. */
  columns: Partial<Record<MappingField, string>>;
  dateOrder: DateOrder;
  decimalSeparator: DecimalSeparator;
}

export interface RowError {
  row: number;
  message: string;
}

export interface MapContext {
  /** Kaynağın sabit şubesi; yoksa `branch` sütunu gerekir. */
  fixedBranchId: string | null;
  /** İşletmenin şubeleri: ad eşleştirmesi ve saat dilimi için. */
  branches: { id: string; name: string; timezone: string }[];
}

export interface MapResult {
  sales: NormalizedSale[];
  errors: RowError[];
  /** Okunan veri satırı sayısı (başlık hariç, boş satırlar hariç). */
  rowCount: number;
}

export const MAX_ROWS = 20_000;
export const MAX_COLUMNS = 100;
export const MAX_CELL = 500;
const MAX_ERRORS = 200;

/** Eşlemenin kendi içinde tutarlı olup olmadığı. Sorun yoksa boş dizi. */
export function mappingProblems(m: SalesMapping, headers: string[] | null, fixedBranch: boolean): string[] {
  const p: string[] = [];
  const c = m.columns;
  if (!c.externalId) p.push(tmsg('"{alan}" sütunu seçilmeli.', { alan: FIELD_LABEL.externalId }));
  if (!c.date) p.push(tmsg('"{alan}" sütunu seçilmeli.', { alan: FIELD_LABEL.date }));
  if (!fixedBranch && !c.branch) p.push(tmsg('Kaynağın sabit şubesi yok: "{alan}" sütunu seçilmeli.', { alan: FIELD_LABEL.branch }));
  if (m.rowMode === 'RECEIPT' && !c.total) p.push(tmsg('"{alan}" sütunu seçilmeli.', { alan: FIELD_LABEL.total }));
  if (m.rowMode === 'ITEM') {
    if (!c.itemName) p.push(tmsg('Ürün satırlı dosyada "{alan}" sütunu seçilmeli.', { alan: FIELD_LABEL.itemName }));
    if (!c.lineTotal && !c.unitPrice) p.push(tmsg('Ürün satırlı dosyada "{alan1}" ya da "{alan2}" seçilmeli.', { alan1: FIELD_LABEL.lineTotal, alan2: FIELD_LABEL.unitPrice }));
  }
  if (headers) {
    const keys = new Set(headers.map(normKey));
    for (const [field, header] of Object.entries(c)) {
      if (header && !keys.has(normKey(header))) p.push(tmsg('"{sutun}" sütunu dosyada yok ({alan}).', { sutun: header, alan: FIELD_LABEL[field as MappingField] }));
    }
  }
  return p;
}

/** Sütun başlıklarını eşlemeye bağlar: alan → sütun sırası. */
function columnIndex(m: SalesMapping, headers: string[]): Partial<Record<MappingField, number>> {
  const pos = new Map<string, number>();
  headers.forEach((h, i) => {
    const k = normKey(h);
    if (k && !pos.has(k)) pos.set(k, i);
  });
  const out: Partial<Record<MappingField, number>> = {};
  for (const [field, header] of Object.entries(m.columns)) {
    if (!header) continue;
    const i = pos.get(normKey(header));
    if (i !== undefined) out[field as MappingField] = i;
  }
  return out;
}

interface ParsedRow {
  row: number;
  externalId: string;
  branchId: string;
  soldAt: Date;
  isReturn: boolean;
  cancelled: boolean;
  total: number | null;
  discount: number | null;
  tax: number | null;
  paymentLabel: string | null;
  item: NormalizedItem | null;
  /** Silinen kalem (38. aşama): satış satırı yerine bu dolar. */
  removedItem: NormalizedRemovedItem | null;
  open: boolean;
  extra: Pick<
    NormalizedSale,
    'staffName' | 'tableName' | 'tableSection' | 'guestCount' | 'channel' | 'orderType' | 'tipTotal' | 'serviceCharge' | 'discountName' | 'discountReason' | 'cancelNote' | 'cancelledByName' | 'deviceName' | 'customer'
  >;
  bank: { bankName: string | null; authCode: string | null; referenceNo: string | null };
}

/**
 * Satırları fişlere çevirir. İlk satır başlıktır. Hatalı satırlar (ITEM
 * düzeninde hatalı satırı olan fişin tamamı) atlanır ve hatalarda listelenir.
 */
export function mapRows(rows: Cell[][], m: SalesMapping, ctx: MapContext): MapResult {
  const errors: RowError[] = [];
  const addError = (row: number, message: string) => {
    if (errors.length < MAX_ERRORS) errors.push({ row, message });
  };
  const headers = (rows[0] ?? []).map((h) => cellText(h));
  const idx = columnIndex(m, headers);
  const get = (r: Cell[], f: MappingField): Cell => (idx[f] === undefined ? undefined : r[idx[f]!]);
  const text = (r: Cell[], f: MappingField): string | null => {
    const v = get(r, f);
    return isBlank(v) ? null : cellText(v).slice(0, 200);
  };
  const branchByName = new Map(ctx.branches.map((b) => [normKey(b.name), b]));
  const tzOf = new Map(ctx.branches.map((b) => [b.id, b.timezone]));

  const parsed: ParsedRow[] = [];
  let rowCount = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const rowNo = i + 1;
    if (r.every(isBlank)) continue;
    rowCount++;
    const problems: string[] = [];

    const externalId = text(r, 'externalId');
    if (!externalId) problems.push('fiş numarası boş');

    let branchId = ctx.fixedBranchId;
    if (!branchId) {
      const name = text(r, 'branch');
      const b = name ? branchByName.get(normKey(name)) : undefined;
      if (!name) problems.push('şube boş');
      else if (!b) problems.push(`"${name}" adında şube yok`);
      else branchId = b.id;
    }

    let soldAt: Date | null = null;
    const dt = parseDateTime(get(r, 'date') as Cell, m.dateOrder);
    if (!dt) problems.push(`tarih okunamadı (${cellText(get(r, 'date')) || 'boş'})`);
    else if (dt.kind === 'instant') soldAt = dt.at;
    else if (branchId) {
      const wall = { ...dt.wall };
      if (idx.time !== undefined && !isBlank(get(r, 'time'))) {
        const t = parseTime(get(r, 'time'));
        if (!t) problems.push(`saat okunamadı (${cellText(get(r, 'time'))})`);
        else Object.assign(wall, t);
      }
      soldAt = wallToUtc(wall, tzOf.get(branchId) ?? 'Europe/Istanbul');
    }

    const amount = (f: MappingField, label: string, required: boolean): number | null => {
      const v = get(r, f);
      if (isBlank(v)) {
        if (required) problems.push(`${label} boş`);
        return null;
      }
      const n = parseAmount(v as Cell, m.decimalSeparator);
      if (n === null) problems.push(`${label} okunamadı (${cellText(v)})`);
      return n;
    };
    const total = amount('total', 'fiş toplamı', m.rowMode === 'RECEIPT');
    const discount = amount('discount', 'indirim', false);
    const tax = amount('tax', 'KDV', false);

    const typeText = text(r, 'type');
    const statusText = text(r, 'status');
    let isReturn = !!typeText && isReturnText(typeText);
    const cancelled = (!!statusText && isCancelledText(statusText)) || (!!typeText && isCancelledText(typeText));
    const open = !cancelled && !!statusText && isOpenText(statusText);
    const yes = (f: MappingField) => {
      const t = text(r, f);
      return !!t && isYesText(t);
    };
    const tip = amount('tip', 'bahşiş', false);
    const serviceCharge = amount('serviceCharge', 'servis ücreti', false);
    let guestCount: number | null = null;
    if (idx.guestCount !== undefined && !isBlank(get(r, 'guestCount'))) {
      const g = parseQuantity(get(r, 'guestCount'), m.decimalSeparator);
      if (g === null || !Number.isInteger(g) || g < 0 || g > 10_000) problems.push(`kişi sayısı okunamadı (${cellText(get(r, 'guestCount'))})`);
      else guestCount = g;
    }
    const channel = text(r, 'channel');
    const orderTypeText = text(r, 'orderType');
    const extra: ParsedRow['extra'] = {
      staffName: text(r, 'staff'),
      tableName: text(r, 'table'),
      tableSection: text(r, 'tableSection'),
      guestCount,
      channel,
      orderType: orderTypeOf(orderTypeText) ?? orderTypeOf(channel),
      tipTotal: tip === null ? 0 : Math.abs(tip),
      serviceCharge: serviceCharge === null ? 0 : Math.abs(serviceCharge),
      discountName: text(r, 'discountName'),
      discountReason: text(r, 'discountReason'),
      cancelNote: text(r, 'cancelNote'),
      cancelledByName: text(r, 'cancelledBy'),
      deviceName: text(r, 'device'),
      customer: text(r, 'customer'),
    };
    const bank = { bankName: text(r, 'bank'), authCode: text(r, 'authCode'), referenceNo: text(r, 'reference') };

    let item: NormalizedItem | null = null;
    let removedItem: NormalizedRemovedItem | null = null;
    if (m.rowMode === 'ITEM') {
      const name = text(r, 'itemName');
      if (!name) problems.push('ürün adı boş');
      let qty = 1;
      if (idx.quantity !== undefined && !isBlank(get(r, 'quantity'))) {
        const q = parseQuantity(get(r, 'quantity'), m.decimalSeparator);
        if (q === null) problems.push(`miktar okunamadı (${cellText(get(r, 'quantity'))})`);
        else qty = q;
      }
      const unit = amount('unitPrice', 'birim fiyat', false);
      const line = amount('lineTotal', 'satır tutarı', false);
      let lineTotal = line ?? (unit !== null ? Math.round(unit * qty) : null);
      if (lineTotal === null && !problems.some((p) => p.includes('okunamadı'))) problems.push('satır tutarı ya da birim fiyat boş');
      if (name && lineTotal !== null) {
        let unitPrice = unit ?? (qty !== 0 ? Math.round(lineTotal / qty) : lineTotal);
        // Eksi miktar ya da tutar: iade satırı.
        if (qty < 0 || lineTotal < 0) {
          isReturn = true;
          qty = Math.abs(qty);
          lineTotal = Math.abs(lineTotal);
          unitPrice = Math.abs(unitPrice);
        }
        const lineDiscount = amount('itemDiscount', 'satır indirimi', false);
        const base = { name, category: text(r, 'category'), productCode: text(r, 'productCode'), quantity: qty, unitPrice, total: lineTotal };
        if (yes('removed') || yes('waste')) {
          removedItem = { ...base, waste: yes('waste'), reason: text(r, 'removeReason'), note: text(r, 'itemNote'), removedByName: text(r, 'removedBy'), staffName: text(r, 'staff') };
        } else {
          const d = lineDiscount === null ? 0 : Math.abs(lineDiscount);
          item = { ...base, treat: yes('treat'), discountTotal: d, grossTotal: d > 0 ? lineTotal + d : null, note: text(r, 'itemNote') };
        }
      }
    }
    if (total !== null && total < 0) isReturn = true;

    if (problems.length) {
      addError(rowNo, problems.join('; '));
      if (m.rowMode === 'ITEM' && externalId) parsed.push({ row: rowNo, externalId, branchId: '', soldAt: new Date(0), isReturn, cancelled, total: null, discount: null, tax: null, paymentLabel: null, item: null, removedItem: null, open, extra, bank });
      continue;
    }
    parsed.push({
      row: rowNo,
      externalId: externalId!,
      branchId: branchId!,
      soldAt: soldAt!,
      isReturn,
      cancelled,
      total: total === null ? null : Math.abs(total),
      discount: discount === null ? null : Math.abs(discount),
      tax: tax === null ? null : Math.abs(tax),
      paymentLabel: text(r, 'payment'),
      item,
      removedItem,
      open,
      extra,
      bank,
    });
  }

  const sales: NormalizedSale[] = [];
  const toSale = (first: ParsedRow, lines: ParsedRow[]): NormalizedSale => {
    const items = lines.map((l) => l.item).filter((x): x is NormalizedItem => !!x);
    const removedItems = lines.map((l) => l.removedItem).filter((x): x is NormalizedRemovedItem => !!x);
    // İkram satırı müşteriden alınmaz: fiş toplamına katılmaz.
    const total = first.total ?? items.reduce((s, it) => s + (it.treat ? 0 : it.total), 0);
    // Ek alanlar: fişin satırlarında ilk dolu değer geçerlidir.
    const pick = <K extends keyof ParsedRow['extra']>(k: K): ParsedRow['extra'][K] => {
      for (const l of lines) {
        const v = l.extra[k];
        if (v !== null && v !== undefined && v !== 0) return v;
      }
      return first.extra[k];
    };
    const bankLine = lines.find((l) => l.bank.bankName || l.bank.authCode || l.bank.referenceNo) ?? first;
    const cancelledSale = lines.some((l) => l.cancelled);
    const isReturn = lines.some((l) => l.isReturn);
    const label = lines.find((l) => l.paymentLabel)?.paymentLabel ?? null;
    return {
      externalId: first.externalId,
      receiptNo: first.externalId,
      branchId: first.branchId,
      soldAt: first.soldAt,
      type: isReturn ? 'RETURN' : 'SALE',
      status: cancelledSale ? 'CANCELLED' : lines.some((l) => l.open) ? 'OPEN' : 'COMPLETED',
      total,
      discountTotal: lines.find((l) => l.discount !== null)?.discount ?? 0,
      taxTotal: lines.find((l) => l.tax !== null)?.tax ?? null,
      items,
      payments: label ? [{ method: paymentMethodOf(label), label, amount: total, ...bankLine.bank }] : [],
      row: first.row,
      staffName: pick('staffName'),
      tableName: pick('tableName'),
      tableSection: pick('tableSection'),
      guestCount: pick('guestCount'),
      channel: pick('channel'),
      orderType: pick('orderType'),
      tipTotal: pick('tipTotal'),
      serviceCharge: pick('serviceCharge'),
      discountName: pick('discountName'),
      discountReason: pick('discountReason'),
      cancelNote: pick('cancelNote'),
      cancelledByName: pick('cancelledByName'),
      deviceName: pick('deviceName'),
      customer: pick('customer'),
      removedItems,
    };
  };

  if (m.rowMode === 'RECEIPT') {
    const seen = new Map<string, number>();
    for (const p of parsed) {
      const prev = seen.get(p.externalId);
      if (prev !== undefined) {
        addError(p.row, `"${p.externalId}" numaralı fiş dosyada ikinci kez geçiyor (ilk: satır ${prev}); atlandı`);
        continue;
      }
      seen.set(p.externalId, p.row);
      sales.push(toSale(p, [p]));
    }
  } else {
    const groups = new Map<string, ParsedRow[]>();
    for (const p of parsed) {
      const g = groups.get(p.externalId);
      if (g) g.push(p);
      else groups.set(p.externalId, [p]);
    }
    for (const [externalId, lines] of groups) {
      const bad = lines.filter((l) => !l.branchId);
      if (bad.length) {
        if (lines.length > bad.length) addError(lines[0].row, `"${externalId}" numaralı fişin hatalı satırı var; fişin tamamı atlandı`);
        continue;
      }
      const first = lines[0];
      if (lines.some((l) => l.branchId !== first.branchId)) {
        addError(first.row, `"${externalId}" numaralı fişin satırları farklı şubelerde; atlandı`);
        continue;
      }
      sales.push(toSale(first, lines));
    }
  }
  return { sales, errors, rowCount };
}

/** Dışarıdan gelen (kayıtlı ya da istekteki) eşlemeyi doğrular. Hatalıysa null. */
export function parseMapping(raw: unknown): SalesMapping | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.rowMode !== 'RECEIPT' && o.rowMode !== 'ITEM') return null;
  if (o.dateOrder !== 'DMY' && o.dateOrder !== 'MDY' && o.dateOrder !== 'YMD') return null;
  if (o.decimalSeparator !== ',' && o.decimalSeparator !== '.') return null;
  if (!o.columns || typeof o.columns !== 'object' || Array.isArray(o.columns)) return null;
  const columns: Partial<Record<MappingField, string>> = {};
  for (const [k, v] of Object.entries(o.columns as Record<string, unknown>)) {
    if (!(MAPPING_FIELDS as readonly string[]).includes(k)) return null;
    if (v === null || v === undefined || v === '') continue;
    if (typeof v !== 'string' || v.length > 200) return null;
    columns[k as MappingField] = v.trim();
  }
  return { rowMode: o.rowMode, dateOrder: o.dateOrder, decimalSeparator: o.decimalSeparator, columns };
}

/** İstekteki tabloyu doğrular: dizi dizisi, hücreler metin/sayı/boş. Sorun yoksa null. */
export function tableProblem(rows: unknown): string | null {
  if (!Array.isArray(rows) || rows.length < 2) return tmsg('Dosyada başlık satırı ve en az bir veri satırı olmalı.');
  if (rows.length - 1 > MAX_ROWS) return tmsg('Bir dosyada en fazla {sayi} satır olabilir; dosyayı bölerek yükleyin.', { sayi: MAX_ROWS.toLocaleString('tr-TR') });
  for (const r of rows) {
    if (!Array.isArray(r) || r.length > MAX_COLUMNS) return tmsg('Satırlar en fazla {sayi} sütun olabilir.', { sayi: MAX_COLUMNS });
    for (const c of r) {
      if (c === null || c === undefined) continue;
      if (typeof c === 'number' && Number.isFinite(c)) continue;
      if (typeof c === 'string' && c.length <= MAX_CELL) continue;
      return tmsg('Dosyada okunamayan ya da çok uzun bir hücre var.');
    }
  }
  return null;
}
