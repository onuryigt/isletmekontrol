/** Belge durumlarının kişi bazında özeti (liste ve kart rozetleri için). */
import type { Tx } from '../db/prisma.service';
import { documentStatus, isoDay } from './validators';

export interface DocumentSummary {
  total: number;
  expired: number;
  expiring: number;
  /** Zorunlu türlerden kişide hiç bulunmayanların sayısı. */
  missing: number;
}

export const emptySummary = (): DocumentSummary => ({ total: 0, expired: 0, expiring: 0, missing: 0 });

/**
 * Verilen kişilerin belge özeti. Aynı türden birden fazla belge varsa en geç
 * biteni (ya da süresiz olanı) sayılır: yenilenen belgenin eski kopyası
 * "süresi doldu" diye görünmez. `activeIds`: eksik belge yalnızca etkin
 * çalışanlar için aranır.
 */
export async function documentSummaries(tx: Tx, membershipIds: string[], activeIds: Set<string>, today: string): Promise<Map<string, DocumentSummary>> {
  const out = new Map<string, DocumentSummary>();
  if (!membershipIds.length) return out;
  const [types, docs] = await Promise.all([
    tx.personnelDocumentType.findMany({ where: { archivedAt: null }, select: { id: true, warnDays: true, required: true } }),
    tx.memberDocument.findMany({
      where: { membershipId: { in: membershipIds } },
      select: { membershipId: true, typeId: true, expiresOn: true, type: { select: { warnDays: true, archivedAt: true } } },
    }),
  ]);
  const required = types.filter((t) => t.required);
  const best = new Map<string, { expiresOn: string | null; warnDays: number }>();
  const have = new Map<string, Set<string>>();
  for (const d of docs) {
    const s = out.get(d.membershipId) ?? emptySummary();
    s.total += 1;
    out.set(d.membershipId, s);
    if (!have.has(d.membershipId)) have.set(d.membershipId, new Set());
    have.get(d.membershipId)!.add(d.typeId);
    if (d.type.archivedAt) continue;
    const key = `${d.membershipId}:${d.typeId}`;
    const exp = d.expiresOn ? isoDay(d.expiresOn) : null;
    const prev = best.get(key);
    if (!prev || (prev.expiresOn !== null && (exp === null || exp > prev.expiresOn))) best.set(key, { expiresOn: exp, warnDays: d.type.warnDays });
  }
  for (const [key, b] of best) {
    const s = out.get(key.split(':')[0])!;
    const st = documentStatus(b.expiresOn, b.warnDays, today).status;
    if (st === 'EXPIRED') s.expired += 1;
    else if (st === 'EXPIRING') s.expiring += 1;
  }
  if (required.length) {
    for (const id of membershipIds) {
      if (!activeIds.has(id)) continue;
      const mine = have.get(id) ?? new Set<string>();
      const missing = required.filter((t) => !mine.has(t.id)).length;
      if (!missing) continue;
      const s = out.get(id) ?? emptySummary();
      s.missing = missing;
      out.set(id, s);
    }
  }
  return out;
}
