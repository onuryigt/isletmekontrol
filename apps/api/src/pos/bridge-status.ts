import type { Tx } from '../db/prisma.service';
import type { PosBridgeRegistry } from './printing/bridge-registry';

/** Yalnız ekran uyarısı. İş yönlendirmesi ve yeniden deneme eşiği değişmez. */
export async function bridgeStatus(tx: Tx, registry: PosBridgeRegistry, scope: { accountId: string; branchId: string; terminalId?: string }, now = Date.now()) {
  const { accountId, branchId, terminalId } = scope;
  if (!terminalId) return null;
  const terminal = await tx.posTerminal.findFirst({
    where: { accountId, branchId, id: terminalId, revokedAt: null },
    select: { bridgeTerminalId: true, printBridgeId: true, billPrinterId: true },
  });
  if (!terminal) return null;
  // Sabit yazıcı köprüsü terminal seçiminin önüne geçer. Bulut yazıcısı yerel köprü beklemez.
  const where = { accountId, branchId, archivedAt: null, kind: 'PRINTER', deviceType: { not: 'LABEL' } };
  const select = { bridgeTerminalId: true, connection: true };
  const chosen = terminal.billPrinterId && await tx.posPrinter.findFirst({ where: { ...where, id: terminal.billPrinterId }, select });
  const bill = chosen || await tx.posPrinter.findFirst({ where: { ...where, isDefault: true }, select });
  const printId = bill?.connection === 'CLOUD' ? null : bill?.bridgeTerminalId ?? terminal.printBridgeId;
  const ids = [printId, terminal.bridgeTerminalId].filter((id): id is string => !!id);
  if (!ids.length) return null;
  return Math.min(...ids.map(id => {
    const c = registry.get(id);
    if (!c || c.accountId !== accountId || c.branchId !== branchId) return 0;
    return c.streams.size ? 6000 : Math.max(0, 6000 - Math.max(0, now - c.lastSeenAt));
  }));
}
