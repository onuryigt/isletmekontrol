import type { Tx } from '../../db/prisma.service';
import { billPrinter, paymentDrawerEnabled } from './terminal-print';

describe('Terminalin fiş ve çekmece tercihleri', () => {
  const ctx = { accountId: 'hesap', branchId: 'şube', terminalId: 'kasa' };
  const scope = { accountId: ctx.accountId, branchId: ctx.branchId };
  const terminal = { ...scope, id: ctx.terminalId, revokedAt: null };

  it('arşivlenen ya da başka şubeye taşınan hedef yerine aynı şubenin fiş yazıcısına döner', async () => {
    const findFirst = jest.fn().mockResolvedValue({ billPrinterId: 'eski' });
    const printer = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'yedek' });
    const tx = { posTerminal: { findFirst }, posPrinter: { findFirst: printer } } as unknown as Tx;
    expect(await billPrinter(tx, ctx)).toEqual({ id: 'yedek' });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: terminal }));
    const filter = { ...scope, kind: 'PRINTER', deviceType: { not: 'LABEL' }, archivedAt: null };
    expect(printer).toHaveBeenNthCalledWith(1, { where: { ...filter, id: 'eski' } });
    expect(printer).toHaveBeenNthCalledWith(2, { where: { ...filter, isDefault: true } });
  });

  it('yalnız hesabın ve şubenin açık terminalinde ödeme çekmecesini tetikler', async () => {
    const count = jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const tx = { posTerminal: { count } } as unknown as Tx;
    expect(await paymentDrawerEnabled(tx, scope)).toBe(false);
    expect(count).not.toHaveBeenCalled();
    expect(await paymentDrawerEnabled(tx, ctx)).toBe(false);
    expect(count).toHaveBeenCalledWith({ where: { ...terminal, paymentDrawerEnabled: true } });
    expect(await paymentDrawerEnabled(tx, ctx)).toBe(true);
  });
});
