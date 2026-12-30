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
