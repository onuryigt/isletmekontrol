import { FakeCardTerminal } from './card-terminal-drivers';
import * as kitchen from './kitchen/kitchen-hook';
import type { AfterOps } from './payments';
import type { StaffCtx } from './pos-auth.service';
import type { TicketCommandDto } from './pos.dto';
import * as bridge from './sales-bridge';
import { runOp, takeReason, type OpsEnv } from './ticket-ops';
import { PosTicketsService, type TicketView } from './tickets.service';

const ctx = {
  accountId: 'hesap', businessId: 'işletme', branchId: 'şube', terminalId: 'kasa',
  membershipId: 'üye', access: { coversBranch: () => true },
} as unknown as StaffCtx;
const now = new Date('2026-01-01T12:00:00Z');
const command = { clientOpId: 'işlem', version: 1 };
const line = {
  id: 'ürün', name: 'Ürün', kind: 'ITEM', unitPrice: 1000, quantity: 1, total: 1000, taxRateBp: 1000,
  paidAmount: 0, paidQuantity: 0, promoDiscount: 0, sentAt: now, removedAt: null, parentLineId: null,
};
const payment = (status: string, amount: number) => ({ status, amount, kind: 'CARD', tip: 0, change: 0, refundedAmount: 0 });

/** Komutun gördüğü eski adisyonla işlem içinde yazılan ödeme satırlarını ayrı tut. */
function setup(rows: ReturnType<typeof payment>[] = []) {
  const ticket = {
    id: 'adisyon', branchId: ctx.branchId, status: 'OPEN', version: 1, lines: [line], refunds: [],
    selectedPromoIds: ['kupon'], promoDiscount: 100, discountType: 'PERCENT', discountValue: 5000, discountMaxAmount: 101,
  };
  const trace: string[] = [];
  const tx = {
    $queryRaw: jest.fn(),
    posTerminal: { findUniqueOrThrow: async () => ({ branch: { businessId: ctx.businessId } }) },
    posSettings: { findUnique: async () => null },
    posPaymentMethod: { findUnique: async () => ({ id: 'kart', businessId: ctx.businessId, kind: 'CARD', terminalType: 'CARD', loyaltyAllowed: true }) },
    posTicket: {
      findUnique: async () => ({ ...ticket, payments: rows.slice() }),
      update: jest.fn(({ data }) => Object.assign(ticket, data)),
    },
    posTicketPayment: {
      findMany: async () => rows,
      create: jest.fn(({ data }) => { rows.push(data); trace.push(data.status); }),
      update: jest.fn(({ data }) => { Object.assign(rows[0], data); trace.push(data.status); }),
    },
    posTicketLine: { findMany: async () => ticket.lines },
    posTicketEvent: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn(() => ({ id: 'olay' })) },
  };
  const db = {
    run: jest.fn(async (scope, fn) => {
      expect(scope).toEqual({ accountId: ctx.accountId });
      trace.push('başla');
      const result = await fn(tx);
      trace.push('bitir');
      return result;
    }),
  };
  const terminal = new FakeCardTerminal();
  const service = new PosTicketsService(db as never, null as never, { publish: jest.fn() } as never, terminal);
  const evaluate = jest.fn().mockResolvedValue(undefined);
  service['evaluatePromotions'] = evaluate;
  jest.spyOn(bridge, 'writeMirror').mockResolvedValue({ saleId: null, businessDate: null });
  const send = (dto: Pick<TicketCommandDto, 'type'> & Partial<TicketCommandDto>) =>
    service.command(ctx, ticket.id, { ...command, ...dto });
  return { service, send, ticket, tx, trace, terminal, evaluate };
}

afterEach(() => jest.restoreAllMocks());

describe('ödeme ile adisyon komutlarının birleşimi', () => {
  it('ilk kart çekimi iki işlem arasında yapılır, beklerken ve onaylanınca kampanya ve indirim tavanı korunur', async () => {
    const { send, terminal, trace, evaluate } = setup();
    const charge = terminal.charge.bind(terminal);
    jest.spyOn(terminal, 'charge').mockImplementation(req => {
      trace.push('çekim');
      return charge(req);
    });
    const result = await send({ type: 'PAY', paymentMethodId: 'kart', mode: 'AMOUNT', amount: 500 });
    expect(trace).toEqual(['başla', 'PENDING', 'bitir', 'çekim', 'başla', 'SUCCESS', 'bitir']);
    expect(evaluate).not.toHaveBeenCalled();
    expect(result.ticket).toMatchObject({ total: 799, discountTotal: 101, promoTotal: 100, paidTotal: 500, remaining: 299 });
  });

  it('geçmeyen ve silinen ödemeler mutfak komutunda seçili kampanyanın değerlendirilmesini engellemez', async () => {
    const { send, evaluate } = setup([payment('VOIDED', 900), payment('FAILED', 900)]);
    const run = jest.spyOn(kitchen, 'runKitchenCommand').mockResolvedValue({ sent: 1 });
    await send({ type: 'SEND' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(evaluate).toHaveBeenCalledWith(expect.anything(), ctx, 'adisyon', expect.anything(), expect.objectContaining({ selectedPromoIds: ['kupon'] }));
  });

  it.each([0, 1])('ödenen ve bekleyen toplamında %i kuruş fark varsa yalnız aşım reddedilir', async extra => {
    const { send, evaluate, tx } = setup([payment('SUCCESS', 500), payment('PENDING', 299 + extra)]);
    const result = send({ type: 'SET_TICKET_NOTE', ticketNote: 'Deneme' });
    if (extra) {
      await expect(result).rejects.toMatchObject({ status: 409, response: { code: 'TICKET_OVERPAID', total: 799, paidTotal: 500, pendingTotal: 300 } });
      expect(tx.posTicket.update).not.toHaveBeenCalled();
    } else {
      await expect(result).resolves.toMatchObject({ ticket: { total: 799, remaining: 0 } });
    }
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('başka şubenin adisyonunda ödeme oluşturulmaz ve terminal çağrılmaz', async () => {
    const { send, ticket, tx, terminal } = setup();
    ticket.branchId = 'başka şube';
    await expect(send({ type: 'PAY', mode: 'FULL', paymentMethodId: 'kart' })).rejects.toMatchObject({ status: 404 });
    expect(tx.posTicketPayment.create).not.toHaveBeenCalled();
    expect(terminal.calls).toEqual([]);
  });

  it('aynı ödeme komutu yeniden geldiğinde terminale ikinci çekim gitmez', async () => {
    const { send, tx, terminal } = setup();
    const dto = { type: 'PAY', paymentMethodId: 'kart', mode: 'AMOUNT', amount: 500 } as const;
    await send(dto);
    tx.posTicketEvent.findUnique.mockResolvedValue({ ticketId: 'adisyon' });
    await expect(send(dto)).resolves.toMatchObject({ duplicate: true, ticket: { paidTotal: 500 } });
    expect(tx.posTicketEvent.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: command.clientOpId } },
    }));
    expect(terminal.calls).toHaveLength(1);
    expect(tx.posTicketPayment.create).toHaveBeenCalledTimes(1);
  });

  it('kısmi ödeme sonrası eklenen ürüne yeni kampanya önerilmez', async () => {
    const { service, send } = setup([payment('SUCCESS', 200)]);
    service['addItem'] = async () => ({ lineId: line.id });
    const choices = jest.fn().mockResolvedValue([]);
    service['campaignChoices'] = choices;
    expect(await send({ type: 'ADD_ITEM' })).not.toHaveProperty('campaignChoices');
    expect(choices).not.toHaveBeenCalled();
  });

  // Bugün ADD_ITEM terminal işi üretmiyor. Birleşimde iki sonuç birlikte gelirse öncelik terminalde.
  it.each(['charges', 'voids', 'refunds', 'yok'] as const)('terminal işi %s iken kampanya yanıtı doğru yoldan döner', async kind => {
    const { service, send } = setup();
    const base = { ticket: { id: 'adisyon', payments: [] } as unknown as TicketView, duplicate: false };
    const jobs: AfterOps = {
      charges: [{ paymentId: 'ödeme', amount: 100, tip: 0, channel: 'CARD', provider: null }],
      voids: [{ paymentId: 'ödeme', txId: null }],
      refunds: [{ paymentId: 'ödeme', txId: null, refundId: 'iade', amount: 100 }],
    };
    service['apply'] = async (_tx, _ctx, _id, _dto, _approver, after) => {
      if (kind !== 'yok') Object.assign(after!, { [kind]: jobs[kind] });
      return base;
    };
    const finish = jest.fn().mockResolvedValue(base);
    service['afterCommand'] = finish;
    const choices = jest.fn().mockResolvedValue([]);
    service['campaignChoices'] = choices;
    const result = await send({ type: 'ADD_ITEM' });
    expect(finish).toHaveBeenCalledTimes(kind === 'yok' ? 0 : 1);
    expect(choices).toHaveBeenCalledTimes(kind === 'yok' ? 1 : 0);
    expect('campaignChoices' in result).toBe(kind === 'yok');
  });
});

describe('ödeme sonrası kalem ve adisyon koruması', () => {
  function env(type: TicketCommandDto['type'], status: string, targetStatus = 'FAILED') {
    const t = { id: 'kaynak', lines: [], payments: [{ status, kind: 'LOYALTY' }] };
    const target = { id: 'hedef', status: 'OPEN', lines: [], payments: [payment(targetStatus, 100)] };
    return {
      ctx, t, now, dto: { ...command, type, targetTicketId: target.id }, live: [], top: [], settings: { noteOnVoid: false },
      tx: { posOpsPolicy: { findUnique: async () => null }, posRemotePolicy: { findUnique: async () => null }, posReason: { findMany: async () => [] } },
      host: { load: async () => target, commitOther: async () => target },
      ticketData: {}, event: {}, effects: { others: [] },
    } as unknown as OpsEnv;
  }

  it.each([
    ['REFUND', 'Müşteri iade etti', 'Ödül iadesi'],
    ['PAYMENT_VOID', 'Diğer', 'Deneme iptali'],
  ] as const)('%s için sebep listeden seçilir, serbest metin açıklamaya yazılır', async (kind, reason, note) => {
    const op = env(kind, 'SUCCESS');
    op.dto.reason = note;
    await expect(takeReason(op, kind)).rejects.toMatchObject({ status: 400, response: { code: 'POS_REASON_INVALID', kind } });
    op.dto.reason = reason;
    op.dto.reasonNote = note;
    await expect(takeReason(op, kind)).resolves.toMatchObject({ reason, note });
  });

  it.each([1000, 900])('toplu fiyat %i kuruş olsa da ikinci sıradaki kısmen ödenmiş kalem tüm işlemi durdurur', async unitPrice => {
    const op = env('PRICE_OVERRIDE', 'SUCCESS');
    Object.assign(op.dto, { lineIds: ['ilk', 'ikinci'], unitPrice });
    Object.assign(op, { top: [{ ...line, id: 'ilk', unitPrice: 1500 }, { ...line, id: 'ikinci', quantity: 2, paidQuantity: 1 }] });
    await expect(runOp(op)).rejects.toMatchObject({ status: 409, response: { code: 'LINE_PAID', lineId: 'ikinci' } });
  });

  it('sadakat ödemesi varken elle indirim yapılamaz', async () => {
    const op = env('DISCOUNT', 'SUCCESS');
    Object.assign(op.dto, { discountType: 'AMOUNT', discountValue: 1 });
    await expect(runOp(op)).rejects.toMatchObject({ status: 422, response: { code: 'LOYALTY_WITH_DISCOUNT' } });
  });

  it.each(['SUCCESS', 'PENDING', 'PENDING_DEVICE_VOID'])('%s iptali ve iki yönde birleşimi engeller', async status => {
    const error = { status: 409, response: { code: 'POS_TICKET_PAID' } };
    await expect(runOp(env('CANCEL_TICKET', status))).rejects.toMatchObject(error);
    await expect(runOp(env('MERGE', status))).rejects.toMatchObject(error);
    await expect(runOp(env('MERGE', 'VOIDED', status))).rejects.toMatchObject(error);
  });

  it.each(['FAILED', 'VOIDED'])('%s iptali ve birleşimi engellemez', async status => {
    const cancel = env('CANCEL_TICKET', status);
    await runOp(cancel);
    expect(cancel.ticketData.status).toBe('CANCELLED');
    const merge = env('MERGE', status, status);
    await runOp(merge);
    expect(merge.ticketData.status).toBe('MERGED');
  });
});
