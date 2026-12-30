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

/** Cihazın etiket yazıcısı; seçilmemişse şubenin tek etiket yazıcısı. Birden çoksa tahmin edilmez. */
export async function labelPrinter(tx: Tx, ctx: Scope) {
  const { accountId, branchId, terminalId } = ctx;
  const where = { accountId, branchId, archivedAt: null, kind: 'PRINTER', deviceType: 'LABEL' };
  const terminal = terminalId && await tx.posTerminal.findFirst({ where: { accountId, branchId, id: terminalId, revokedAt: null }, select: { labelPrinterId: true } });
  const chosen = terminal && terminal.labelPrinterId && await tx.posPrinter.findFirst({ where: { ...where, id: terminal.labelPrinterId } });
  if (chosen) return chosen;
  const all = await tx.posPrinter.findMany({ where, take: 2 });
  return all.length === 1 ? all[0] : null;
}

/** Mutfak cihazının açılış ekranı; ekran arşivlenmişse bütün siparişler. */
export async function homeScreen(tx: Tx, ctx: Scope & { terminalId: string }) {
  const { accountId, branchId, terminalId } = ctx;
  const terminal = await tx.posTerminal.findFirst({ where: { accountId, branchId, id: terminalId }, select: { kitchenScreenId: true } });
  return terminal?.kitchenScreenId
    ? tx.posPrinter.findFirst({ where: { accountId, branchId, id: terminal.kitchenScreenId, kind: 'KDS', archivedAt: null }, select: { id: true, stationId: true } })
    : null;
}

export async function paymentDrawerEnabled(tx: Tx, ctx: Scope) {
  if (!ctx.terminalId) return false;
  return !!await tx.posTerminal.count({
    where: { accountId: ctx.accountId, branchId: ctx.branchId, id: ctx.terminalId, revokedAt: null, paymentDrawerEnabled: true },
  });
}
