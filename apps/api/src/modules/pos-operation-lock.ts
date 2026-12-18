import type { Tx } from '../db/prisma.service';
import { moduleDisabled } from './errors';

// Shared locks permit concurrent sales. Policy writers acquire the exclusive
// side before reading active work. Keep the lookup in the following statement
// so READ COMMITTED sees a switch committed while waiting for the lock.
export async function lockPosPolicy(tx:Tx,accountId:string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(110728,hashtext(${accountId}::uuid::text))::text`;
}
export async function guardPosOpening(tx:Tx,scope:{accountId:string;branchId:string}) {
  const {accountId,branchId}=scope;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(110728,hashtext(${accountId}::uuid::text))::text`;
  // Authentication and licensing are still enforced at entry. Only a
  // subsequent explicit shutdown can invalidate the in-flight operation.
  const [state] = await tx.$queryRaw<{blocked:boolean}[]>`
    SELECT EXISTS (SELECT FROM account_modules WHERE account_id=${accountId}::uuid
                   AND module IN ('POS','SALES') AND NOT enabled)
        OR EXISTS (SELECT FROM branch_module_policies WHERE account_id=${accountId}::uuid
                   AND branch_id=${branchId}::uuid AND blocked && ARRAY['POS','SALES']::text[]) AS blocked`;
  if (state.blocked) throw moduleDisabled('POS');
}
