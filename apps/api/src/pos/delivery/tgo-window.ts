type WindowQuery = {
  supplierId: string;
  storeId: string;
  orderNumber: string;
  from: number;
  until: number;
};

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const identifier = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v === v.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(v);
const nonnegative = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const inScope = (value: unknown, id: string) =>
  value === id || (nonnegative(value) && String(value) === id);

/** Validate the entire result before selecting. A later row may invalidate an earlier match. */
export function selectTestOrder(raw: unknown, query: WindowQuery): unknown {
  if (!query || !identifier(query.supplierId) || !identifier(query.storeId) || !identifier(query.orderNumber) ||
      !nonnegative(query.from) || !nonnegative(query.until) || query.from > query.until || !record(raw)) {
    throw new Error('TGO_MISMATCH');
  }
  const { page, size, totalPages, totalCount, content } = raw;
  if (!nonnegative(page) || size !== 50 || !nonnegative(totalPages) || !nonnegative(totalCount) || !Array.isArray(content)) {
    throw new Error('TGO_MISMATCH');
  }
  if (page !== 0 || totalPages > 1 || content.length > 50 || totalCount !== content.length) {
    throw new Error('TGO_WINDOW');
  }
  if (totalPages === 0 && totalCount !== 0) throw new Error('TGO_MISMATCH');

  let match: Record<string, unknown> | undefined;
  const ids = new Set<string>();
  for (const item of content) {
    if (!record(item)) throw new Error('TGO_MISMATCH');
    const { id, supplierId, storeId, packageModificationDate, orderNumber } = item;
    if (!inScope(supplierId, query.supplierId) || !inScope(storeId, query.storeId) ||
        !nonnegative(packageModificationDate) || packageModificationDate < query.from || packageModificationDate > query.until ||
        !identifier(id) || ids.has(id) || !identifier(orderNumber)) {
      throw new Error('TGO_MISMATCH');
    }
    ids.add(id);
    if (orderNumber !== query.orderNumber) continue;
    if (match || item.testPackage !== true || !/^[a-zA-Z0-9]{64}$/.test(id)) throw new Error('TGO_MISMATCH');
    match = item;
  }
  if (!match) throw new Error('TGO_NOT_FOUND');
  return match;
}
