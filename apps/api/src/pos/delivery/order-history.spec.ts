import { BadRequestException } from '@nestjs/common';
import { courierState, courierWhere, historyStats, parseHistoryQuery, paymentFixBlocker, statusesOf } from './order-history';

describe('geçmiş paket siparişleri · saf kurallar', () => {
  it('sorguyu ayrıştırır, varsayılanları uygular, bilinmeyen değeri reddeder', () => {
    expect(parseHistoryQuery({})).toEqual({ all: false, from: undefined, to: undefined, channels: [], groups: [], couriers: [], payments: [], q: '', page: 0, pageSize: 25 });
    const f = parseHistoryQuery({ all: '1', channel: 'GETIR,TRENDYOL,GETIR', status: 'DONE', courier: 'ROAD,UNASSIGNED', payment: 'CASH', q: '  1234 ', page: '2', pageSize: '500' });
    expect(f).toMatchObject({ all: true, channels: ['GETIR', 'TRENDYOL'], groups: ['DONE'], couriers: ['ROAD', 'UNASSIGNED'], payments: ['CASH'], q: '1234', page: 2, pageSize: 100 });
    expect(() => parseHistoryQuery({ status: 'NOPE' })).toThrow(BadRequestException);
    expect(() => parseHistoryQuery({ payment: 'BITCOIN' })).toThrow(BadRequestException);
    expect(() => parseHistoryQuery({ channel: "x'; drop" })).toThrow(BadRequestException);
    expect(parseHistoryQuery({ page: '-1' }).page).toBe(0);
  });

  it('durum grubunu ham durumlara çevirir', () => {
    expect(statusesOf(['ROAD']).sort()).toEqual(['ARRIVED', 'HANDOVER']);
    expect(statusesOf(['CANCELLED']).sort()).toEqual(['CANCELLED', 'FAILED', 'REJECTED']);
  });

  it('kurye durumunu mevcut alanlardan türetir; veritabanı koşulu aynı kuralı izler', () => {
    const o = (status: string, shiftId: string | null = null, courier = 'OWN') => ({ status, shiftId, courier });
    expect(courierState(o('READY'))).toBe('UNASSIGNED');
    expect(courierState(o('READY', 's1'))).toBe('ASSIGNED');
    expect(courierState(o('CALLED', null, 'MAXIJETT'))).toBe('ASSIGNED');
    expect(courierState(o('HANDOVER', 's1'))).toBe('ROAD');
    expect(courierState(o('DELIVERED', 's1'))).toBe('DELIVERED');
    expect(courierState(o('DELIVERED', null, 'PICKUP'))).toBe('NONE');
    expect(courierState(o('CANCELLED', 's1'))).toBe('NONE');
    expect(courierWhere([])).toBeUndefined();
    expect(courierWhere(['DELIVERED'])).toEqual({ status: 'DELIVERED', courier: { not: 'PICKUP' } });
    expect(courierWhere(['ROAD', 'UNASSIGNED'])).toEqual({ OR: [
      { status: { in: ['HANDOVER', 'ARRIVED'] }, courier: { not: 'PICKUP' } },
      { courier: { not: 'PICKUP' }, status: { in: ['PENDING', 'ACCEPTED', 'READY'] }, shiftId: null },
    ] });
  });

  it('istatistik: ciro ve ortalama yalnız teslim edilenden, iptal oranı tümünden', () => {
    const r = (channel: string, status: string, paymentChannel: string, total: number) => ({ channel, status, paymentChannel, ticket: { total } });
    const s = historyStats([r('GETIR', 'DELIVERED', 'ONLINE', 10000), r('GETIR', 'CANCELLED', 'ONLINE', 5000), r('DELIVERY', 'DELIVERED', 'CASH', 20000), r('DELIVERY', 'REJECTED', 'CASH', 3000)]);
    expect(s).toMatchObject({ count: 4, delivered: 2, cancelled: 2, revenue: 30000, averageBasket: 15000, cancelBp: 5000 });
    expect(s.byChannel).toEqual([{ key: 'DELIVERY', count: 2, revenue: 20000 }, { key: 'GETIR', count: 2, revenue: 10000 }]);
    expect(s.byStatus).toEqual([{ key: 'CANCELLED', count: 2, revenue: 0 }, { key: 'DONE', count: 2, revenue: 30000 }]);
    expect(historyStats([])).toMatchObject({ count: 0, averageBasket: null, cancelBp: 0 });
  });

  it('ödeme düzeltmesi: teslim edilmemiş, aynı yöntem, onaylı kapanış, iade, kapalı vardiyada nakit engellenir', () => {
    const ok = { status: 'DELIVERED', from: 'CASH', to: 'CARD', ticketStatus: 'PAID', refunded: 0, closingApproved: false, payments: 1, shiftClosed: false };
    expect(paymentFixBlocker(ok)).toBeNull();
    expect(paymentFixBlocker({ ...ok, status: 'HANDOVER' })).toMatch(/teslim edilmiş/);
    expect(paymentFixBlocker({ ...ok, to: 'CASH' })).toMatch(/zaten/);
    expect(paymentFixBlocker({ ...ok, closingApproved: true })).toMatch(/kasa kapanışı/);
    expect(paymentFixBlocker({ ...ok, refunded: 100 })).toMatch(/İadesi/);
    expect(paymentFixBlocker({ ...ok, payments: 2 })).toMatch(/tek bir/);
    expect(paymentFixBlocker({ ...ok, shiftClosed: true })).toMatch(/vardiyası/);
    expect(paymentFixBlocker({ ...ok, from: 'ONLINE', to: 'CARD', shiftClosed: true })).toBeNull();
  });
});
