import { rowsOf, type ChangeRow } from '../audit/changes';

/** Fatura kaleminin işlem kaydında izlenen alanları (tutarlar kuruş). */
export interface AuditLine {
  stockProductId?: string | null;
  productName: string;
  quantity: unknown;
  unit: string;
  unitPrice: unknown;
  vatRate: number;
  vatIncluded?: boolean | null;
  discount?: number | null;
  total: number;
}

const fields = (l: AuditLine) => ({ product: l.productName.trim(), quantity: Number(l.quantity), unit: l.unit.trim(), unitPrice: Number(l.unitPrice), vatRate: l.vatRate, vatIncluded: !!l.vatIncluded, lineDiscount: l.discount ?? 0, lineTotal: l.total });
const FIELDS = ['product', 'quantity', 'unit', 'unitPrice', 'vatRate', 'vatIncluded', 'lineDiscount', 'lineTotal'];

/**
 * Kalemler her kayıtta baştan yazılır; eskiyle yeni, stok kartı ya da adıyla
 * eşlenir. Aynı üründen iki satır sırasıyla eşlenir. Eklenen kalemin öncesi,
 * çıkarılanın sonrası boştur.
 */
export function lineChanges(before: AuditLine[], after: AuditLine[]): ChangeRow[] {
  const left = [...before];
  const take = (match: (l: AuditLine) => boolean) => {
    const i = left.findIndex(match);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const name = (l: AuditLine) => l.productName.trim();
  const pairs = after.map((l) => ({ l, old: take((o) => name(o) === name(l) && (o.stockProductId ?? null) === (l.stockProductId ?? null)) }));
  for (const p of pairs) p.old ??= take((o) => (p.l.stockProductId ? o.stockProductId === p.l.stockProductId : false) || name(o) === name(p.l));
  return [
    ...pairs.flatMap(({ l, old }) => rowsOf({ item: name(l) }, old && fields(old), fields(l))),
    ...left.flatMap((l) => rowsOf({ item: name(l) }, fields(l), Object.fromEntries(FIELDS.map((f) => [f, null])))),
  ];
}
