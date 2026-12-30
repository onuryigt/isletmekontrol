import { Prisma } from '@prisma/client';
import { activePaymentMethods } from './payment-methods.service';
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
  paidAmount: 0, paidQuantity: 0, refundedQuantity: 0, promoDiscount: 0, sentAt: now, removedAt: null, parentLineId: null,
};
const payment = (status: string, amount: number) => ({
  id: 'kart ödemesi', ticketId: 'adisyon', name: 'Kart', source: 'TERMINAL', createdAt: now,
  status, amount, kind: 'CARD', tip: 0, change: 0, refundedAmount: 0,
});

/** Komutun gördüğü eski adisyonla işlem içinde yazılan ödeme satırlarını ayrı tut. */
function setup(rows: ReturnType<typeof payment>[] = []) {
  const ticket = {
    id: 'adisyon', branchId: ctx.branchId, status: 'OPEN', version: 1, lines: [{ ...line }], events: [], refunds: [] as Prisma.PosRefundGetPayload<object>[], refundedTotal: 0,
    selectedPromoIds: ['kupon'], promoDiscount: 100, discountType: 'PERCENT', discountValue: 5000, discountMaxAmount: 101,
  };
  const trace: string[] = [];
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    posTerminal: { findUniqueOrThrow: async () => ({ branch: { businessId: ctx.businessId } }), findUnique: async () => ({ name: 'Kasa' }) },
    posSettings: { findUnique: async () => null },
    posPaymentMethod: { findUnique: async () => ({ id: 'kart', businessId: ctx.businessId, kind: 'CARD', terminalType: 'CARD', loyaltyAllowed: true, roleIds: [], tipMaxPercent: null }) },
    posTicket: {
      findUnique: async () => ({ ...ticket, payments: rows.slice() }),
      update: jest.fn(({ data }) => Object.assign(ticket, data)),
    },
    posTicketPayment: {
      findMany: async () => rows,
      findUnique: async ({ where }: { where: { id: string } }) =>
        rows.find((row) => (row as { id?: string }).id === where.id),
      create: jest.fn(({ data }) => {
        rows.push({ ...data, lineShares: data.lineShares === Prisma.DbNull ? null : data.lineShares });
        trace.push(data.status);
      }),
      update: jest.fn(({ where, data }) => {
        const row = rows.find(p => p.id === where.id)!;
        if (data.refundedAmount) row.refundedAmount += data.refundedAmount.increment;
        else Object.assign(row, data);
        trace.push(data.status);
      }),
    },
    posTicketLine: {
      findMany: async () => ticket.lines,
      update: jest.fn(({ data }) => { ticket.lines[0].refundedQuantity += Number(data.refundedQuantity.increment); }),
    },
    posRefund: {
      findMany: async () => ticket.refunds.slice(),
      create: jest.fn(({ data }) => {
        const row = { ...data, saleId: null, createdAt: now };
        ticket.refunds.push(row);
        return row;
      }),
      update: jest.fn(({ where, data }) => {
        Object.assign(ticket.refunds.find(r => r.id === where.id)!, JSON.parse(JSON.stringify(data)));
      }),
    },
    posReason: { findMany: async () => [] },
    posItemPackage: { findMany: async () => [] },
    posPackageGrant: { findMany: async () => [] },
    posOpsPolicy: { findUnique: async () => null },
    posRemotePolicy: { findUnique: async () => null },
    // İade kuralı artık onay yetkisi olan kişi için de okunur.
    posApprovalRule: { findMany: async () => [] },
    posTicketEvent: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn((_event: { data: { type: string; payload: unknown } }) => ({ id: 'olay' })) },
    posCashDiff: { findUnique: jest.fn().mockResolvedValue(null) },
    posClosedOperation: { findUnique: jest.fn().mockResolvedValue(null) },
    // Kimlik kilidi; yarışı fişsiz kayıt testinde gerçek veritabanıyla denenir.
    $executeRaw: jest.fn().mockResolvedValue(1),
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
  // Satış kaydı gibi kilidi de veritabanı ister; sırası rezervasyon-numara-devri testinde gerçek veritabanıyla denenir.
  jest.spyOn(bridge, 'lockSales').mockResolvedValue(undefined);
  const send = (dto: Pick<TicketCommandDto, 'type'> & Partial<TicketCommandDto>) =>
    service.command(ctx, ticket.id, { ...command, ...dto });
  return { service, send, ticket, tx, trace, terminal, evaluate };
}

afterEach(() => jest.restoreAllMocks());

describe('ödeme ile adisyon komutlarının birleşimi', () => {
  it('üretimde deneme yöntemini listeden çıkarır ve eski kasanın gönderdiği yöntemi de reddeder', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
    const { send, tx } = setup();
    const demo = { id: 'demo', businessId: ctx.businessId, kind: 'MOBILE', provider: 'UYGULAMA', terminalType: 'NONE', loyaltyAllowed: true, roleIds: [], tipMaxPercent: null, allowCloseWithoutIntegration: true };
    const terminal = { ...demo, id: 'terminal', terminalType: 'MOBILE' };
    const other = { ...demo, id: 'other', provider: 'KASA' };
    const methods = { findFirst: async () => demo, findMany: async () => [demo, terminal, other] };
    await expect(activePaymentMethods({ posPaymentMethod: methods } as never, ctx.accountId, ctx.businessId)).resolves.toEqual([terminal, other]);
    tx.posPaymentMethod.findUnique = async () => demo;
    await expect(send({ type: 'PAY', paymentMethodId: 'demo', mode: 'FULL', amount: 799 }))
      .rejects.toMatchObject({ response: { code: 'POS_PAYMENT_METHOD_INVALID' } });
    expect(tx.posTicketPayment.create).not.toHaveBeenCalled();
  });

  it.each(['PAY', 'CLOSE', 'PAYMENT_EDIT'] as const)('önceki sürümden kalan deneme tahsilatı ile %s yapılamaz', async type => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
    const old = { ...payment('SUCCESS', 799), source: 'PANEL', kind: 'MOBILE', provider: 'UYGULAMA', takenByMembershipId: null };
    const { send, tx } = setup([old]);
    await expect(send({ type, paymentId: old.id, paymentMethodId: 'kart' }))
      .rejects.toMatchObject({ response: { code: 'MOBILE_PAYMENT_DISABLED' } });
    expect(tx.posTicketPayment.create).not.toHaveBeenCalled();
    expect(tx.posTicketPayment.update).not.toHaveBeenCalled();
  });

  it('bekleyen yalnız bahşiş tutarı dahi adisyonu açık tutar', async () => {
    const { send } = setup([payment('SUCCESS', 799), { ...payment('PENDING', 0), tip: 100, id: 'tip' }]);
    await expect(send({ type: 'CLOSE' })).rejects.toMatchObject({ response: { code: 'PAYMENT_PENDING' } });
  });

  it.each(['NONE', 'CASH'])('zorunlu cihaz onayı %s kanalıyla atlanamaz', async terminalType => {
    const { send, terminal, tx } = setup();
    tx.posPaymentMethod.findUnique = async () => ({ id: 'kart', businessId: ctx.businessId, kind: 'CARD', terminalType, loyaltyAllowed: true, roleIds: [], tipMaxPercent: null, allowCloseWithoutIntegration: false });
    await expect(send({ type: 'PAY', paymentMethodId: 'kart', mode: 'FULL', amount: 799, externalCardConfirmed: true }))
      .rejects.toMatchObject({ response: { code: 'TERMINAL_UNAVAILABLE' } });
    expect(tx.posTicketPayment.create).not.toHaveBeenCalled();
    expect(terminal.calls).toEqual([]);
  });

  it.each(['CARD', 'NONE', 'CASH'])('bağlı cihaz yoksa kasiyer ayrı cihazdaki tahsilatı açıkça doğrular (%s)', async terminalType => {
    const { send, terminal, tx } = setup();
    Object.defineProperty(terminal, 'available', { value: terminalType !== 'CARD' });
    tx.posPaymentMethod.findUnique = async () => ({ id: 'kart', businessId: ctx.businessId, kind: 'CARD', terminalType, loyaltyAllowed: true, roleIds: [], tipMaxPercent: null, allowCloseWithoutIntegration: true });
    const pay = { type: 'PAY' as const, paymentMethodId: 'kart', mode: 'AMOUNT' as const, amount: 500 };
    await expect(send(pay)).rejects.toMatchObject({ response: { code: 'EXTERNAL_CARD_CONFIRM_REQUIRED' } });
    await expect(send({ ...pay, externalCardConfirmed: true, mode: 'FULL' })).rejects.toMatchObject({ response: { code: 'POS_CARD_AMOUNT_CHANGED' } });
    expect(tx.posTicketPayment.create).not.toHaveBeenCalled();
    const result = await send({ ...pay, externalCardConfirmed: true });
    expect(result.ticket).toMatchObject({ remaining: 299, paidTotal: 500, payments: [{ status: 'SUCCESS', source: 'MANUAL' }] });
    expect(terminal.calls).toEqual([]);
  });

  it('cihaz bağlanınca elle alınmış işlem tekrar çekilmez, farklı bakiye sessizce kabul edilmez', async () => {
    const { send, terminal, tx } = setup();
    const pay = { type: 'PAY' as const, paymentMethodId: 'kart', mode: 'FULL' as const, amount: 500 };
    await expect(send({ ...pay, externalCardConfirmed: true })).rejects.toMatchObject({ response: { code: 'POS_CARD_ROUTE_CHANGED' } });
    await expect(send(pay)).rejects.toMatchObject({ response: { code: 'POS_CARD_AMOUNT_CHANGED' } });
    expect(terminal.calls).toEqual([]);
    expect(tx.posTicketPayment.create).not.toHaveBeenCalled();
  });

  it.each(['CARD', 'MOBILE', 'BANK_QR', 'MEAL_CARD_APP'])('cihaz yokken onay gerektiren %s yöntemine düzeltme yapılamaz', async terminalType => {
    const cash = { ...payment('SUCCESS', 500), id: 'nakit', name: 'Nakit', kind: 'CASH', source: 'MANUAL' };
    const { send, terminal, tx } = setup([cash]);
    Object.defineProperty(terminal, 'available', { value: false });
    tx.posPaymentMethod.findUnique = async () => ({ id: 'kart', businessId: ctx.businessId, kind: 'CARD', terminalType, loyaltyAllowed: true, roleIds: [], tipMaxPercent: null, allowCloseWithoutIntegration: false });
    await expect(send({ type: 'PAYMENT_EDIT', paymentId: cash.id, paymentMethodId: 'kart' }))
      .rejects.toMatchObject({ status: 409, response: { code: 'PAYMENT_EDIT_TERMINAL' } });
    expect(tx.posTicketPayment.update).not.toHaveBeenCalled();
    expect(terminal.calls).toEqual([]);
  });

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
    expect(evaluate).toHaveBeenCalledWith(expect.anything(), ctx, expect.objectContaining({ id: 'adisyon' }), null, expect.anything(), expect.objectContaining({ selectedPromoIds: ['kupon'] }));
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
    const event = tx.posTicketEvent.create.mock.calls.find(([e]) => e.data.type === 'PAY')?.[0];
    expect(event).toBeDefined();
    tx.posTicketEvent.findUnique.mockResolvedValue({ ...event?.data, ticketId: 'adisyon' });
    await expect(send(dto)).resolves.toMatchObject({ duplicate: true, ticket: { paidTotal: 500 } });
    expect(tx.posTicketEvent.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { accountId_clientOpId: { accountId: ctx.accountId, clientOpId: command.clientOpId } },
    }));
    expect(terminal.calls).toHaveLength(1);
    expect(tx.posTicketPayment.create).toHaveBeenCalledTimes(1);
  });

  it.each(['TIMEOUT', 'PENDING', 'exception'] as const)('iptal sonucu %s ise kart tutarı ayrılmış kalır', async outcome => {
    const { service, send, terminal, tx } = setup();
    terminal.queue('TIMEOUT');
    const { ticket } = await send({ type: 'PAY', mode: 'FULL', paymentMethodId: 'kart' });
    const paymentId = ticket.payments[0].id;
    if (outcome === 'exception') jest.spyOn(terminal, 'cancel').mockRejectedValueOnce(new Error('Cihaz bağlantısı koptu.'));
    else terminal.queue(outcome);

    await expect(service.cancelPayment(ctx, ticket.id, paymentId)).rejects.toMatchObject({
      status: 409, response: { code: 'PAYMENT_PENDING', ticket: { paidTotal: 0, pendingTotal: 799, remaining: 0 } },
    });
    expect(tx.posTicketPayment.update).not.toHaveBeenCalled();
    await expect(send({ type: 'PAY', mode: 'AMOUNT', amount: 799, paymentMethodId: 'kart', clientOpId: 'ikinci işlem', version: ticket.version }))
      .rejects.toMatchObject({ status: 409, response: { code: 'PAYMENT_PENDING' } });
    expect(terminal.calls.filter(({ op }) => op === 'charge')).toHaveLength(1);

    await expect(service.cancelPayment(ctx, ticket.id, paymentId)).resolves.toMatchObject({
      payment: { id: paymentId, status: 'FAILED', failureCode: 'CANCELLED' },
      ticket: { pendingTotal: 0, remaining: 799 },
    });
  });

  it('QR süresi dolduktan sonra belirsiz sonucu bekletir ve geç cihaz onayını işler', async () => {
    const qr = { ...payment('PENDING', 500), source: 'QR', requestedAt: new Date(Date.now() - 61_000) };
    const { service, ticket, terminal, tx } = setup([qr]);
    terminal.queue('TIMEOUT', 'APPROVED');
    await expect(service.checkPayment(ctx, ticket.id, qr.id)).resolves.toMatchObject({
      payment: { status: 'PENDING' }, ticket: { paidTotal: 0, pendingTotal: 500, remaining: 299 },
    });
    expect(tx.posTicketPayment.update).not.toHaveBeenCalled();
    await expect(service.checkPayment(ctx, ticket.id, qr.id)).resolves.toMatchObject({
      payment: { status: 'SUCCESS' }, ticket: { paidTotal: 500, pendingTotal: 0, remaining: 299 },
    });
  });

  it('belirsiz cihaz iptali tahsilatı korur ve ödeme ile kapama komutlarını durdurur', async () => {
    const card = payment('SUCCESS', 500);
    const { send, ticket, terminal, tx } = setup([card]);
    terminal.queue('TIMEOUT');
    await expect(send({ type: 'PAYMENT_VOID', paymentId: card.id, reason: 'Yanlış tutar' })).rejects.toMatchObject({
      status: 409,
      response: { code: 'PAYMENT_VOID_PENDING', ticket: { paidTotal: 500, remaining: 299, canClose: false } },
    });
    expect(card.status).toBe('PENDING_DEVICE_VOID');
    for (const type of ['PAY', 'CLOSE', 'PAYMENT_VOID'] as const) {
      await expect(send({ type, version: ticket.version, clientOpId: type })).rejects.toMatchObject({
        status: 409, response: { code: 'PAYMENT_VOID_PENDING' },
      });
    }
    tx.posTicketEvent.findUnique.mockResolvedValueOnce({
      type: 'PAYMENT_VOID', ticketId: ticket.id, payload: { device: true, paymentId: card.id },
    });
    await expect(send({ type: 'PAYMENT_VOID', paymentId: card.id, reason: 'Yanlış tutar' })).rejects.toMatchObject({
      status: 409, response: { code: 'PAYMENT_VOID_PENDING' },
    });
    expect(terminal.calls).toEqual([expect.objectContaining({ op: 'void', outcome: 'TIMEOUT' })]);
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

describe('cihaz iadesi', () => {
  const refund = { type: 'REFUND', reason: 'Müşteri iade etti' } as const;

  it.each(['APPROVED', 'DECLINED', 'TIMEOUT'] as const)('terminal %s sonucu defter ve stok etkisini belirler', async outcome => {
    const card = payment('SUCCESS', 500);
    const cash = { ...payment('SUCCESS', 299), id: 'nakit ödemesi', kind: 'CASH', name: 'Nakit', source: 'LOCAL' };
    const { service, send, ticket, tx, terminal } = setup([card, cash]);
    ticket.status = 'PAID';
    terminal.queue(outcome);
    const writeReturn = jest.mocked(bridge.writeMirror);
    writeReturn.mockImplementation(async (_tx, _notifications, _target, sale) =>
      ({ saleId: sale.type === 'RETURN' ? 'iade fişi' : null, businessDate: null }));
    const deviceRefund = terminal.refund.bind(terminal);
    jest.spyOn(terminal, 'refund').mockImplementation(async (...args) => {
      expect(ticket.refundedTotal).toBe(0);
      expect(tx.posTicketPayment.update).not.toHaveBeenCalled();
      expect(tx.posTicketLine.update).not.toHaveBeenCalled();
      expect(ticket.refunds[0].saleId).toBeNull();
      await expect(service['claimRefundPart'](ctx, ticket.id, {
        refundId: ticket.refunds[0].id, paymentId: card.id, txId: null, amount: 500,
      })).resolves.toBe(false);
      const event = tx.posTicketEvent.create.mock.calls.find(([e]) => e.data.type === 'REFUND')?.[0];
      tx.posTicketEvent.findUnique.mockResolvedValueOnce({ ticketId: ticket.id, type: 'REFUND', payload: event?.data.payload });
      await expect(send(refund)).rejects.toMatchObject({ status: 409, response: { code: 'POS_REFUND_PENDING' } });
      await expect(send({ ...refund, version: ticket.version, clientOpId: 'paralel iade' })).rejects.toMatchObject({
        status: 409, response: { code: 'POS_REFUND_PENDING' },
      });
      return deviceRefund(...args);
    });

    const attempt = send(refund);
    if (outcome === 'APPROVED') {
      await expect(attempt).resolves.toMatchObject({ ticket: { refundedTotal: 799, refundAttempts: [] } });
      expect([card.refundedAmount, cash.refundedAmount]).toEqual([500, 299]);
      expect(ticket.lines[0].refundedQuantity).toBe(1);
      expect(ticket.refunds[0].saleId).toBe('iade fişi');
      expect(writeReturn.mock.calls.filter(([, , , sale]) => sale.type === 'RETURN')).toHaveLength(1);
    } else {
      await expect(attempt).rejects.toMatchObject({
        status: 409,
        response: { code: outcome === 'DECLINED' ? 'POS_REFUND_FAILED' : 'POS_REFUND_PENDING', ticket: { refundedTotal: 0, refunds: [] } },
      });
      expect([card.refundedAmount, cash.refundedAmount]).toEqual([0, 0]);
      expect(tx.posTicketLine.update).not.toHaveBeenCalled();
      expect(writeReturn.mock.calls.filter(([, , , sale]) => sale.type === 'RETURN')).toHaveLength(0);
      if (outcome === 'TIMEOUT') {
        await expect(send({ ...refund, version: ticket.version, clientOpId: 'yeni iade' })).rejects.toMatchObject({
          status: 409, response: { code: 'POS_REFUND_PENDING' },
        });
      }
    }
    expect(terminal.calls.filter(c => c.op === 'refund')).toHaveLength(1);
  });

  it('bir kart iade edilip ikinci kart reddedilirse yeni cihaz iadesine izin vermez', async () => {
    const first = payment('SUCCESS', 500);
    const second = { ...payment('SUCCESS', 299), id: 'ikinci kart', createdAt: new Date(now.getTime() + 1) };
    const { send, ticket, tx, terminal } = setup([first, second]);
    ticket.status = 'PAID';
    terminal.queue('APPROVED', 'DECLINED');

    await expect(send(refund)).rejects.toMatchObject({
      status: 409,
      response: { code: 'POS_REFUND_PENDING', ticket: { refundedTotal: 0, refunds: [], refundAttempts: [
        { status: 'PENDING', payments: [
          { paymentId: second.id, deviceState: 'APPROVED' },
          { paymentId: first.id, failureCode: 'DECLINED' },
        ] },
      ] } },
    });
    await expect(send({ ...refund, version: ticket.version, clientOpId: 'yeni iade' })).rejects.toMatchObject({
      status: 409, response: { code: 'POS_REFUND_PENDING' },
    });
    expect(tx.posTicketPayment.update).not.toHaveBeenCalled();
    expect(terminal.calls.map(c => c.paymentId)).toEqual([second.id, first.id]);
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
