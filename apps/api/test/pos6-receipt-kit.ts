/** POS-6 fiş/ayar/etiket/slayt/müşteri ekranı e2e testlerinin ortak kurulumu. */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

export interface ReceiptWorld {
  app: INestApplication;
  A: SignedUp;
  B: SignedUp;
  cashier: Person;
  items: Record<string, string>;
  cash: { id: string };
  kit: ReturnType<typeof posKit>;
}

/** Hesap A (POS açık, kasiyer PIN 2580, birkaç ürün) ve yabancı hesap B. */
export async function receiptWorld(): Promise<ReceiptWorld> {
  const world = {} as ReceiptWorld;
  world.app = await createTestApp();
  world.A = await signup(world.app, 'Fişli Kafe');
  world.B = await signup(world.app, 'Başka Kafe');
  world.kit = posKit(() => world.app, () => world.A);
  const { api, invite } = world.kit;
  await api(world.A).put('/modules/POS').send({ enabled: true }).expect(200);
  await api(world.B, world.B).put('/modules/POS').send({ enabled: true }).expect(200);
  world.cashier = await invite('Personel', [{ branchId: world.A.branchId }], 'Ayşe Kasa');
  await api(world.A).put(`/pos/staff/${world.cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
  world.items = {};
  for (const [name, price, extra] of [
    ['Latte', 9_500, {}],
    ['Izgara köfte', 42_000, { taxRateBp: 2000 }],
    ['Kuru kayısı', 42_000, { saleUnit: 'KG', barcode: '8690000000017' }],
  ] as const) {
    world.items[name] = (await api(world.A).post('/pos/menu/items').send({ businessId: world.A.businessId, name, price, taxRateBp: 1000, ...extra }).expect(201)).body.id;
  }
  world.cash = (await api(world.A).get('/pos/payment-methods').query({ businessId: world.A.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH');
  return world;
}

/** Eşlenmiş ve kasiyerle giriş yapılmış terminal. */
export async function sellingTerminal(w: ReceiptWorld, name = 'Kasa 1') {
  const t = await w.kit.pairedTerminal(w.A, w.A.branchId, name);
  const session = await w.kit.login(t.deviceToken, w.cashier.membershipId, '2580');
  return { ...t, session, client: w.kit.terminal(t.deviceToken, session) };
}

/** Kalemli (isteğe bağlı ödenmiş) hızlı satış adisyonu. */
export async function ticketWith(w: ReceiptWorld, client: ReturnType<ReceiptWorld['kit']['terminal']>, lines: { item: string; note?: string }[], pay = false) {
  let t = (await client.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  for (const l of lines) t = (await w.kit.cmd(client, t, { type: 'ADD_ITEM', menuItemId: w.items[l.item], ...(l.note ? { note: l.note } : {}) })).ticket;
  if (pay) t = (await w.kit.cmd(client, t, { type: 'PAY', paymentMethodId: w.cash.id, tendered: t.total + 1_000 })).ticket;
  return t as { id: string; version: number; number: number; total: number };
}
