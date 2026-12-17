import type { Tx } from '../db/prisma.service';

// Connections that predate Market remain controlled by their existing settings.
// A declaration can restrict an existing adapter, never enable it on its own.
export async function marketPaused(tx: Tx, accountId: string, branchId: string, key: string) {
  const [row] = await tx.$queryRaw<{ enabled: boolean }[]>`SELECT enabled FROM market_installations
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND integration_key=${key}`;
  return row?.enabled === false;
}
