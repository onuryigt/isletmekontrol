/**
 * Reçete ve malzeme maliyetini kim görür: stok ekranlarıyla aynı kural
 * (stok değerini gören ya da stoku yöneten). Satış yetkisi maliyet göstermez;
 * satış ve kasa yanıtları maliyeti bu denetimden geçirerek verir.
 */
import type { Access, BranchRef } from '../access/access';
import type { Tx } from '../db/prisma.service';

export const COST_READERS = ['STOCK_VIEW', 'STOCK_MANAGE'] as const;

export const COST_PERMISSION_NOTE = 'Reçete maliyetini görmek için raporun bütün şubelerinde stok değerini görme yetkisi gerekir.';

const seesBranchCost = (access: Access, b: BranchRef) => COST_READERS.some((p) => access.coversBranch(p, b));

/** Rapor: kapsadığı bütün şubelerde maliyet yetkisi gerekir. */
export const seesCost = (access: Access, branches: BranchRef[]): boolean => access.isOwner || branches.every((b) => seesBranchCost(access, b));

/** Reçete işletmenindir: şubelerinden birinde yetkisi olan reçete ekranında maliyeti görür; ürün kartı da öyle. */
export const seesRecipeCost = (access: Access, branches: BranchRef[]): boolean => access.isOwner || branches.some((b) => seesBranchCost(access, b));

/**
 * Depo transferinin fiyatı: iki taraftan birinde maliyet yetkisi yeter. Şube
 * müdürü başka şubeye kendi gönderdiği malın tutarını görmeyi sürdürür.
 */
export const seesTransferCost = (access: Access, t: { sourceBranchId: string; sourceBusinessId: string; targetBranchId: string; targetBusinessId: string }): boolean =>
  seesRecipeCost(access, [{ id: t.sourceBranchId, businessId: t.sourceBusinessId }, { id: t.targetBranchId, businessId: t.targetBusinessId }]);

/** İşletmenin (verilmezse hesabın) bütün şubeleri, arşivdekiler dahil: maliyet denetiminin kapsamı. */
export const costBranches = (tx: Tx, businessId?: string): Promise<BranchRef[]> => tx.branch.findMany({ where: businessId ? { businessId } : {}, select: { id: true, businessId: true } });

/** İşlem geçmişinde stok maliyeti taşıyan alanlar. Miktar ve ad alanları kalır. */
const AUDIT_COST_KEYS = ['unitCost', 'previousCost', 'unitCostBefore', 'unitCostAfter', 'cost', 'diffAmount', 'totalAmount', 'grandTotal', 'valueBefore', 'priceDeviations', 'extraCostChanges', 'priceChanges', 'markupBp', 'closingValue', 'cogsValue', 'wasteValue'];

/** Alış belgesinde alınan malın fiyatını veren alanlar: belge ve satır tutarları. */
const INVOICE_COST_KEYS = ['grandTotal', 'withheldVat', 'settlementDiscount', 'invoiceDiscount', 'shipping', 'rounding', 'allocated', 'unitPrice', 'lineDiscount', 'lineTotal', 'overAmount', 'effects', 'amount', 'acceptedAmount', 'invoiceTotal', 'payableAmount'];
/** İzin kaydında kişinin izin türü (ör. hastalık) ve yazılan neden. */
const LEAVE_PRIVATE_KEYS = ['type', 'note'];
/** Eğitimde kişiye verilen puan. */
const TRAINING_PRIVATE_KEYS = ['score', 'previousScore'];
/** Türü yazılmamış belge kaydı (gelen e-Fatura, okunan fatura, eski itiraz) alış sayılır. */
const COST_INVOICE_KINDS = ['PURCHASE', 'DISPATCH', undefined];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const drop = (o: Record<string, unknown>, hidden: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !hidden.includes(k)));

/** Gizli alanları kaydın kendisinden, önceki/sonraki değerlerden ve satır listelerinden çıkarır. */
function hide(meta: Record<string, unknown>, hidden: string[]) {
  const out = drop(meta, hidden);
  for (const k of ['before', 'after', 'old', 'new', 'changes', 'changed', 'lines', 'changeRows']) {
    const v = out[k];
    if (Array.isArray(v)) out[k] = v.filter((r) => !isObject(r) || !hidden.includes(r.field as string)).map((r) => (isObject(r) ? drop(r, hidden) : r));
    else if (isObject(v)) out[k] = drop(v, hidden);
  }
  return out;
}

/**
 * İşlem kaydının ayrıntısı, kişinin görebildiği tutarlarla. `stock`: stok,
 * üretim ve satın alma maliyetini görür. `invoice`: alış belgesinin tutarlarını
 * görür (maliyeti ya da bütün hesabın finansını gören). `leave`: bütün hesabın
 * izinlerini görür; görmeyene izin türü ve nedeni gitmez.
 * `training`: bütün hesabın personel dosyasını görür; görmeyene kişinin eğitim
 * puanı gitmez.
 */
export function auditMetaFor<T>(action: string, meta: T, sees: { stock: boolean; invoice: boolean; leave?: boolean; training?: boolean }): T {
  if (!isObject(meta)) return meta;
  if (action.startsWith('leave.')) return sees.leave ? meta : (hide(meta, LEAVE_PRIVATE_KEYS) as T);
  if (action.startsWith('training.')) return sees.training ? meta : (hide(meta, TRAINING_PRIVATE_KEYS) as T);
  if (/^((stock|production|purchase)\.|accounting\.period_)/.test(action)) {
    if (sees.stock) return meta;
    // Transfer düzeltmesinde önceki ve sonraki tutar, fiyat kuralında önceki oran bu adlarla yazılır; öteki kayıtlarda miktardır.
    const hidden = action === 'stock.transfer_updated' || action.startsWith('stock.transfer_price_rule_') ? [...AUDIT_COST_KEYS, 'before', 'after'] : AUDIT_COST_KEYS;
    return hide(meta, hidden) as T;
  }
  if (!sees.invoice && /^(ledger\.(invoice_|allocations_)|einvoice\.|invoice_read\.)/.test(action) && COST_INVOICE_KINDS.includes(meta.kind as string | undefined)) return hide(meta, INVOICE_COST_KEYS) as T;
  return meta;
}

/** Adisyon olayının içeriği; yetkisi olmayana ikramda saklanan reçete maliyeti çıkarılarak. */
export function eventPayloadFor<T>(type: string, payload: T, showCost: boolean): T {
  if (showCost || !payload || typeof payload !== 'object' || (type !== 'TREAT' && type !== 'UNTREAT')) return payload;
  const { cost: _cost, ...rest } = payload as Record<string, unknown>;
  if (rest.from && typeof rest.from === 'object') {
    const { cost: _from, ...from } = rest.from as Record<string, unknown>;
    rest.from = from;
  }
  return rest as T;
}
