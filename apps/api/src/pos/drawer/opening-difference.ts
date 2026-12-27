import type { Tx } from '../../db/prisma.service';
import { tillName } from './tills';

/** Kasada bırakılandan farklı tutarla açılan kasa. Yalnız gösterilir, hiçbir toplama girmez. */
export interface OpeningDifference {
  sessionId: string;
  name: string;
  /** Kasayı açan kişi. */
  openedBy: string;
  openedAt: Date;
  /** Aynı kasada son sayımda bırakılan para. */
  previousCarryOver: number;
  opening: number;
  /** Açılış eksi bırakılan: eksi değer eksik para. */
  openingDifference: number;
}

/** Aralıktaki iş günlerinde farklı tutarla açılan kasalar, açılış sırasıyla; anahtar `şube|gün`. */
export async function openingDifferences(tx: Tx, branchIds: string[], from: string, to: string): Promise<Map<string, OpeningDifference[]>> {
  const found = new Map<string, OpeningDifference[]>();
  if (!branchIds.length) return found;
  const rows = await tx.$queryRaw<(Omit<OpeningDifference, 'name' | 'openingDifference'> & { key: string; till: string | null })[]>`
    SELECT s.branch_id || '|' || to_char(s.business_date, 'YYYY-MM-DD') AS key, s.id AS "sessionId", d.name AS till, s.opened_by AS "openedBy", s.opened_at AS "openedAt",
      last.carry_over AS "previousCarryOver", s.opening
    FROM pos_drawer_sessions s
    JOIN pos_drawers d ON d.id = s.drawer_id AND d.account_id = s.account_id
    JOIN LATERAL (SELECT x.carry_over FROM pos_drawer_sessions x
      WHERE x.account_id = s.account_id AND x.branch_id = s.branch_id AND x.drawer_id = s.drawer_id AND x.closed_at IS NOT NULL AND x.opened_at < s.opened_at
      ORDER BY x.opened_at DESC LIMIT 1) last ON last.carry_over <> s.opening
    WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND s.business_date BETWEEN ${from}::date AND ${to}::date
    ORDER BY s.opened_at`;
  for (const { key, till, ...row } of rows) {
    found.set(key, [...(found.get(key) ?? []), { ...row, name: tillName({ name: till }), openingDifference: row.opening - row.previousCarryOver }]);
  }
  return found;
}
