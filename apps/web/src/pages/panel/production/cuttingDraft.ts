/** Parçalama formunun hesapları: fire, pay ve gönderilecek gövde. */
import { t } from '../../../i18n';
import { type LookupProduct, parseQty, type UnitRef } from '../../../lib/stock';

export const MAX_CUTS = 40;

export interface CutDraft {
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
  share: string;
  lotNo: string;
  expiry: string;
}

let seq = 0;
export const newCut = (productId = '', unitId = ''): CutDraft => ({ key: ++seq, productId, quantity: '', unitId, share: '', lotNo: '', expiry: '' });

export interface CuttingDraft {
  sourceId: string;
  outputId: string;
  productId: string;
  quantity: string;
  unitId: string;
  lotId: string;
  day: string;
  note: string;
  /** Maliyet payı elle mi yazılıyor. */
  shares: boolean;
  lines: CutDraft[];
}

/** Yüzde metni → onbinde; geçersizse null. */
export function shareBpOf(text: string): number | null {
  const n = parseQty(text);
  return n === null || n < 0 || n > 100 ? null : Math.round(n * 100);
}

/** Miktarı parçalanan ürünle kıyaslanamayan (adet ya da başka türden birim) parça varsa pay elle yazılır. */
export function sharesNeeded(d: CuttingDraft, products: LookupProduct[]): boolean {
  const family = (id: string) => products.find((p) => p.id === id)?.family;
  const input = family(d.productId);
  if (!input) return false;
  return d.lines.some((l) => l.productId && (input === 'PIECE' || family(l.productId) !== input));
}

/** Yazılanlardan fire: parçalanan ürünün seçili birimiyle. Kıyaslanamıyor ya da eksikse null. */
export function cuttingWaste(d: CuttingDraft, products: LookupProduct[], units: UnitRef[]): { quantity: number; percent: number } | null {
  const input = parseQty(d.quantity);
  const unit = units.find((u) => u.id === d.unitId);
  if (!input || input < 0 || !unit || sharesNeeded(d, products)) return null;
  let out = 0;
  let any = false;
  for (const l of d.lines.filter((x) => x.productId)) {
    const q = parseQty(l.quantity);
    const u = units.find((x) => x.id === l.unitId);
    if (!q || !u) continue;
    any = true;
    out += (q * u.ratio) / unit.ratio;
  }
  if (!any) return null;
  const quantity = Math.round((input - out) * 1e4) / 1e4;
  return { quantity, percent: Math.round((quantity / input) * 1e4) / 100 };
}

export const shareTotalBp = (d: CuttingDraft) => d.lines.filter((l) => l.productId).reduce((n, l) => n + (shareBpOf(l.share) ?? 0), 0);

/** Gönderilecek gövde; eksikse ileti. */
export function cuttingBody(d: CuttingDraft, products: LookupProduct[], units: UnitRef[]): Record<string, unknown> | string {
  const byId = (id: string) => products.find((p) => p.id === id);
  if (!d.sourceId) return t('Ürünün düşeceği depoyu seçin.');
  const input = byId(d.productId);
  if (!input) return t('Parçalanan ürünü seçin.');
  const quantity = parseQty(d.quantity);
  if (!quantity || quantity <= 0) return t('Parçalanan miktarı sıfırdan büyük bir sayı olarak girin.');
  if (!d.unitId) return t('{name} için birimi seçin.', { name: input.name });
  if (!d.day) return t('Günü seçin.');
  const rows = d.lines.filter((l) => l.productId);
  if (!rows.length) return t('En az bir parça ekleyin.');
  const shares = d.shares || sharesNeeded(d, products);
  const lines = [];
  for (const l of rows) {
    const p = byId(l.productId);
    if (!p) return t('Parçayı seçin.');
    if (p.id === input.id) return t('Parçalanan ürün parçaların arasında olamaz.');
    if (rows.some((x) => x !== l && x.productId === l.productId)) return t('{name} iki kez yazılmış; miktarlarını tek satırda toplayın.', { name: p.name });
    const q = parseQty(l.quantity);
    if (!q || q <= 0) return t('{name} için miktarı sıfırdan büyük bir sayı olarak girin.', { name: p.name });
    if (!l.unitId) return t('{name} için birimi seçin.', { name: p.name });
    const costShareBp = shares ? (l.share.trim() ? shareBpOf(l.share) : null) : null;
    if (shares && costShareBp === null) return t('{name}: maliyet payını 0 ile 100 arasında yazın.', { name: p.name });
    lines.push({ productId: p.id, quantity: q, unitId: l.unitId, costShareBp, lotNo: (p.trackLots && l.lotNo.trim()) || null, expiryDate: (p.trackLots && l.expiry) || null });
  }
  if (shares && shareTotalBp(d) !== 10_000) return t('Maliyet paylarının toplamı yüzde 100 olmalı.');
  const waste = cuttingWaste(d, products, units);
  if (waste && waste.quantity < 0) return t('Parçaların toplamı parçalanan miktarı geçiyor.');
  return { sourceWarehouseId: d.sourceId, outputWarehouseId: d.outputId || null, productId: input.id, quantity, unitId: d.unitId, lotId: (input.trackLots && d.lotId) || null, day: d.day, note: d.note.trim() || null, lines };
}
