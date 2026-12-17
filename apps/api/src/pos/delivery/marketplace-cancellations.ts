import type { Tx } from '../../db/prisma.service';
import type { Scope } from './drivers';

export function wasCancelled(raw:unknown) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return false;
  const data=raw as Record<string,unknown>;
  return data.source==='bridge-v1' && data.remoteCancelled===true;
}

export const cancellationReason='Platform iptali';

export function afterCancellation(actions:string[],manager=false) {
  return actions.filter(action=>action==='reject'||action==='cancel'||(manager && action==='fail'));
}

// The caller holds the same advisory branch lock as order import and approval.
// Keep a durable record even for notifications that predate the first order.
export async function rememberCancellations(tx:Tx, scope:Scope, platform:string, store:string, ids:string[]) {
  if (!ids.length) return 0;
  const {accountId,branchId}=scope;
  const inserted=await tx.$queryRaw<{id:string}[]>`
    WITH cleared AS (
      DELETE FROM pos_marketplace_receipts
      WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid
        AND platform=${platform} AND remote_branch=${store} AND external_id=ANY(${ids}::text[])
    )
    INSERT INTO pos_marketplace_cancellations(account_id,branch_id,platform,remote_branch,external_id)
    SELECT ${accountId}::uuid,${branchId}::uuid,${platform},${store},unnest(${ids}::text[])
    ON CONFLICT DO NOTHING RETURNING external_id AS id`;
  if (!inserted.length) return 0;
  const affected=await tx.$queryRaw<{id:string}[]>`
    UPDATE pos_external_orders SET raw=raw || '{"remoteCancelled":true}'::jsonb
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND platform=${platform}
      AND raw->>'source'='bridge-v1' AND raw->>'remoteBranch'=${store}
      AND external_id=ANY(${inserted.map(row=>row.id)}::text[])
    RETURNING delivery_id AS id`;
  // Do not fabricate a refund, staff approval or courier recall. A local
  // operator reconciles these through the existing permission-checked actions.
  if (affected.length) await tx.$executeRaw`
    UPDATE pos_deliveries
    SET kitchen_due=CASE WHEN kitchen_at IS NULL AND completed_at IS NULL THEN NULL ELSE kitchen_due END,
        timeline=timeline || jsonb_build_array(jsonb_build_object('action','remoteCancel','at',clock_timestamp(),'by','Platform'))
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND id=ANY(${affected.map(row=>row.id)}::uuid[])`;
  // Include the stop in KDS incremental polling even though the ticket remains open.
  if (affected.length) await tx.$executeRaw`
    UPDATE pos_kitchen_orders k SET updated_at=clock_timestamp()
    FROM pos_deliveries d WHERE d.account_id=${accountId}::uuid AND d.branch_id=${branchId}::uuid
      AND d.id=ANY(${affected.map(row=>row.id)}::uuid[])
      AND (k.account_id,k.branch_id,k.ticket_id)=(d.account_id,d.branch_id,d.ticket_id)`;
  return inserted.length;
}

export async function cancelledIds(tx:Tx, scope:Scope, platform:string, store:string, ids:string[]) {
  if (!ids.length) return new Set<string>();
  const rows=await tx.$queryRaw<{id:string}[]>`
    SELECT external_id AS id FROM pos_marketplace_cancellations
    WHERE account_id=${scope.accountId}::uuid AND branch_id=${scope.branchId}::uuid
      AND platform=${platform} AND remote_branch=${store} AND external_id=ANY(${ids}::text[])`;
  return new Set(rows.map(row=>row.id));
}
