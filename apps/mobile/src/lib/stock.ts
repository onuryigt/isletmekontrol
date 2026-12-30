/**
 * Depo sayımı ve transfer teslim alma: telefon ekranlarının saf yardımcıları.
 * Miktarın okunuşu web ile aynıdır (apps/web/src/lib/numberInput.ts, readQuantity).
 */
export interface StockCountRow {
  id: string;
  countDate: string;
  status: 'OPEN' | 'SUBMITTED' | 'APPROVED';
  statusLabel: string;
  branchName: string;
  warehouseId: string;
  warehouseName: string;
  lineCount: number;
  countedCount: number;
  createdByName: string;
}

export interface StockCountLine {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  barcodes: string[];
  categoryName: string;
  unit: string;
  countedQuantity: number | null;
  outOfStock: boolean;
  countedByName: string | null;
}

export interface StockCountDetail {
  id: string;
  countDate: string;
  status: 'OPEN' | 'SUBMITTED' | 'APPROVED';
  statusLabel: string;
  branchName: string;
  warehouseName: string;
  note: string | null;
  archived: boolean;
  reopenReason: string | null;
  pendingCountId: string | null;
  lines: StockCountLine[];
  total: { lineCount: number; countedCount: number };
  can: { count: boolean; submit: boolean };
}

export interface ScanHit {
  productId: string;
  name: string;
  unit: string;
  countedQuantity: number | null;
  onList: boolean;
}

export type ShortageAction = 'RETURN_TO_SOURCE' | 'WRITE_OFF' | 'NEXT_SHIPMENT' | 'SOURCE_DECIDES';

export interface StockTransferRow {
  id: string;
  documentNo: string;
  transferDate: string;
  status: 'PREPARING' | 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';
  statusLabel: string;
  sourceBranchName: string;
  sourceWarehouseName: string;
  targetBranchName: string;
  targetWarehouseName: string;
  lineCount: number;
  late: boolean;
}

export interface StockTransferDetail extends StockTransferRow {
  note: string | null;
  sourceDecides: boolean;
  receivedByName: string | null;
  lines: { id: string; productName: string; quantity: number; unit: string }[];
  can: { receive: boolean };
}

const clean = (text: string) => text.trim().replace(/[\u00a0\u202f]/g, ' ').replace(/^([1-9]\d{0,2}(?: \d{3})+)(?=[.,]\d+$|$)/, (m) => m.replace(/ /g, ''));
const isAmbiguous = (s: string) => /^0*[1-9]\d{0,2}\.\d{3}$/.test(s);
const COMMA = /^(\d+|[1-9]\d{0,2}(?:\.\d{3})+),(\d+)$/;

/** "12,5" ya da "1.250,75" → sayı. Boş, eksi, dört ondalıktan uzun ya da belirsiz ("1.500") ise null. */
export function parseQty(text: string): number | null {
  const s = clean(text);
  if (isAmbiguous(s)) return null;
  const comma = COMMA.exec(s);
  const plain = comma ? `${comma[1].replace(/\./g, '')}.${comma[2]}` : s;
  if (!/^\d+(\.\d{1,4})?$/.test(plain)) return null;
  const value = Number(plain);
  return Number.isSafeInteger(Math.round(value * 10_000)) ? value : null;
}

/** "1.500" bin beş yüz mü, bir buçuk mu belli değil: iki yazımı önerir; belirsiz değilse null. */
export function ambiguousQuantityHint(text: string): string | null {
  const s = clean(text);
  return isAmbiguous(s) ? `${s.replace('.', '')} ya da ${s.replace('.', ',')} yazın.` : null;
}

export const qtyError = (text: string) => ambiguousQuantityHint(text) ?? 'Sıfır ya da daha büyük bir sayı yazın.';

export const fmtQty = (n: number) => {
  const [whole, part] = String(n).split('.');
  return whole.replace(/\B(?=(\d{3})+$)/g, '.') + (part ? `,${part}` : '');
};

/**
 * Aranacak kodlar. iPhone 12 haneli barkodu başına sıfır ekleyip 13 hane okur;
 * ürün kartında 12 haneli yazılmışsa ikinci arama onu bulur.
 */
export function scanCodes(raw: string): string[] {
  const code = raw.trim();
  return /^0\d{12}$/.test(code) ? [code, code.slice(1)] : [code];
}

export const DIFFERENCE_CHOICES: { value: ShortageAction; label: string }[] = [
  { value: 'RETURN_TO_SOURCE', label: 'Kaynağa geri al' },
  { value: 'NEXT_SHIPMENT', label: 'Sonraki sevkiyata bırak' },
  { value: 'WRITE_OFF', label: 'Yolda kayıp say' },
  { value: 'SOURCE_DECIDES', label: 'Gönderen karar versin' },
];

export interface ReceiveDraft {
  received: string;
  damaged: string;
}

export interface ReceiveBody {
  lines?: { lineId: string; receivedQuantity: number; damagedQuantity?: number }[];
  shortageAction?: ShortageAction;
  note?: string;
}

export const isShort = (quantity: number, draft: ReceiveDraft | undefined) => {
  const n = draft ? parseQty(draft.received) : quantity;
  return n !== null && n < quantity;
};

/** Teslim gövdesi: yalnız gönderilenden farklı satırlar yazılır, yazılmayan satır tam gelmiş sayılır. */
export function receiveBody(
  lines: { id: string; productName: string; quantity: number }[],
  drafts: Record<string, ReceiveDraft>,
  o: { sourceDecides: boolean; shortageAction?: ShortageAction; note?: string },
): { body?: ReceiveBody; error?: string } {
  const out: NonNullable<ReceiveBody['lines']> = [];
  for (const l of lines) {
    const d = drafts[l.id];
    if (!d) continue;
    const received = parseQty(d.received);
    if (received === null) return { error: `${l.productName}: gelen miktar. ${qtyError(d.received)}` };
    const damaged = d.damaged.trim() ? parseQty(d.damaged) : 0;
    if (damaged === null) return { error: `${l.productName}: hasarlı miktar. ${qtyError(d.damaged)}` };
    if (damaged > received) return { error: `${l.productName}: hasarlı miktar gelen miktardan çok olamaz.` };
    if (received !== l.quantity || damaged > 0) out.push({ lineId: l.id, receivedQuantity: received, ...(damaged > 0 ? { damagedQuantity: damaged } : {}) });
  }
  const short = lines.some((l) => isShort(l.quantity, drafts[l.id]));
  if (short && !o.shortageAction && !o.sourceDecides) return { error: 'Eksik gelen ürün var: eksik miktarın ne olacağını seçin.' };
  const note = o.note?.trim();
  return { body: { ...(out.length ? { lines: out } : {}), ...(short && o.shortageAction ? { shortageAction: o.shortageAction } : {}), ...(note ? { note } : {}) } };
}

// ---- Satın alma teslimi ----

export type RejectReason = 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'QUALITY' | 'TEMPERATURE' | 'OTHER';
export const REJECT_CHOICES: { value: RejectReason; label: string }[] = [
  { value: 'DAMAGED', label: 'Hasarlı' },
  { value: 'EXPIRED', label: 'Tarihi geçmiş ya da kısa' },
  { value: 'WRONG_ITEM', label: 'Yanlış ürün' },
  { value: 'QUALITY', label: 'Kalitesi düşük' },
  { value: 'TEMPERATURE', label: 'Soğuk zincir bozuk' },
  { value: 'OTHER', label: 'Başka neden' },
];

export interface PurchaseOrderLine {
  id: string;
  product: { name: string; trackLots: boolean };
  unit: { abbreviation: string };
  quantity: number;
  receivedQuantity: number;
  remaining: number;
  note: string | null;
}

export interface PurchaseOrder {
  id: string;
  no: string;
  status: string;
  statusLabel: string;
  supplier: { name: string };
  branch: { name: string };
  warehouse: { name: string };
  expectedDate: string | null;
  overdue: boolean;
  note: string | null;
  lines: PurchaseOrderLine[];
  receipts: { id: string }[];
  can: { receive: boolean };
}

export interface PurchaseDraft {
  received: string;
  rejected: string;
  reason?: RejectReason;
  lotNo?: string;
  expiry?: string;
}

export interface PurchaseBody {
  receiptCount: number;
  note?: string;
  lines: { orderLineId: string; quantity: number; receivedBefore: number; rejectedQuantity?: number; rejectReason?: RejectReason; lotNo?: string; expiryDate?: string }[];
  confirmPriceDeviation?: true;
  confirmQuantityDeviation?: true;
}

/** "5.3.2027" → "2027-03-05"; takvimde olmayan gün ya da başka yazım null. */
function readDay(text: string): string | null {
  const m = /^(\d{1,2})[./](\d{1,2})[./](20\d{2})$/.exec(text.trim());
  if (!m) return null;
  const day = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : null;
}

/** Sipariş görünür ama kişinin o şubede stok girişi yetkisi yok. */
export const VIEW_ONLY = 'Bu şubede teslim alma yetkiniz yok; siparişi yalnız görebilirsiniz.';

/** Satın alma teslimi: dokunulmayan satır kalan miktar kadar gelmiş sayılır; sıfır yazılan gönderilmez. */
export function purchaseBody(lines: PurchaseOrderLine[], drafts: Record<string, PurchaseDraft>, receiptCount: number, note: string): { body?: PurchaseBody; error?: string } {
  const out: PurchaseBody['lines'] = [];
  for (const l of lines) {
    const d = drafts[l.id];
    const name = l.product.name;
    const quantity = d ? parseQty(d.received) : l.remaining;
    if (quantity === null) return { error: `${name}: gelen miktar. ${qtyError(d!.received)}` };
    const rejected = d?.rejected.trim() ? parseQty(d.rejected) : 0;
    if (rejected === null) return { error: `${name}: geri çevrilen miktar. ${qtyError(d!.rejected)}` };
    if (rejected > 0 && !d?.reason) return { error: `${name}: geri çevirme nedenini seçin.` };
    if (!quantity && !rejected) continue;
    const lot: { lotNo?: string; expiryDate?: string } = {};
    if (l.product.trackLots && quantity > 0) {
      lot.lotNo = d?.lotNo?.trim();
      if (!lot.lotNo) return { error: `${name} parti takipli: parti numarasını yazın.` };
      if (d?.expiry?.trim()) {
        const day = readDay(d.expiry);
        if (!day) return { error: `${name}: son kullanma tarihini gün.ay.yıl olarak yazın (ör. 05.03.2027).` };
        lot.expiryDate = day;
      }
    }
    out.push({ orderLineId: l.id, quantity, receivedBefore: l.receivedQuantity, ...(rejected > 0 ? { rejectedQuantity: rejected, rejectReason: d!.reason } : {}), ...lot });
  }
  if (!out.length) return { error: 'Teslim alınan en az bir ürün yazın.' };
  return { body: { receiptCount, ...(note.trim() ? { note: note.trim() } : {}), lines: out } };
}
