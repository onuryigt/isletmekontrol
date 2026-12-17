import { BadRequestException } from '@nestjs/common';
import { planTgoAction } from './tgo-actions';

const id = 'A0cd'.repeat(16);
const created = { id, status: 'Created', courier: 'OWN' } as const;

describe('Trendyol Go Yemek istek planı', () => {
  it.each(['OWN', 'PLATFORM'] as const)('%s ile kabul ve hazırlama paket kimliğini kullanır', courier => {
    expect(planTgoAction({ ...created, courier }, 'approve', 30)).toEqual({
      method: 'PUT', path: '/packages/picked', body: { packageId: id, preparationTime: 30 },
    });
    expect(planTgoAction({ id, status: 'Picking', courier }, 'prepared')).toEqual({
      method: 'PUT', path: '/packages/invoiced', body: { packageId: id },
    });
  });

  it('restoranın kuryesi için paket kimliğini yola çıkış ve teslim yolunda kullanır', () => {
    expect(planTgoAction({ ...created, status: 'Invoiced' }, 'handover')).toEqual({
      method: 'PUT', path: '/packages/' + id + '/manual-shipped',
    });
    expect(planTgoAction({ ...created, status: 'Shipped' }, 'deliver')).toEqual({
      method: 'PUT', path: '/packages/' + id + '/manual-delivered',
    });
  });

  it('kanal durumu, model ve işlem kombinasyonlarında yalnızca belgeli geçişlere izin verir', () => {
    const statuses = ['Created', 'Picking', 'Invoiced', 'Shipped', 'Delivered', 'Cancelled', 'UnSupplied', 'UNKNOWN', 'PENDING'];
    const actions = ['approve', 'prepared', 'handover', 'deliver', 'reject', 'cancel', 'call', 'arrive', 'fail', 'constructor'];
    const accepted: string[] = [];
    for (const courier of ['OWN', 'PLATFORM'] as const) {
      for (const status of statuses) {
        for (const action of actions) {
          try {
            planTgoAction({ id, status, courier }, action, 15);
            accepted.push([courier, status, action].join('/'));
          } catch (e) {
            expect(e).toBeInstanceOf(BadRequestException);
          }
        }
      }
    }
    expect(accepted).toEqual([
      'OWN/Created/approve', 'OWN/Picking/prepared', 'OWN/Invoiced/handover', 'OWN/Shipped/deliver',
      'PLATFORM/Created/approve', 'PLATFORM/Picking/prepared',
    ]);
  });

  it('eksik veya bozuk hazırlama süresine varsayılan değer vermez', () => {
    for (const minutes of [undefined, 0, -1, 1.2, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => planTgoAction(created, 'approve', minutes)).toThrow(BadRequestException);
    }
  });

  it('paket kimliği ve teslimat modeli geçersizse URL oluşturmaz', () => {
    for (const invalid of ['', id.slice(1), id + 'a', '/' + id.slice(1), '..' + id.slice(2), '#' + id.slice(1)]) {
      expect(() => planTgoAction({ ...created, id: invalid, status: 'Shipped' }, 'deliver')).toThrow(BadRequestException);
    }
    expect(() => planTgoAction({ ...created, courier: 'PICKUP' as never }, 'approve', 15)).toThrow(BadRequestException);
  });

  it('tam iptal tüm kalemleri sıra ve hassasiyet kaybı olmadan içerir', () => {
    const packageItemIds = ['1000008723596', '9007199254740993'];
    for (const [status, action] of [['Created', 'reject'], ['Picking', 'cancel'], ['Invoiced', 'cancel']]) {
      for (const courier of ['OWN', 'PLATFORM'] as const) {
        for (const reasonId of [621, 622, 623, 627]) {
          const plan = planTgoAction({ id, status, courier }, action, undefined, { packageItemIds, reasonId });
          expect(plan).toEqual({
            method: 'PUT', path: '/packages/unsupplied', body: { packageId: id, itemIdList: packageItemIds, reasonId },
          });
        }
      }
    }
  });

  it.each([624, 626])('%i yalnız restoran kuryesiyle kullanılabilir', reasonId => {
    const cancellation = { packageItemIds: ['1'], reasonId };
    expect(planTgoAction(created, 'reject', undefined, cancellation).path).toBe('/packages/unsupplied');
    expect(() => planTgoAction({ ...created, courier: 'PLATFORM' }, 'reject', undefined, cancellation)).toThrow(BadRequestException);
  });

  it('eksik, yinelenen kalemler ve sağlayıcıya ait iptal nedenleriyle istek üretmez', () => {
    for (const packageItemIds of [[], [''], ['1', '1'], ['1', '  '], ['1', '2/3'], new Array<string>(1)]) {
      expect(() => planTgoAction(created, 'reject', undefined, { packageItemIds, reasonId: 621 })).toThrow(BadRequestException);
    }
    for (const reasonId of [69, 601, 625, 642, 999, 0]) {
      expect(() => planTgoAction(created, 'reject', undefined, { packageItemIds: ['1'], reasonId })).toThrow(BadRequestException);
    }
  });

  it('iptal bilgileri sağlansa da yoldaki veya sonuçlanmış paketleri iptal etmez', () => {
    for (const status of ['Shipped', 'Delivered', 'UnSupplied', 'Cancelled']) {
      for (const action of ['cancel', 'reject']) {
        expect(() => planTgoAction({ ...created, status }, action, undefined, { packageItemIds: ['1'], reasonId: 621 }))
          .toThrow(BadRequestException);
      }
    }
  });
});
