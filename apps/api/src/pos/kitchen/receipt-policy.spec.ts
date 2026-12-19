import { PosKitchenService } from './kitchen.service';

describe('adisyon kapanışında ödeme yönteminin fiş seçimi', () => {
  it.each([
    { global: true, methods: ['devral'], printed: 1 },
    { global: false, methods: ['açık'], printed: 0 },
    { global: true, methods: ['kapalı'], printed: 0 },
    { global: true, methods: ['kapalı', 'kapalı'], printed: 0 },
    { global: true, methods: ['açık', 'kapalı'], printed: 1 },
    { global: true, methods: ['devral', 'kapalı'], printed: 1 },
    { global: true, methods: [], printed: 1 },
    { global: true, methods: [null], printed: 1 },
  ])('genel ayar $global, yöntemler $methods: $printed iş', async ({ global, methods, printed }) => {
    const enqueue = jest.fn();
    const document = { columns: 42, lines: [{ text: 'Adisyon' }] };
    const receipts = { billData: async () => ({}), document: async () => ({ document }) };
    const kitchen = new PosKitchenService(receipts as never, { enqueue } as never, null as never);
    const tx = {
      posTicketPayment: { findMany: jest.fn(async () => methods.map(paymentMethodId => ({ paymentMethodId }))) },
      posPaymentMethod: { count: jest.fn(async ({ where }) => {
        expect(where).toMatchObject({ accountId: 'a', businessId: 'b', receiptConfigured: true, printReceipt: false });
        return where.id.in.includes('kapalı') ? 1 : 0;
      }) },
      posPrinter: { findFirst: async () => ({ id: 'p', columns: 42, copies: 1 }) },
    };
    await kitchen['closeSlip']({
      tx, ctx: { accountId: 'a', businessId: 'b', branchId: 'şube' }, ticket: { id: 't', orderType: 'QUICK' },
      opKey: 'k', values: { printOnCloseQuick: global }, local: new Set<string>(),
      rules: [{ event: 'CLOSE_QUICK', channels: ['QUICK'], enabled: true, target: 'PRINTER', printerId: 'p' }],
    } as never);
    if (global) expect(tx.posTicketPayment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { accountId: 'a', ticketId: 't', status: 'SUCCESS', amount: { gt: 0 } },
    }));
    expect(enqueue).toHaveBeenCalledTimes(printed);
    if (printed) expect(enqueue).toHaveBeenCalledWith(tx, expect.objectContaining({
      kind: 'RECEIPT', printerId: 'p', ticketId: 't', document, dedupeKey: 'k:p:RECEIPT',
    }));
  });
});
