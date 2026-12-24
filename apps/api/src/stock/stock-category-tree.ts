/**
 * Kademeli stok grubu: üst grup altındaki bütün grupları kapsar. Süzgeçler,
 * sayım kapsamı ve grup toplamları aynı ağacı kullanır.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

/** En üst grup dahil iç içe geçebilen basamak sayısı. */
export const MAX_GROUP_DEPTH = 4;

export interface GroupNode {
  id: string;
  name: string;
  parentId: string | null;
}

/** Grup ve bütün üstleri, kendisinden yukarı doğru. Bozuk veride (döngü) durur. */
function chain(byId: Map<string, GroupNode>, id: string): GroupNode[] {
  const out: GroupNode[] = [];
  const seen = new Set<string>();
  for (let n = byId.get(id); n && !seen.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) {
    seen.add(n.id);
    out.push(n);
  }
  return out;
}

/** En üstteki grup 1. basamaktır. */
export function groupDepths(nodes: readonly GroupNode[]): Map<string, number> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return new Map(nodes.map((n) => [n.id, chain(byId, n.id).length]));
}

/** Verilen gruplar ve altlarındaki bütün gruplar. */
export function withDescendants(nodes: readonly GroupNode[], given: readonly string[]): string[] {
  // İstekteki kimlik büyük harfle de yazılabilir; ağaçta küçük harflidir.
  const ids = given.map((id) => id.toLowerCase());
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const wanted = new Set(ids);
  return [...new Set([...ids, ...nodes.filter((n) => chain(byId, n.id).some((a) => wanted.has(a.id))).map((n) => n.id)])];
}

/** `id` grubunun `parentId` altına girmesi döngü kurar ya da basamak sınırını aşarsa nedeniyle reddeder. Yeni grupta `id` boştur. */
export function assertGroupParent(nodes: readonly GroupNode[], id: string | null, parentId: string) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const above = chain(byId, parentId.toLowerCase());
  if (id && above.some((n) => n.id === id)) throw new BadRequestException({ statusCode: 400, code: 'STOCK_GROUP_CYCLE', message: 'Grup kendisinin ya da altındaki bir grubun altına alınamaz.' });
  const depths = groupDepths(nodes);
  const height = id ? Math.max(...withDescendants(nodes, [id]).map((d) => depths.get(d)!)) - depths.get(id)! + 1 : 1;
  if (above.length + height > MAX_GROUP_DEPTH) throw new BadRequestException({ statusCode: 400, code: 'STOCK_GROUP_DEPTH', message: tmsg('Stok grupları en fazla {sayi} basamak iç içe olabilir.', { sayi: MAX_GROUP_DEPTH }) });
}

/**
 * Satırları kendi grubunda ve bütün üst gruplarında toplar. Satırı olmayan grup
 * gelmez; sıra `nodes` sırasıdır, alt grup üstünün hemen ardından gelir.
 */
export function rollUp<R, S extends object>(nodes: readonly GroupNode[], rows: readonly R[], groupOf: (r: R) => string, zero: () => S, add: (sum: S, r: R) => void): (GroupNode & { depth: number } & S)[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const sums = new Map<string, S>();
  for (const r of rows) {
    for (const n of chain(byId, groupOf(r))) {
      const s = sums.get(n.id) ?? zero();
      add(s, r);
      sums.set(n.id, s);
    }
  }
  const out: (GroupNode & { depth: number } & S)[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const n of nodes) {
      const sum = n.parentId === parentId ? sums.get(n.id) : undefined;
      if (!sum) continue;
      out.push({ id: n.id, name: n.name, parentId: n.parentId, depth, ...sum });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 1);
  return out;
}

const NODE = { id: true, name: true, parentId: true } satisfies Prisma.StockCategorySelect;

/** İşletmelerin bütün grupları (arşivdekiler dahil), ekran sırasıyla. */
export const loadGroups = (tx: Tx, businessIds: readonly string[]): Promise<GroupNode[]> =>
  tx.stockCategory.findMany({ where: { businessId: { in: [...businessIds] } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: NODE });

/** Süzgeçteki grubun kapsadığı gruplar. Süzgeç yoksa boş. */
export async function groupScope(tx: Tx, businessIds: readonly string[], categoryId: string | undefined): Promise<string[] | undefined> {
  return categoryId ? withDescendants(await loadGroups(tx, businessIds), [categoryId]) : undefined;
}

/** Üst grup değişiklikleri işletme başına sıraya girer: aynı anda gelen iki taşıma birlikte döngü kuramaz. */
export const lockGroups = (tx: Tx, businessId: string) => tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-category-tree:${businessId}`}, 0))`);
