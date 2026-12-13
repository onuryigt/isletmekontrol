/** Yerel ajan durumu ve kaynak başına günlük sayaçlar (52. aşama). */
import { Prisma } from '@prisma/client';

import { Tx } from '../db/prisma.service';

/** Kalp atışı bu kadar dakikadır gelmiyorsa ajan "gecikti". */
export const AGENT_LATE_MINUTES = 5;
/** Kalp atışı bu kadar dakikadır gelmiyorsa ajan "koptu" (bir kez bildirim). */
export const AGENT_DOWN_MINUTES = 30;
export type AgentStatus = 'OK' | 'LATE' | 'DOWN' | 'NEVER';

export function agentStatus(lastHeartbeatAt: Date | null, now = new Date()): AgentStatus {
  if (!lastHeartbeatAt) return 'NEVER';
  const min = (now.getTime() - lastHeartbeatAt.getTime()) / 60_000;
  if (min > AGENT_DOWN_MINUTES) return 'DOWN';
  if (min > AGENT_LATE_MINUTES) return 'LATE';
  return 'OK';
}

export interface SourceCounters {
  accepted: number;
  rejected: number;
  dryRun: number;
  lastRejectedAt: Date | null;
  lastErrorCode: string | null;
}

/** Kaynak başına bugünkü (son 24 saat) kabul / ret / kuru deneme sayıları; kalp atışları sayılmaz. */
export async function sourceCounters(tx: Tx, sourceIds: string[], since: Date): Promise<Map<string, SourceCounters>> {
  const out = new Map<string, SourceCounters>();
  if (!sourceIds.length) return out;
  const rows = await tx.$queryRaw<{ source_id: string; outcome: string; n: number; last_at: Date }[]>(Prisma.sql`
    SELECT source_id::text AS source_id, outcome::text AS outcome, count(*)::int AS n, max(created_at) AS last_at
    FROM sales_source_events
    WHERE source_id = ANY(${sourceIds}::uuid[]) AND created_at >= ${since} AND kind::text <> 'HEARTBEAT'
    GROUP BY source_id, outcome`);
  for (const id of sourceIds) out.set(id, { accepted: 0, rejected: 0, dryRun: 0, lastRejectedAt: null, lastErrorCode: null });
  for (const r of rows) {
    const c = out.get(r.source_id)!;
    if (r.outcome === 'ACCEPTED') c.accepted = r.n;
    if (r.outcome === 'REJECTED') {
      c.rejected = r.n;
      c.lastRejectedAt = r.last_at;
    }
    if (r.outcome === 'DRY_RUN') c.dryRun = r.n;
  }
  const lastErrors = await tx.$queryRaw<{ source_id: string; error_code: string }[]>(Prisma.sql`
    SELECT DISTINCT ON (source_id) source_id::text AS source_id, error_code
    FROM sales_source_events
    WHERE source_id = ANY(${sourceIds}::uuid[]) AND created_at >= ${since} AND outcome::text = 'REJECTED'
    ORDER BY source_id, created_at DESC`);
  for (const r of lastErrors) out.get(r.source_id)!.lastErrorCode = r.error_code;
  return out;
}

