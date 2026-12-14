import type { Tx } from '../../db/prisma.service';

interface Scope { accountId: string; branchId: string; terminalId?: string | null }

/** Terminal tercihi taşınmış veya arşivlenmişse yalnız aynı şubenin varsayılanına dön. */
export async function billPrinter(tx: Tx, ctx: Scope) {
  const { accountId, branchId, terminalId } = ctx;
  const where = { accountId, branchId, archivedAt: null, kind: 'PRINTER', deviceType: { not: 'LABEL' } };
  const terminal = terminalId && await tx.posTerminal.findFirst({
    where: { accountId, branchId, id: terminalId, revokedAt: null },
    select: { billPrinterId: true },
  });
  if (terminal && terminal.billPrinterId) {
    const chosen = await tx.posPrinter.findFirst({ where: { ...where, id: terminal.billPrinterId } });
    if (chosen) return chosen;
  }
  return tx.posPrinter.findFirst({ where: { ...where, isDefault: true } });
}

export async function paymentDrawerEnabled(tx: Tx, ctx: Scope) {
  if (!ctx.terminalId) return false;
  return !!await tx.posTerminal.count({
    where: { accountId: ctx.accountId, branchId: ctx.branchId, id: ctx.terminalId, revokedAt: null, paymentDrawerEnabled: true },
  });
}
