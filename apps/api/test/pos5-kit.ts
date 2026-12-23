/**
 * POS-5 e2e testlerinin ortak kurulumu: işletme, yönetici (onaycı) ve kasiyer,
 * ürünler, ödeme yöntemleri (nakit, kart, yemek kartı sağlayıcılı, mobil,
 * ödenmez), terminal ve sahte kart terminali.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { CARD_TERMINAL } from '../src/pos/card-terminal';
import { FakeCardTerminal } from '../src/pos/card-terminal-drivers';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

export const DAY = 24 * 3600_000;
export const istDay = (offset = 0) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);

export interface Pos5 {
  app: INestApplication;
  A: SignedUp;
  db: Client;
  fake: FakeCardTerminal;
  manager: Person;
  cashier: Person;
  deviceToken: string;
  sessions: { W: string; M: string };
  items: { cay: string; kebap: string; tatli: string; buyuk: string };
  methods: { cash: { id: string }; card: { id: string }; meal: { id: string }; mobile: { id: string }; unpaid: { id: string } };
  kit: ReturnType<typeof posKit>;
  /** Kasiyer (Personel rolü: ödeme alır; silme/iade/ödenmez/yeniden açma onay ister). */
  W: () => ReturnType<ReturnType<typeof posKit>['terminal']>;
  /** Şube müdürü (bütün POS-5 yetkileri ve onaycı). */
  M: () => ReturnType<ReturnType<typeof posKit>['terminal']>;
  approve: (pin?: string) => { approval: { membershipId: string; pin: string } };
  putSettings: (settings: Record<string, unknown>) => Promise<unknown>;
  ticketWith: (t: ReturnType<ReturnType<typeof posKit>['terminal']>, items: [string, number][], save?: boolean) => Promise<any>;
  saleOf: (externalId: string) => Promise<any>;
  close: () => Promise<void>;
}

export async function pos5Setup(name: string, extraModules: string[] = [], startDrawer = true, connections?: number): Promise<Pos5> {
  const app = await createTestApp({ connections });
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  let A!: SignedUp;
  const kit = posKit(() => app, () => A, { startDrawer });
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  A = await signup(app, name);
  for (const m of ['POS', ...extraModules]) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
  const cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasa');
  const manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
  for (const [p, pin] of [[cashier, '1357'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
  const item = async (n: string, price: number, taxRateBp = 1000) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: n, price, taxRateBp }).expect(201)).body.id as string;
  const items = { cay: await item('Çay', 2_000), kebap: await item('Kebap', 30_000), tatli: await item('Tatlı', 10_000), buyuk: await item('Büyük masa', 100_000) };
  const list = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
  const method = async (body: Record<string, unknown>) => (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, ...body }).expect(201)).body;
  const methods = {
    cash: list.find((m: any) => m.kind === 'CASH'),
    card: list.find((m: any) => m.kind === 'CARD'),
    meal: await method({ kind: 'MEAL_CARD', name: 'Multinet', provider: 'multinet' }),
    mobile: await method({ kind: 'MOBILE', name: 'Mobil ödeme' }),
    unpaid: await method({ kind: 'UNPAID', name: 'Ödenmez' }),
  };
  const deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
  const sW = await login(deviceToken, cashier.membershipId, '1357');
  const sM = await login(deviceToken, manager.membershipId, '8642');
  const W = () => terminal(deviceToken, sW);
  const M = () => terminal(deviceToken, sM);
  const fake = app.get(CARD_TERMINAL, { strict: false }) as FakeCardTerminal;
  async function ticketWith(t: ReturnType<typeof terminal>, list: [string, number][], save = true) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of list) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    if (save) tk = (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    return tk;
  }
  return {
    app,
    A,
    db,
    fake,
    manager,
    cashier,
    deviceToken,
    sessions: { W: sW, M: sM },
    items,
    methods,
    kit,
    W,
    M,
    approve: (pin = '8642') => ({ approval: { membershipId: manager.membershipId, pin } }),
    putSettings: (settings) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings }).expect(200),
    ticketWith,
    saleOf: async (externalId: string) => (await db.query(`SELECT * FROM sales WHERE external_id = $1`, [externalId])).rows[0],
    close: async () => {
      await db.end();
      await app.close();
    },
  };
}
