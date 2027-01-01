/**
 * Karekodu az okutulan masalar: aynı şubede öteki masaların misafiri menüyü açarken bu masanınki açmıyorsa kod
 * yerinden düşmüş, yıpranmış ya da ters duruyor olabilir. Ölçü şubenin kendi olağan oranıdır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';

/** Olağan oranla en az bu kadar okutma beklenen masa yazılır: ilk haftalarda az kayıtla sağlam kod gösterilmesin. */
const MIN_EXPECTED = 15;
/** Olağan oran, en az bu kadar hesabı olan en az bu kadar öteki masadan okunur. */
const MIN_SEATED = 10, MIN_TABLES = 3;
/** Beklenenin bu kadarı ve altı "az" sayılır. */
const RARE = 0.1;
const LIMIT = 20;

export interface TableScans { id: string; name: string; area: string; /** Masada ödenen hesap. */ seated: number; /** Menünün açılışı. */ scans: number }

export function rarelyScanned(rows: TableScans[]): (TableScans & { usual: number })[] {
  return rows.flatMap((r) => {
    // Öteki masaların ortancası: bağlantısı paylaşılıp çok açılan tek masa olağanı yükseltmez, masanın kendisi düşürmez.
    const rates = rows.filter((x) => x.id !== r.id && x.seated >= MIN_SEATED).map((x) => x.scans / x.seated).sort((a, b) => a - b);
    const mid = rates.length >> 1;
    const usual = rates.length < MIN_TABLES ? 0 : Math.round(r.seated * (rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2));
    return usual >= MIN_EXPECTED && r.scans <= usual * RARE ? [{ ...r, usual }] : [];
  }).sort((a, b) => b.usual - b.scans - (a.usual - a.scans) || a.name.localeCompare(b.name, 'tr', { numeric: true })).slice(0, LIMIT);
}

/** Masalar kaydedilmeye başladığı andan sayılır. Aralıkta masadan açılış yoksa `null`. */
export async function tableCodes(tx: Tx, s: { accountId: string; branchId: string }, range: { fromAt: Date; until: Date }) {
  const first = await tx.posQrVisit.findFirst({ where: { branchId: s.branchId, tableId: { not: null }, createdAt: { gte: range.fromAt, lt: range.until } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
  if (!first) return null;
  const rows = await tx.$queryRaw<TableScans[]>(Prisma.sql`
    WITH scans AS (
      SELECT table_id AS id, count(*)::int AS n FROM pos_qr_visits
      WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid AND item_id IS NULL AND table_id IS NOT NULL AND created_at >= ${range.fromAt} AND created_at < ${range.until} GROUP BY 1
    ), seated AS (
      SELECT table_id AS id, count(*)::int AS n FROM pos_tickets
      WHERE branch_id = ${s.branchId}::uuid AND status = 'PAID' AND table_id IS NOT NULL AND closed_at >= ${first.createdAt} AND closed_at < ${range.until} GROUP BY 1
    )
    SELECT t.id, t.name, a.name AS area, COALESCE(seated.n, 0)::int AS seated, COALESCE(scans.n, 0)::int AS scans
    FROM pos_tables t JOIN pos_areas a ON a.id = t.area_id AND a.archived_at IS NULL LEFT JOIN scans ON scans.id = t.id LEFT JOIN seated ON seated.id = t.id
    WHERE t.branch_id = ${s.branchId}::uuid AND t.archived_at IS NULL`);
  const sum = (of: (r: TableScans) => number) => rows.reduce((n, r) => n + of(r), 0);
  return { since: first.createdAt, scans: sum((r) => r.scans), seated: sum((r) => r.seated), rare: rarelyScanned(rows) };
}
