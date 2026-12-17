import { buildTgoSample } from './tgo-sample';
import { planTgoAction } from './tgo-actions';
import { exampleTgoPackage, parseTgoPackage } from './tgo-package';
import { strict as assert } from 'node:assert';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { assertSameOrder, marketplaces } from './bridge';
import type { PullDto } from './delivery.dto';
import { type Connection, FakeProvider, normalizeOrder } from './drivers';
import { nextActions, preparation, transitions } from './workflow';

type Check = { key: string; title: string; passed: boolean };

// Her senaryo kendi belleğinde çalışır. Gerçek bağlantı, şube veya oturum almaz.
function fixture(platform: string) {
  const itemId = '00000000-0000-4000-8000-000000000001';
  const config: Connection = {
    platform, remoteBranch: 'LAB', enabled: true, secret: '', autoAccept: false,
    minutes: 15, alertMinutes: 5, commissionBp: 0, mappings: [{ code: 'PIDE', itemId }],
  };
  const sample: PullDto = {
    platform, externalId: 'LAB-1', clientOpId: '00000000-0000-4000-8000-000000000002',
    orderType: 'DELIVERY', courier: 'PLATFORM', paymentChannel: 'ONLINE', productCode: 'PIDE',
    items: [{ menuItemId: '00000000-0000-4000-8000-000000000003', quantity: 2, note: 'Soğansız' }],
  };
  const events: [string, string][] = [];
  const provider = new FakeProvider(config, 'LAB', (id, action) => events.push([id, action]));
  const actions = (status: string, dispatched = false) => nextActions({
    status, channel: platform, courier: 'PLATFORM', kitchenAt: dispatched ? new Date(0) : null, shiftId: null,
  });
  // Sadece köprünün tekrar denetimi. Canlı sağlayıcı imzası veya ağ yanıtı değildir.
  const receipt = { source: 'bridge-v1', remoteBranch: config.remoteBranch, total: 24000, fingerprint: 'a'.repeat(64) };
  return { itemId, config, sample, events, provider, actions, receipt };
}

export async function runChannelLab(platform: string): Promise<Check[]> {
  if (!marketplaces.includes(platform)) throw new BadRequestException('Desteklenmeyen yemek platformu.');
  const results: Check[] = [];
  async function check(key: string, title: string, test: (f: ReturnType<typeof fixture>) => void | Promise<void>) {
    try {
      await test(fixture(platform));
      results.push({ key, title, passed: true });
    } catch {
      // İstemciye örnek yük, sürücü hatası veya başka tanılama verisi gönderme.
      results.push({ key, title, passed: false });
    }
  }

  await check('mapping', 'Ürün kodu, adet ve not eşleşmesi', async ({ provider, sample, itemId }) => {
    const orders = await provider.pullOrders(sample);
    assert.equal(orders.length, 1);
    const [order] = orders;
    assert.equal(order.externalId, sample.externalId);
    assert.equal(order.courier, 'PLATFORM');
    assert.equal(order.paymentChannel, 'ONLINE');
    assert.deepEqual(order.order.items, [{ menuItemId: itemId, quantity: 2, note: 'Soğansız' }]);
  });
  await check('unknown_code', 'Eşleşmeyen ürün kodunun engellenmesi', ({ config, sample }) => {
    assert.throws(() => normalizeOrder({ ...sample, productCode: 'UNKNOWN' }, config),
      (e: unknown) => e instanceof BadRequestException && e.message === 'Platform ürününü katalogla eşleyin.');
  });
  await check('approve', 'Sipariş onayı ve hazırlama süresi', async ({ provider, sample, actions, config, events }) => {
    assert.ok(actions('PENDING').includes('approve'));
    await provider.accept(sample.externalId, preparation(undefined, 'PLATFORM', false, config.minutes));
    assert.deepEqual(events, [['LAB-1', 'approve:15']]);
    assert.equal(transitions.approve, 'ACCEPTED');
    assert.ok(!actions(transitions.approve).includes('prepared'));
  });
  await check('reject', 'Bekleyen siparişi gerekçeyle reddetme', async ({ provider, sample, actions, events }) => {
    assert.ok(actions('PENDING').includes('reject'));
    assert.ok(provider.reasons().includes('Ürün tükendi'));
    await provider.reject(sample.externalId, 'Ürün tükendi');
    assert.deepEqual(events, [['LAB-1', 'reject:Ürün tükendi']]);
    assert.equal(transitions.reject, 'REJECTED');
    assert.deepEqual(actions(transitions.reject), []);
  });
  await check('cancel', 'Onaylanan siparişi iptal etme', async ({ provider, sample, actions, events }) => {
    assert.ok(actions('ACCEPTED').includes('cancel'));
    assert.ok(!actions('HANDOVER').includes('cancel'));
    await provider.updateStatus(sample.externalId, 'cancel', 'Ürün tükendi');
    assert.deepEqual(events, [['LAB-1', 'cancel:Ürün tükendi']]);
    assert.equal(transitions.cancel, 'CANCELLED');
    assert.deepEqual(actions(transitions.cancel), []);
  });
  await check('delivery', 'Hazırlama, kuryeye verme ve teslim', async ({ provider, sample, actions, events }) => {
    let status = 'ACCEPTED';
    for (const [action, expected] of [['prepared', 'READY'], ['handover', 'HANDOVER'], ['deliver', 'DELIVERED']]) {
      assert.ok(actions(status, true).includes(action));
      await provider.updateStatus(sample.externalId, action);
      status = transitions[action];
      assert.equal(status, expected);
    }
    assert.deepEqual(actions(status, true), []);
    assert.deepEqual(events, [['LAB-1', 'prepared'], ['LAB-1', 'handover'], ['LAB-1', 'deliver']]);
  });
  await check('retry', 'Aynı siparişin tekrarını doğrulama', ({ receipt }) => {
    assertSameOrder(receipt, { ...receipt });
  });
  if (platform==='GETIR' || platform==='TRENDYOL') {
    const storeId='153';
    const example=()=>exampleTgoPackage(storeId);
    await check('tgo_source','Test siparişinde uygulama ve mağaza seçimi',()=>{
      const draft=buildTgoSample({platform,storeId,supplierId:'100',productId:'101',price:12525});
      assert.equal(draft.appName,platform==='GETIR'?'Galaxy':'TrendyolGo');
      assert.equal(draft.store.storeId,153);
      assert.equal(draft.lines[0].quantity,1);
    });
    await check('tgo_package','Paket adedi, kuruş tutarı ve çevrim içi ödeme',()=>{
      const order=parseTgoPackage(example(),storeId);
      assert.equal(order.total,25050);
      assert.equal(order.payment,'ONLINE');
      assert.equal(order.lines[0].quantity,2);
      assert.throws(()=>parseTgoPackage(example(),'154'),BadRequestException);
    });
    await check('tgo_action','Kabul ve hazır bildirimlerinin sırası',()=>{
      const order=parseTgoPackage(example(),storeId);
      assert.ok(order.courier==='PLATFORM');
      const a={id:order.id,status:order.status,courier:order.courier};
      assert.equal(planTgoAction(a,'approve',15).path,'/packages/picked');
      assert.throws(()=>planTgoAction(a,'prepared'),BadRequestException);
      assert.equal(planTgoAction({...a,status:'Picking'},'prepared').path,'/packages/invoiced');
    });
    await check('tgo_courier','Platform kuryesi için elle teslimi engelleme',()=>{
      const order=parseTgoPackage(example(),storeId);
      assert.throws(()=>planTgoAction({id:order.id,status:'Shipped',courier:'PLATFORM'},'deliver'),BadRequestException);
      assert.equal(planTgoAction({id:order.id,status:'Shipped',courier:'OWN'},'deliver').path,'/packages/'+order.id+'/manual-delivered');
    });
  }
  await check('conflict', 'Değişen sepet, tutar veya mağazayı engelleme', ({ receipt }) => {
    for (const patch of [{ fingerprint: 'b'.repeat(64) }, { total: 24001 }, { remoteBranch: 'OTHER' }]) {
      assert.throws(() => assertSameOrder(receipt, { ...receipt, ...patch }), ConflictException);
    }
  });
  return results;
}
