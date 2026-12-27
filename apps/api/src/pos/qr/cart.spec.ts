import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { Tx } from '../../db/prisma.service';
import { applyTenantFilter } from '../../db/tenant-filter';
import { FeedbackDto, RequestDto } from '../delivery/delivery.dto';
import { defaults } from '../delivery/settings';
import { boardColumns } from '../kitchen/board';
import { cartOf, checkMinimum, guestActor, quote, storedCart, validateCart } from './cart';
import { kitchenState } from './qr.service';

const term = {
  accountId: 'a', branchId: 'b', businessId: 'iş', businessName: 'Örnek', branchName: 'Örnek',
  timezone: 'Europe/Istanbul', currency: 'TRY', terminalId: 'terminal', terminalName: 'Kiosk',
};
const session = randomUUID();
const request = { requestId: randomUUID(), session, ticketToken: 'örnek' };
const line = { menuItemId: randomUUID(), quantity: 1 };

describe('Misafir sepeti ve hesap sınırı', () => {
  it('tek kalem ve sepet birlikte gönderilemez, eski kayıt korunur', () => {
    expect(cartOf({ ...request, line })).toEqual(storedCart(line));
    expect(cartOf({ ...request, lines: [line, line] })).toEqual(storedCart([line, line]));
    expect(() => cartOf({ ...request, line, lines: [line] })).toThrow();
    expect(() => cartOf(request)).toThrow();
  });
  it('fiyat, eksi adet, kırkı aşan kalem ve eksik ürün kabul edilmez', () => {
    const check = (lines: unknown[]) => validateSync(plainToInstance(RequestDto, { ...request, lines }), { whitelist: true, forbidNonWhitelisted: true });
    expect(check([line])).toHaveLength(0);
    for (const quantity of [0.001, 0.5, 1.125, 100]) expect(check([{ ...line, quantity }])).toHaveLength(0);
    for (const quantity of [0, 0.0001, 2.0001, 100.001]) expect(check([{ ...line, quantity }]).length).toBeGreaterThan(0);
    for (const bad of [[{ ...line, price: 0 }], [{ ...line, quantity: -1 }], Array(41).fill(line), [{}], []]) expect(check(bad).length).toBeGreaterThan(0);
  });
  it('sepetin bir ürünü bile hesaba ait değilse kalem eklemez', async () => {
    const findMany = jest.fn().mockResolvedValue([{ menuCategoryId: null }]);
    const tx = { posMenuItem: { findMany } } as unknown as Tx;
    await expect(validateCart(tx, term, defaults.qr, [line, { ...line, menuItemId: 'yabancı' }])).rejects.toThrow('Ürün');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ accountId: 'a', businessId: 'iş' }) }));
  });
  it('kiosk ve masa misafiri personele bağlanmaz, ödeme ve satış yetkisi kazanmaz', () => {
    for (const kiosk of [true, false]) {
      const ctx = guestActor(term, kiosk);
      expect(ctx.membershipId).toBeNull();
      expect(ctx.terminalId).toBe(kiosk ? term.terminalId : null);
      for (const key of ['POS_SELL', 'POS_TAKE_PAYMENT']) expect(ctx.access.coversBranch(key, { id: term.branchId, businessId: term.businessId })).toBe(false);
    }
  });
  it('E·P-10/18 sepet eşiği iki farklı ürünle aşılır ve kuruşlar korunur', async () => {
    const tx = {
      posPromotion: { findMany: async () => [{
        id: 'p', name: 'Sepet', active: true, priority: 0, stackable: false, itemIds: [], categoryIds: [],
        triggerItemIds: [], triggerCategoryIds: [], triggerQty: 1, minSubtotal: 1500, orderTypes: [], branchIds: [],
        requireCustomer: false, weekdays: [], effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET',
      }] },
      posOpsPolicy: { findUnique: async () => null },
    } as unknown as Tx;
    const cart = [1000, 501].map((gross, i) => ({ id: String(i), menuItemId: String(i), categoryId: null,
      quantity: 1, unitGross: gross, gross, excluded: false, at: new Date('2026-12-14T13:00:00Z') }));
    const price = await quote(tx, term, cart);
    expect(() => checkMinimum(price, 1500, true)).toThrow('alt sınır');
    expect(price).toMatchObject({ total: 1351, discount: 150, amounts: [900, 451] });
  });
  it('geri bildirim puan ve metin sınırını ve hesap süzgecini korur', () => {
    const errors = (body: object) => validateSync(plainToInstance(FeedbackDto, { session, ...body }));
    expect(errors({ recommend: false, stars: 5, mood: 'OK', comment: 'Örnek' })).toHaveLength(0);
    expect(errors({ stars: 6, mood: 'x', comment: 'a'.repeat(501) })).toHaveLength(3);
    expect(() => applyTenantFilter('PosQrFeedback', 'create', { data: { accountId: 'b' } }, term)).toThrow();
    expect(applyTenantFilter('PosQrFeedback', 'findMany', {}, term)).toEqual({ where: { accountId: 'a' } });
  });
  it('E·S-14/04 kiosk kanalında sırada, hazırlanıyor, hazır ve servis durumları örtüşür', () => {
    const now = new Date('2026-12-14T13:00:00Z');
    for (const [state, column] of [['SENT', 'queued'], ['PREPARING', 'preparing'], ['READY', 'ready']] as const) {
      const columns = boardColumns([{ ticketId: 'a', ticketNumber: 31, stationId: null, channel: 'KIOSK', callNumber: null, sentAt: now,
        items: [{ status: state, readyAt: now }] }], { channels: ['KIOSK'], stationIds: [], readyMinutes: 2, now });
      expect(columns[column][0].number).toBe('31');
      expect(kitchenState([state])).toBe(column.toUpperCase());
    }
    expect(kitchenState(['READY', 'SENT'])).toBe('PREPARING');
    expect(kitchenState(['VOIDED', 'SERVED'])).toBe('SERVED');
  });
});

it('X-08/15 · bir kuruş eksik sepet reddedilir, sınırdaki sepet ve sıfır eşik geçer', () => {
  expect(() => checkMinimum({ total: 9999 }, 10000, true)).toThrow('alt sınır');
  expect(() => checkMinimum({ total: 10000 }, 10000, true)).not.toThrow();
  expect(() => checkMinimum({ total: 0 }, 0, true)).not.toThrow();
});

it('gramlar birleşir, sınır bir gram aşılamaz, yarım kg yalnız kg biriminde kabul edilir', async () => {
  const row = { id: line.menuItemId, price: 10001, saleUnit: 'KG', active: true, kind: 'ITEM', taxRateBp: 1000 };
  const empty = { findMany: async () => [] };
  const tx = {
    posMenuItem: { count: async () => 1, findMany: async () => [row] },
    posMenuItemPrice: empty, posMenuItemOptionGroup: empty, posChannelPrice: empty, posPriceListLink: empty,
    posStockOut: { findMany: async () => [{ menuItemId: line.menuItemId, remaining: 1, remainingMilli: 0 }] },
  } as unknown as Tx;
  const half = { ...line, quantity: 0.5 };
  await expect(validateCart(tx, term, defaults.qr, [half])).resolves.toMatchObject([{ gross: 5001 }]);
  await expect(validateCart(tx, term, defaults.qr, [half, half])).resolves.toMatchObject([{ gross: 5001 }, { gross: 5001 }]);
  await expect(validateCart(tx, term, defaults.qr, [half, half, { ...line, quantity: 0.001 }])).rejects.toThrow('tükendi');
  row.saleUnit = 'PIECE';
  await expect(validateCart(tx, term, defaults.qr, [half])).rejects.toThrow('kilogram');
});
