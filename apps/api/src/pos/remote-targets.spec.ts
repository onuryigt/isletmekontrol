import type { Tx } from '../db/prisma.service';
import { applyTenantFilter } from '../db/tenant-filter';
import { approvalTargets, assertUnchanged } from './remote-targets';
import { approvalError, canDecideHere, defaults, failureCode } from './remote-policy';

const scope = { accountId: 'hesap', branchId: 'şube' };
const source = { id: 'a', businessId: 'işletme', version: 2, total: 900, payments: [
  { id: 'tahsilat', amount: 600, status: 'SUCCESS', tip: 100, change: 0, refundedAmount: 120 },
  { id: 'bekleyen', amount: 200, status: 'PENDING', tip: 0, change: 0 },
  { id: 'silinen', amount: 250, status: 'VOIDED', tip: 0, change: 0 },
], lines: [{ quantity: 1 }], refunds: [{ amount: 120 }] };
const cmd = { type: 'MOVE_LINES', version: 2, clientOpId: 'işlem', tableId: 'masa' } as const;

function setup() {
  const open = [{ id: 'b', version: 3 }];
  const rows = [structuredClone(source), { ...structuredClone(source), id: 'b', version: 3 }];
  const db = {
    $queryRaw: jest.fn(), $executeRaw: jest.fn(),
    posTable: { findFirst: jest.fn().mockResolvedValue({ name: 'Masa' }) },
    posTicket: { findMany: jest.fn(({ where }) => where.tableId ? open : rows) },
  };
  return { db, rows, open, get: () => approvalTargets(db as unknown as Tx, scope, source.id, cmd) };
}

describe('Talep anı ve uygulama hedefi', () => {
  it('masa hedefini mali denetime taşır, tutara bahşiş ve silineni katmaz', async () => {
    const { get, db } = setup();
    const { command, snapshot } = await get();
    expect(command.targetTicketId).toBe('b');
    expect(snapshot).toMatchObject({ targetVersion: 3, paid: 600, pending: 200, refundable: 480 });
    for (const [q] of db.posTicket.findMany.mock.calls) expect(q.where).toMatchObject(scope);
    for (const call of db.$queryRaw.mock.calls) expect(call.slice(1, 3)).toEqual(['hesap', 'şube']);
    expect(db.posTable.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining(scope) }));
    assertUnchanged(snapshot, (await get()).snapshot);
  });

  it.each(['ödeme', 'iade', 'hedef', 'kalem', 'masa'])('sürüm sabitken %s değişimini reddeder', async what => {
    const { get, rows, open } = setup();
    const before = await get();
    if (what === 'ödeme') rows[0].payments[0].status = 'VOIDED';
    if (what === 'iade') rows[0].refunds[0].amount++;
    if (what === 'hedef') rows[1].payments[0].amount++;
    if (what === 'kalem') rows[0].lines[0].quantity++;
    if (what === 'masa') open.pop();
    const after = await get();
    expect(() => assertUnchanged(before.snapshot, after.snapshot)).toThrow('Talebin hedefi değişti.');
    expect(() => assertUnchanged({}, after.snapshot)).toThrow();
  });

  it('şube dışı hedef ve birden çok açık adisyonda sessizce seçim yapmaz', async () => {
    const { get, rows, open } = setup();
    rows.pop();
    await expect(get()).rejects.toMatchObject({ status: 404 });
    open.push({ id: 'c', version: 2 });
    await expect(get()).rejects.toMatchObject({ status: 409 });
  });

  it.each(['REOPEN', 'UNDO_MERGE'] as const)('%s eski masanın yeni adisyonunu yakalar', async type => {
    const { rows, db, open } = setup();
    Object.assign(rows[type === 'REOPEN' ? 0 : 1], { tableId: 'masa' });
    open.length = 0;
    const read = () => approvalTargets(db as unknown as Tx, scope, source.id, { ...cmd, type, targetTicketId: 'b' });
    const before = await read();
    open.push({ id: 'c', version: 1 });
    const after = await read();
    expect(() => assertUnchanged(before.snapshot, after.snapshot)).toThrow();
  });

  it.each(['pos_payment_methods', 'pos_fiscal_tickets'])('%s sürüm değişmeden yenilenirse işlem durur', async table => {
    const { db } = setup();
    let version = 1;
    db.$queryRaw.mockImplementation((sql, ...args) => {
      if (!sql.join('').includes(table)) return [];
      expect(args[0]).toBe(scope.accountId);
      expect(args[1]).toBe(table === 'pos_payment_methods' ? 'işletme' : scope.branchId);
      return [{ version }];
    });
    const read = () => approvalTargets(db as unknown as Tx, scope, source.id, { ...cmd, type: 'PAYMENT_EDIT', paymentMethodId: 'yöntem' });
    const before = await read();
    version++;
    const after = await read();
    expect(() => assertUnchanged(before.snapshot, after.snapshot)).toThrow();
  });

  it.each(['PosPaymentMethod', 'PosTicketPayment', 'PosRefund', 'PosTicketLine', 'PosFiscalTicket', 'PosTicket', 'PosTable'])('%s hesap filtresini korur', model => {
    expect(applyTenantFilter(model, 'findMany', {}, scope)).toEqual({ where: { accountId: scope.accountId } });
    expect(() => applyTenantFilter(model, 'findMany', {}, {})).toThrow();
  });

  it.each(['TICKET_OVERPAID', 'LINE_PAID', 'POS_TICKET_PAID'])('%s ödeme sınırına çevrilir', code => {
    expect(failureCode(approvalError(409, code, 'Ödendi'), 'TREAT')).toBe('paid_amount_exceeded');
  });

  it('kişinin cihaz seçimi rol kanalından önce gelir, panel kararı korunur', () => {
    const policy = { ...defaults, roles: ['rol'], people: [{ membershipId: 'üye', terminalId: 'kasa' }] };
    expect(canDecideHere(policy, 'üye', 'kasa')).toBe(true);
    expect(canDecideHere(policy, 'üye', 'başka')).toBe(false);
    expect(canDecideHere(policy, 'diğer', 'kasa')).toBe(false);
    expect(canDecideHere(policy, 'üye')).toBe(true);
  });
});
