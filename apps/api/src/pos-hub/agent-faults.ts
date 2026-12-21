/**
 * u-merkez F12: yerel kasa ajanı arıza kaydı.
 *
 * Ajan "koptu" eşiğini (AGENT_DOWN_MINUTES) aşınca zamanlayıcı kendiliğinden
 * bir arıza açar; kesintinin başı son sinyaldir. Ajan yeniden sinyal
 * gönderince arıza kapanır ve kesinti süresi (son sinyal → dönüş) ölçülür.
 * Ajan listeden kaldırılır ya da anahtarı iptal edilirse açık arıza o nedenle
 * kapanır. Şube bazında özet: arıza sayısı, açık olan, toplam / ortalama /
 * en uzun kesinti.
 */
import type { Tx } from '../db/prisma.service';

export type FaultCloseReason = 'RECOVERED' | 'REMOVED' | 'KEY_REVOKED';

export const FAULT_CLOSE_LABEL: Record<FaultCloseReason, string> = {
  RECOVERED: 'Ajan yeniden bağlandı',
  REMOVED: 'Ajan listeden kaldırıldı',
  KEY_REVOKED: 'Kasa anahtarı iptal edildi',
};

/** Ajan için açık arıza yoksa açar. Açıldıysa true. */
export async function openAgentFault(
  tx: Tx,
  a: { id: string; accountId: string; branchId: string; sourceId: string; name: string; hostname: string | null; lastHeartbeatAt: Date | null; lastError: string | null; createdAt: Date },
  now: Date,
): Promise<boolean> {
  const open = await tx.posAgentFault.findFirst({ where: { agentId: a.id, closedAt: null }, select: { id: true } });
  if (open) return false;
  await tx.posAgentFault.create({
    data: {
      accountId: a.accountId,
      branchId: a.branchId,
      sourceId: a.sourceId,
      agentId: a.id,
      agentName: a.name,
      hostname: a.hostname,
      downSince: a.lastHeartbeatAt ?? a.createdAt,
      detectedAt: now,
      lastError: a.lastError?.slice(0, 500) ?? null,
    },
  });
  return true;
}

/** Ajanın açık arızasını kapatır (varsa). Kapatılan sayısını döner. */
export async function closeAgentFaults(tx: Tx, agentId: string, now: Date, reason: FaultCloseReason): Promise<number> {
  const r = await tx.posAgentFault.updateMany({ where: { agentId, closedAt: null }, data: { closedAt: now, closeReason: reason } });
  return r.count;
}

export interface FaultRow {
  branchId: string;
  downSince: Date;
  closedAt: Date | null;
}

export interface BranchFaultSummary {
  branchId: string;
  count: number;
  open: number;
  /** Kapanan arızaların toplam kesintisi (dakika). */
  totalMinutes: number;
  /** Kapanan arızaların ortalama kapanış süresi (dakika); kapanan yoksa null. */
  avgMinutes: number | null;
  /** En uzun kesinti; açık arıza şimdiye kadar sayılır. */
  longestMinutes: number;
  lastAt: Date | null;
}

export const faultMinutes = (f: { downSince: Date; closedAt: Date | null }, now: Date) =>
  Math.max(0, Math.round(((f.closedAt ?? now).getTime() - f.downSince.getTime()) / 60_000));

/** Şube bazında arıza özeti (en çok arızalı önde). */
export function summarizeFaults(rows: FaultRow[], now: Date): BranchFaultSummary[] {
  const by = new Map<string, FaultRow[]>();
  for (const r of rows) by.set(r.branchId, [...(by.get(r.branchId) ?? []), r]);
  return [...by.entries()]
    .map(([branchId, list]) => {
      const closed = list.filter((f) => f.closedAt);
      const total = closed.reduce((s, f) => s + faultMinutes(f, now), 0);
      return {
        branchId,
        count: list.length,
        open: list.length - closed.length,
        totalMinutes: total,
        avgMinutes: closed.length ? Math.round(total / closed.length) : null,
        longestMinutes: Math.max(...list.map((f) => faultMinutes(f, now))),
        lastAt: list.reduce<Date | null>((m, f) => (!m || f.downSince > m ? f.downSince : m), null),
      };
    })
    .sort((a, b) => b.count - a.count || b.totalMinutes - a.totalMinutes);
}
