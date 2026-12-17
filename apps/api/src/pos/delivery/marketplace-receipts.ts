import { BadGatewayException, ConflictException } from '@nestjs/common';
import type { Tx } from '../../db/prisma.service';
import { assertSameOrder } from './bridge';
import type { RemoteOrder, Scope } from './drivers';
import { cancelledIds } from './marketplace-cancellations';

type Receipt = { externalId: string; fingerprint: string; total: number };
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const cents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;

// Called under the same branch lock as cancellation handling and ticket import.
// Keep only routing keys, a digest and integer kuruş. Never persist order payloads.
export async function recordReceipts(tx: Tx, s: Scope, platform: string, store: string, orders: RemoteOrder[]): Promise<number> {
  if (!orders.length) return 0;
  const stopped = await cancelledIds(tx, s, platform, store, orders.map(o => o.externalId));
  const active = orders.filter(o => !stopped.has(o.externalId));
  if (!active.length) return 0;
  const imported = await tx.posExternalOrder.findMany({
    where: { accountId: s.accountId, branchId: s.branchId, platform, externalId: { in: active.map(o => o.externalId) } },
    select: { externalId: true, raw: true },
  });
  const rows: (Receipt & { conflict: boolean })[] = [];
  for (const { externalId, raw, total } of active) {
    const entry = raw as Record<string, unknown>;
    if (entry?.source !== 'bridge-v1' || entry.remoteBranch !== store || !digest(entry.fingerprint) ||
        !cents(total) || total !== entry.total) throw new BadGatewayException('Platform sipariş özeti geçersiz.');
    const prior = imported.find(o => o.externalId === externalId);
    if (!prior) {
      rows.push({ externalId, fingerprint: entry.fingerprint, total, conflict: false });
      continue;
    }
    try {
      assertSameOrder(prior.raw, raw);
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      // For a previously imported order, the ticket is the source of truth.
      const saved = prior.raw as Record<string, unknown> | null;
      rows.push({ externalId, conflict: true,
        fingerprint: digest(saved?.fingerprint) ? saved.fingerprint : entry.fingerprint,
        total: cents(saved?.total) ? saved.total : total });
    }
  }
  if (!rows.length) return 0;
  // First sighting wins. Repeated polls cannot reset the age or replace the
  // original fingerprint. Only the transition into conflict writes a new version.
  return tx.$executeRaw`
    INSERT INTO pos_marketplace_receipts AS receipt
      (account_id, branch_id, platform, remote_branch, external_id, fingerprint, total, conflict)
    SELECT ${s.accountId}::uuid, ${s.branchId}::uuid, ${platform}, ${store},
           r."externalId", r.fingerprint, r.total, r.conflict
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS r("externalId" text, fingerprint text, total int, conflict boolean)
    ON CONFLICT (account_id, branch_id, platform, remote_branch, external_id)
    DO UPDATE SET conflict = true
    WHERE NOT receipt.conflict AND (EXCLUDED.conflict OR receipt.fingerprint <> EXCLUDED.fingerprint
      OR receipt.total <> EXCLUDED.total)`;
}

// A later poll matching the first sighting may resolve a conflict. The conflict
// flag itself is not a permanent block. Already imported orders use their own raw.
export async function verifyReceipts(tx: Tx, s: Scope, platform: string, store: string, orders: RemoteOrder[]) {
  if (!orders.length) return;
  const byId = new Map(orders.map(order => [order.externalId, order]));
  const receipts = await tx.$queryRaw<Receipt[]>`
    SELECT external_id AS "externalId", fingerprint, total FROM pos_marketplace_receipts
    WHERE account_id=${s.accountId}::uuid AND branch_id=${s.branchId}::uuid
      AND platform=${platform} AND remote_branch=${store} AND external_id=ANY(${[...byId.keys()]}::text[])`;
  for (const { externalId, fingerprint, total } of receipts) {
    assertSameOrder({ source: 'bridge-v1', remoteBranch: store, fingerprint, total }, byId.get(externalId)?.raw);
  }
}

export async function clearReceipts(tx: Tx, s: Scope, platform: string, store: string, ids: string[]) {
  if (!ids.length) return;
  await tx.$executeRaw`
    DELETE FROM pos_marketplace_receipts
    WHERE account_id=${s.accountId}::uuid AND branch_id=${s.branchId}::uuid
      AND platform=${platform} AND remote_branch=${store} AND external_id=ANY(${ids}::text[])`;
}
