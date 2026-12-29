import 'reflect-metadata';
import type { Tx } from '../../db/prisma.service';
import { applyTenantFilter, TenantContextError } from '../../db/tenant-filter';
import { resolveSelection, type CatalogItem } from '../selection';
import { channelPrices } from './channels';
import { CARRIERS, PAYMENTS, PLATFORMS } from './delivery.dto';
import { DeliveryDrivers, FakeProvider, MemoryPush, type Connection } from './drivers';
import { courierWait, deliveryTimeSource, kitchenTime, nextActions, preparation, promisedAt, timing } from './workflow';

const start = new Date('2027-01-10T12:00:00Z');
const minute = (n: number) => new Date(+start + n * 60000);
const state = { channel: 'GETIR', status: 'PENDING', courier: 'PLATFORM', kitchenAt: null, shiftId: null };
const scope = { accountId: 'hesap', branchId: 'şube' };

describe('POS-7 · zaman ve geçişler', () => {
  it('bekleyen 11. dakikada acil, ileri tarihli ise sessiz, eşik şubeye göre değişebilir', () => {
    const row = { ...state, createdAt: start, promisedAt: null, acceptedAt: null, kitchenDue: null };
    expect(timing(row, minute(9), 10).urgent).toBe(false);
    expect(timing(row, minute(11), 10).urgent).toBe(true);
    expect(timing(row, minute(11), 12).urgent).toBe(false);
    expect(timing({ ...row, promisedAt: minute(30) }, minute(11), 10)).toMatchObject({ scheduled: true, urgent: false });
    expect(timing({ ...row, promisedAt: minute(10) }, minute(11), 10).late).toBe(true);
  });
  it('hazır paket kendi kuryesini beklerken dakika sayılır; kurye atanınca, gel-al ve firma kuryesinde sayılmaz', () => {
    const timeline = [{ action: 'approve', at: start.toISOString() }, { action: 'prepared', at: minute(10).toISOString() }];
    const row = { status: 'READY', courier: 'OWN', shiftId: null, timeline };
    expect(courierWait(row, minute(9))).toBe(0);
    expect(courierWait(row, minute(14))).toBe(4);
    for (const other of [{ shiftId: 'x' }, { status: 'ACCEPTED' }, { status: 'CALLED' }, { courier: 'PICKUP' }, { courier: 'PLATFORM' }, { courier: 'MAXIJETT' }, { timeline: null }])
      expect(courierWait({ ...row, ...other }, minute(30))).toBeNull();
  });
  it('19.30 teslim, yarım saat hazırlıkta 19.00 öncesi gönderilmez, şube saati kullanılır', () => {
    const at = promisedAt('2027-01-10T19:30', 'Europe/Istanbul', start);
    expect(kitchenTime(at, 30, start).toISOString()).toBe('2027-01-10T16:00:00.000Z');
    expect(promisedAt('2027-01-10T19:30', 'UTC', start)?.getUTCHours()).toBe(19);
    expect(() => promisedAt('2027-02-30T19:30', 'UTC', start)).toThrow();
  });
  it('ret, iptal, mobil kısıtı, kurye türü ve mutfağa gönderim farklı fiiller verir', () => {
    expect(nextActions(state)).toEqual(['approve', 'reject']);
    expect(nextActions({ ...state, status: 'ACCEPTED' })).toEqual(['cancel']);
    expect(nextActions({ ...state, status: 'ACCEPTED', kitchenAt: start, channel: 'MOBILE' })).toEqual(['prepared']);
    expect(nextActions({ ...state, status: 'READY' })).toContain('handover');
    expect(nextActions({ ...state, status: 'READY', courier: 'PICKUP' })).toContain('deliver');
    expect(nextActions({ ...state, status: 'READY', courier: 'OWN' })).toContain('call');
    expect(nextActions({ ...state, status: 'READY', courier: 'OWN' }, false)).toEqual(['handover', 'cancel']);
    for (const courier of CARRIERS) expect(nextActions({ ...state, status: 'READY', courier }, false)).toContain('call');
    expect(nextActions({ ...state, status: 'ARRIVED' })).toEqual(['deliver', 'fail']);
    expect(nextActions({ ...state, status: 'FAILED' })).toEqual([]);
  });
  it('zorunlu süre atlanamaz, MaxiJett 5–60 dk', () => {
    expect(() => preparation(undefined, 'OWN', true, 15)).toThrow();
    expect(preparation(undefined, 'OWN', false, 15)).toBe(15);
    expect(() => preparation(5, 'PLATFORM', true, 15)).toThrow();
    for (const n of [5, 60]) expect(preparation(n, 'MAXIJETT', true, 15)).toBe(n);
  });
  it('ürün, seçenek ve bölüm fiyatları kalıtılır, sıfır fark korunur', () => {
    const item: CatalogItem = {
      id: 'm', name: 'Set', kind: 'SET', price: 10000, taxRateBp: 1000, groups: [], slots: [{
        id: 's', name: 'Yan', minSelect: 1, maxSelect: 1, allowRepeat: false, alternativeGroup: null, components: [{
          menuItemId: 'c', name: 'Su', code: null, productKey: 'su', categoryName: null, taxRateBp: 1000, listPrice: 500, priceDelta: 100, isDefault: true,
          groups: [{ id: 'g', name: 'Ek', minSelect: 0, maxSelect: 1, kind: 'OPTION', allowRepeat: false, options: [{ id: 'o', name: 'Buz', priceDelta: 20, isDefault: true, active: true, saleKey: 'buz' }] }],
        }],
      }]
    };
    channelPrices([item], new Map());
    expect(resolveSelection(item).unitTotal).toBe(10120);
    channelPrices([item], new Map([['item:m', 12000], ['slot:s:c', 0], ['option:o', 400]]));
    expect(resolveSelection(item).unitTotal).toBe(12400);
  });
});

describe('POS-7 · sürücü sözleşmeleri ve hesap sınırı', () => {
  const config = (platform: string): Connection => ({ platform, remoteBranch: 'deneme', autoAccept: false, enabled: true, secret: 's', alertMinutes: 10, commissionBp: 0, minutes: 15, mappings: [{ code: 'A', itemId: 'katalog' }] });
  it.each(PLATFORMS)('%s siparişi, kurye, ödeme, kabul ve ret', async platform => {
    const log = jest.fn();
    const driver = new FakeProvider(config(platform), 'örnek', log);
    expect(await driver.test()).toBe(true);
    for (const paymentChannel of PAYMENTS) for (const courier of ['OWN', 'PLATFORM']) {
      const [d] = await driver.pullOrders({ clientOpId: 'örnek', platform, externalId: '7', orderType: 'DELIVERY', paymentChannel, courier, productCode: 'A', items: [{ menuItemId: 'eski', quantity: 1 }] });
      expect(d).toMatchObject({ courier, paymentChannel, order: { items: [{ menuItemId: 'katalog' }] } });
      if (platform === 'GETIR') expect(d.raw).toMatchObject({ deliveryType: courier === 'OWN' ? 1 : 2 });
    }
    await driver.accept('7', 15); await driver.reject('8', driver.reasons()[0]); await driver.updateStatus('7', 'handover');
    expect(log).toHaveBeenCalledTimes(3);
  });
  it.each(CARRIERS)('%s kurye çağrısı ve teslim durumu', async name => {
    const log = jest.fn();
    const driver = new FakeProvider(config(name), 'örnek', log);
    await driver.call('7', 'a'); await driver.updateStatus('7', 'deliver');
    expect(log.mock.calls).toEqual([['7', 'call:a'], ['7', 'deliver']]);
  });
  it('fişte ürünün KDV oranını kullanır ve eksik oranı reddeder', async () => {
    const fake = new DeliveryDrivers();
    expect(await fake.fiscal.issue('d1', [{ taxRateBp: NaN, total: 100 }])).toBe(false);
    expect(await fake.fiscal.issue('d2', [{ taxRateBp: 1000, total: 100 }])).toBe(true);
    expect(fake.receipts.get('d2')).toEqual([{ taxRateBp: 1000, total: 100 }]);
  });
  it('ödeme bağlantısı yalnız üç kanalı doğrular', async () => {
    const fake = new DeliveryDrivers();
    for (const paymentChannel of [...PAYMENTS, 'OTHER']) expect(await fake.payment.collect({} as Tx, { ...scope, ticketId: 'a', amount: 1234, paymentChannel, alreadyPaid: false })).toBe(paymentChannel !== 'OTHER');
  });
  it('jeton yenilenir, üç başarısız deneme, hesaplar ayrıdır ve aynı bildirim tek kez gösterilir', async () => {
    const push = new MemoryPush();
    expect(await push.register(scope, 't', 'fake-error')).toEqual({ registered: false, attempts: 3 });
    expect(push.attempts).toBe(3);
    await push.register(scope, 't', 'eski'); await push.register(scope, 't', 'yeni');
    push.send({ ...scope, accountId: 'başka' }, 't', 'ORDER', 'gizli');
    push.send(scope, 't', 'ORDER', '1'); push.send(scope, 't', 'ORDER', '1');
    expect([...push.sent.values()]).toEqual([{ terminalId: 't', kind: 'ORDER', id: '1' }]);
  });
  it.each(['Delivery', 'DeliverySettings', 'CourierShift', 'ChannelPrice', 'Customer', 'Address', 'ExternalOrder', 'QrVisit', 'QrRequest', 'ServiceCall'])('Pos%s sorgusu ve yazımı hesaba kapanır', name => {
    const model = 'Pos' + name;
    expect(applyTenantFilter(model, 'findMany', {}, scope)).toEqual({ where: { accountId: 'hesap' } });
    expect(() => applyTenantFilter(model, 'create', { data: { accountId: 'başka' } }, scope)).toThrow(TenantContextError);
    expect(() => applyTenantFilter(model, 'findMany', {}, undefined)).toThrow(TenantContextError);
  });
});

it('aynı saatteki tahmin ve müşteri seçimini ayırır, eski bilgiye kaynak atamaz', () => {
  const row = { promisedAt: minute(15), acceptedAt: start, timeline: [{ action: 'approve' }] };
  expect(deliveryTimeSource(row)).toBe('UNKNOWN');
  expect(deliveryTimeSource({ ...row, acceptedAt: null })).toBe('CHOSEN');
  expect(deliveryTimeSource({ ...row, promisedAt: null })).toBeNull();
  for (const timeSource of ['CHOSEN', 'ESTIMATED']) {
    expect(deliveryTimeSource({ ...row, timeline: [{ action: 'approve', timeSource }, { action: 'deliver' }] })).toBe(timeSource);
  }
});
