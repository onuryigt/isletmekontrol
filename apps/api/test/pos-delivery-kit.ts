import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DeliveryDrivers } from '../src/pos/delivery/drivers';
import { signup } from './helpers';
import { posKit } from './pos-helpers';

export async function deliveryKit(app: INestApplication, name = 'Örnek paket şubesi') {
  const owner = await signup(app, name);
  const kit = posKit(() => app, () => owner);
  const api = kit.api(owner);
  const { branchId, businessId, accountId } = owner;
  await api.put('/modules/POS').send({ enabled: true }).expect(200);
  const { membershipId } = await kit.invite('Şube Müdürü', [{ branchId }], 'Deneme Müdürü');
  await api.put('/pos/staff/' + membershipId + '/pin').send({ pin: '8642' }).expect(200);
  const terminal = await kit.pairedTerminal(owner, branchId);
  const session = await kit.login(terminal.deviceToken, membershipId, '8642');
  const t = kit.terminal(terminal.deviceToken, session);
  const root = '/pos/terminal/delivery';
  const panel = '/pos/delivery/' + branchId;
  const item = (await api.post('/pos/menu/items').send({ businessId, name: 'Örnek ürün', price: 10000, taxRateBp: 1000 }).expect(201)).body.id as string;
  const line = { menuItemId: item, quantity: 1 };
  const order = (extra: object = {}) => ({ clientOpId: randomUUID(), items: [line], orderType: 'TAKEAWAY', paymentChannel: 'CASH', ...extra });
  const post = (path: string, data: object, status = 201) => t.post(root + path).send(data).expect(status);
  const act = (id: string, action: string, extra: object = {}, status = 201) => post('/orders/' + id, { action, ...extra }, status);
  const get = (path = '') => t.get(root + path).expect(200);
  const save = (path: string, data: object, status = 201) => api.post(panel + path).send(data).expect(status);
  const platform = (extra: object = {}) => save('/platform', { platform: 'GETIR', enabled: true, key: 'deneme-anahtarı', remoteBranch: 'örnek', autoAccept: false, minutes: 15, alertMinutes: 10, commissionBp: 500, mappings: [], ...extra });
  const customer = { name: 'Deneme müşteri', kind: 'Bireysel', phone: '05000000000', address: 'Örnek adres', note: 'Zili çalma' };
  async function address() {
    await post('/customer', customer);
    const [row] = (await post('/customers', { query: customer.phone })).body;
    return { customerId: row.id, addressId: row.addresses[0].id };
  }
  async function table() {
    const area = (await api.post('/pos/areas').send({ branchId, name: 'Örnek bölüm' }).expect(201)).body;
    const layout = await api.put('/pos/areas/' + area.id + '/layout').send({ layoutVersion: 1, tables: [{ name: 'M1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    return layout.body.tables[0].id as string;
  }
  return { owner, api, kit, branchId, accountId, businessId, terminal, membershipId, t, root, panel, item, line, order, post, act, get, save, platform, address, customer, table, drivers: app.get(DeliveryDrivers) };
}
export type DeliveryKit = Awaited<ReturnType<typeof deliveryKit>>;
