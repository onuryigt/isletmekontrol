/**
 * POS-5: hesap bölme ve kalem payları (saf mantık; veritabanına dokunmaz).
 *
 * - 1/n bölme (Kardo `helpers/splitPayment.js:21-45`): pay = kalan ÷ kalan
 *   kişi, aşağı yuvarlanır; son kişi kalanın tamamını öder. Her ödemeden
 *   sonra kalan, kalan kişiye yeniden bölünür: 1000,00 / 3 → 333,33 +
 *   333,33 + 333,34. Kişi sayısı 2–999 (`MAX_SPLIT_COUNT`).
 * - Kalem payı: ödenmemiş net × adet / ödenmemiş adet; son adet kalan
 *   kuruşu alır. İade tutarı aynı kuralla (iade edilmemiş net / adet).
 * - Ödenmez/sadakat/personel ödemesinin kalemlere paylaştırılması: kalan
 *   net paylarına oranla (`allocate`, toplam her zaman tutar).
 *
 * Bütün tutarlar kuruş, tam sayı.
 */
import { allocate, toMilli } from './money';
import { tmsg } from '../i18n/msg';

export const MIN_SPLIT_PARTS = 2;
export const MAX_SPLIT_PARTS = 999;

export const isValidSplitParts = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= MIN_SPLIT_PARTS && n <= MAX_SPLIT_PARTS;

/** 1/n bölmede sıradaki kişinin payı: kalan ÷ kalan kişi (aşağı); tek kişi kaldıysa kalanın tamamı. */
export function equalShare(remaining: number, partsLeft: number): number {
  if (remaining <= 0) return 0;
  if (partsLeft <= 1) return remaining;
  return Math.floor(remaining / partsLeft);
}

/** Bir tutarın n kişiye sırayla bölünmesi (her ödemeden sonra kalan yeniden bölünür). */
export function equalShares(total: number, parts: number): number[] {
  const out: number[] = [];
  let rest = total;
  for (let left = parts; left >= 1; left--) {
    const s = equalShare(rest, left);
    out.push(s);
    rest -= s;
  }
  return out;
}

/**
 * Kalemin `qty` adedinin payı: ödenmemiş (iade edilmemiş) net tutarın
 * ödenmemiş adede oranı; kalan adetlerin tamamı istenirse kalan net.
 */
export function lineShare(openNet: number, openQty: number, qty: number): number {
  const net = Math.max(0, openNet);
  const all = toMilli(openQty);
  const part = toMilli(qty);
  if (all <= 0 || part >= all) return net;
  if (part <= 0) return 0;
  return Math.round((net * part) / all);
}

export interface ShareLine {
  id: string;
  /** Kalemin indirim, ikram, promosyon ve adisyon indirimi sonrası neti (alt satırlarıyla). */
  net: number;
  quantity: number;
  paidQuantity: number;
  paidAmount: number;
}

/** Ekranda gösterilen ödenmemiş net. */
export const unpaidNetOf = (l: ShareLine) => Math.max(0, l.net - l.paidAmount);

/**
 * Geri gelen kalem payı bugünkü tutarla uyuşuyor mu: adet ödenmemiş adede sığmalı, tutar o
 * adedin bugünkü payı olmalı (sonradan indirim ya da fiyat değişikliği payı eskitir). Adedi
 * tamamlayan pay kalanı kuruşu kuruşuna kapatır; parçada bölme kalanı için 2 kuruş oynar.
 */
export function sameShare(l: ShareLine, share: { quantity: number; amount: number }): boolean {
  const open = round3(l.quantity - l.paidQuantity);
  if (share.quantity <= 0 || share.quantity > open + 1e-9) return false;
  const drift = Math.abs(share.amount - lineShare(unpaidNetOf(l), open, share.quantity));
  return drift <= (toMilli(share.quantity) >= toMilli(open) ? 0 : 2);
}

export class ShareError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly lineId?: string,
  ) {
    super(message);
  }
}

/**
 * Kalem bazlı ödemenin payları. Adet verilmezse ödenmemiş adedin tamamı.
 * Aynı kalem iki kez seçilirse ikinci seçim birincinin üstüne eklenir.
 */
export function itemShares(lines: ShareLine[], picks: { lineId: string; quantity?: number }[]): { lineId: string; quantity: number; amount: number }[] {
  if (!picks.length) throw new ShareError('POS_COMMAND_INVALID', tmsg('Ödenecek kalemleri seçin.'));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const want = new Map<string, number>();
  for (const p of picks) {
    const l = byId.get(p.lineId);
    if (!l) throw new ShareError('POS_LINE_NOT_FOUND', tmsg('Kalem bulunamadı.'), p.lineId);
    const open = round3(l.quantity - l.paidQuantity);
    const q = p.quantity === undefined ? open : p.quantity;
    want.set(l.id, round3((want.get(l.id) ?? 0) + q));
  }
  const out: { lineId: string; quantity: number; amount: number }[] = [];
  for (const [id, q] of want) {
    const l = byId.get(id)!;
    const open = round3(l.quantity - l.paidQuantity);
    if (open <= 0) throw new ShareError('LINE_PAID', tmsg('Bu kalemin ödemesi alınmış.'), id);
    if (q <= 0 || q > open + 1e-9) throw new ShareError('LINE_PAID', tmsg('Bu kalemin en çok {open} adedi ödenebilir.', { open }), id);
    out.push({ lineId: id, quantity: q, amount: lineShare(unpaidNetOf(l), open, q) });
  }
  return out;
}

/**
 * Tutarı kalemlerin ödenmemiş net paylarına oranla paylaştırır (ödenmez,
 * sadakat ve personel ödemesinin satış kaydında kaleme yansıması). `open`
 * önceki ödemelerin payları düşülmüş kalandır (`mirror.openShares`). Servis
 * ücreti varsa ayrı bir pay olarak (`SERVICE`) katılır.
 */
export function allocateOpen(amount: number, lines: { id: string; open: number }[], serviceOpen = 0): { lineId: string; amount: number }[] {
  if (amount <= 0) return [];
  const rows = [...lines.filter((l) => l.open > 0), ...(serviceOpen > 0 ? [{ id: SERVICE_ROW, open: serviceOpen }] : [])];
  if (!rows.length) return lines.length ? [{ lineId: lines[0].id, amount }] : [];
  const parts = allocate(amount, rows.map((r) => r.open));
  return rows.map((r, i) => ({ lineId: r.id, amount: parts[i] })).filter((r) => r.amount > 0);
}

/** Paylaştırmada servis ücretinin payı. */
export const SERVICE_ROW = 'SERVICE';

/**
 * İade tutarının ödemelere dağıtımı: sondan başa, her ödemenin iade
 * edilebilir kalanı kadar. Dağıtılamayan tutar `rest`te döner.
 */
export function distributeRefund(amount: number, payments: { id: string; available: number }[]): { parts: { id: string; amount: number }[]; rest: number } {
  let rest = amount;
  const parts: { id: string; amount: number }[] = [];
  for (const p of [...payments].reverse()) {
    if (rest <= 0) break;
    const take = Math.min(rest, Math.max(0, p.available));
    if (take > 0) {
      parts.push({ id: p.id, amount: take });
      rest -= take;
    }
  }
  return { parts, rest };
}

const round3 = (q: number) => Math.round(q * 1000) / 1000;
