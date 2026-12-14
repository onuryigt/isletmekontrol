import { applyTenantFilter, TenantContextError } from './tenant-filter';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const U = '33333333-3333-3333-3333-333333333333';

describe('applyTenantFilter', () => {
  it('hesaba ait olmayan modele dokunmaz', () => {
    const args = { where: { email: 'a@b.c' } };
    expect(applyTenantFilter('User', 'findUnique', args, undefined)).toBe(args);
  });

  it('A·P-97/10 · cihaz hesapsız yoklama yapabilir, terminal kaydı yalnız kendi hesabında değişir', () => {
    const status = { where: { tokenHash: 'özet' } };
    expect(applyTenantFilter('PosActivation', 'findUnique', status, {})).toBe(status);
    expect(() => applyTenantFilter('PosTerminal', 'findUnique', status, {})).toThrow(TenantContextError);
    const update = { where: { id: 'terminal' }, data: { tokenHash: 'özet' } };
    expect(applyTenantFilter('PosTerminal', 'update', update, { accountId: A })).toEqual({
      ...update, where: { id: 'terminal', accountId: A },
    });
    expect(() => applyTenantFilter('PosTerminal', 'create', { data: { accountId: B } }, { accountId: A }))
      .toThrow(TenantContextError);
  });

  it('okuma sorgusuna hesap kimliğini ekler', () => {
    expect(applyTenantFilter('Business', 'findMany', { where: { name: 'X' } }, { accountId: A })).toEqual({
      where: { name: 'X', accountId: A },
    });
    expect(applyTenantFilter('Branch', 'count', undefined, { accountId: A })).toEqual({
      where: { accountId: A },
    });
  });

  it('hesap modelinde kimlik alanı id', () => {
    expect(applyTenantFilter('Account', 'update', { where: { id: A }, data: {} }, { accountId: A })).toEqual({
      where: { id: A },
      data: {},
    });
    expect(() =>
      applyTenantFilter('Account', 'update', { where: { id: B }, data: {} }, { accountId: A }),
    ).toThrow(TenantContextError);
  });

  it('güncelleme ve silmeyi hesapla sınırlar', () => {
    for (const op of ['update', 'updateMany', 'delete', 'deleteMany']) {
      expect(applyTenantFilter('Role', op, { where: { id: 'r' } }, { accountId: A })).toMatchObject({
        where: { id: 'r', accountId: A },
      });
    }
  });

  it('yazarken hesap kimliğini ekler ya da doğrular', () => {
    expect(applyTenantFilter('Business', 'create', { data: { name: 'X' } }, { accountId: A })).toEqual({
      data: { name: 'X', accountId: A },
    });
    expect(
      applyTenantFilter('Business', 'create', { data: { name: 'X', accountId: A } }, { accountId: A }),
    ).toEqual({ data: { name: 'X', accountId: A } });
    expect(() =>
      applyTenantFilter('Business', 'create', { data: { name: 'X', accountId: B } }, { accountId: A }),
    ).toThrow(TenantContextError);
  });

  it('toplu yazmada her satırı kontrol eder', () => {
    expect(
      applyTenantFilter('RolePermission', 'createMany', { data: [{ p: 1 }, { p: 2 }] }, { accountId: A }),
    ).toEqual({ data: [{ p: 1, accountId: A }, { p: 2, accountId: A }] });
    expect(() =>
      applyTenantFilter('RolePermission', 'createMany', { data: [{ accountId: A }, { accountId: B }] }, { accountId: A }),
    ).toThrow(TenantContextError);
  });

  it('başka hesabı hedefleyen sorguyu reddeder', () => {
    expect(() =>
      applyTenantFilter('Business', 'findMany', { where: { accountId: B } }, { accountId: A }),
    ).toThrow(TenantContextError);
  });

  it('mutfak, paket ve QR kayıtlarında okuma ve yazmayı aynı hesapla sınırlar', () => {
    for (const model of ['PosKitchenItem', 'PosPrintJob', 'PosWaiterCall', 'PosChannelPrice', 'PosDelivery', 'PosQrRequest', 'PosServiceCall']) {
      expect(applyTenantFilter(model, 'findMany', {}, { accountId: A })).toEqual({ where: { accountId: A } });
      expect(() => applyTenantFilter(model, 'create', { data: { accountId: B } }, { accountId: A })).toThrow(TenantContextError);
    }
  });

  it('hesap seçilmeden hesaba ait modele erişilemez', () => {
    expect(() => applyTenantFilter('Business', 'findMany', {}, undefined)).toThrow(TenantContextError);
    expect(() => applyTenantFilter('Business', 'findMany', {}, { userId: U })).toThrow(TenantContextError);
    expect(() => applyTenantFilter('Membership', 'create', { data: {} }, { userId: U })).toThrow(
      TenantContextError,
    );
  });

  it('hesap seçilmeden kişi yalnızca kendi üyeliklerini ve hesaplarını okuyabilir', () => {
    const args = { where: { userId: U } };
    expect(applyTenantFilter('Membership', 'findMany', args, { userId: U })).toBe(args);
    expect(applyTenantFilter('Account', 'findMany', {}, { userId: U })).toEqual({});
    expect(() => applyTenantFilter('Membership', 'findMany', args, {})).toThrow(TenantContextError);
  });

  it('upsert hem aramayı hem oluşturmayı sınırlar', () => {
    expect(
      applyTenantFilter('Role', 'upsert', { where: { id: 'r' }, create: { name: 'x' }, update: {} }, { accountId: A }),
    ).toEqual({ where: { id: 'r', accountId: A }, create: { name: 'x', accountId: A }, update: {} });
  });
});
