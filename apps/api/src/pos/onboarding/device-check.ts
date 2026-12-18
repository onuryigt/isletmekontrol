import type { Tx } from '../../db/prisma.service';

type DeviceCheck = 'printer' | 'kitchen' | 'fiscal';

// Configuration writes and pass invalidation commit together. Printer telemetry
// also changes updated_at, so it cannot distinguish a move from a successful print.
export async function reopenDeviceChecks(tx: Tx, accountId: string, branchId: string, tasks: DeviceCheck[]) {
  await tx.$executeRaw`UPDATE pos_field_checks
    SET status='pending', revision=revision+1, checked_at=clock_timestamp()
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid
      AND task=ANY(${tasks}::text[]) AND status='passed'`;
}
