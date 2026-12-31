/** Uygulama ödemesi ve hediyesinde istek tekrarı testlerinin ortak kurulumu ile deneme bankası. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';

import { MOBILE_PAY_PROVIDER, MobilePayProvider } from '../src/mobile-app/mobile-pay';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

/**
 * Gerçek bankanın hesabını tutar: hangi istek kimliğiyle ne çekildi, ne geri verildi. Aynı kimlik ikinci
 * kez gelirse para ikinci kez hareket etmez (idempotent sağlayıcı); farklı kimlik yeni harekettir.
 * `lose`: işlem bankada olur ama yanıt kaybolur. `decline`: kesin ret. `slow`: yanıt gecikir.
 */
export class Bank {
  readonly taken = new Map<string, number>();
  readonly returned = new Map<string, number>();
  charges = 0;
  lose = 0;
  loseRefund = 0;
  decline = 0;
  declineRefund = 0;
  slow = 0;
  down = false;
  /** Banka tahsilatı aldı, sonucu henüz belli değil. */
  running = false;

  constructor(readonly pay: MobilePayProvider) {
    const wait = () => (this.slow ? new Promise((r) => setTimeout(r, this.slow)) : null);
    pay.charge = async ({ amount, reference }) => {
      this.charges++;
      await wait();
      if (this.decline > 0) { this.decline--; return { ok: false, error: 'Banka reddetti.' }; }
      this.taken.set(reference, amount);
      if (this.lose > 0) { this.lose--; throw new Error('bağlantı koptu'); }
      return { ok: true, reference: 'banka-' + reference };
    };
    pay.find = async ({ reference }) => {
      if (this.down) throw new Error('banka yanıt vermiyor');
      if (this.running) return { state: 'PENDING' };
      return this.taken.has(reference) ? { state: 'PAID', reference: 'banka-' + reference } : { state: 'NONE' };
    };
    pay.refund = async ({ amount, key, reference }) => {
      await wait();
      if (this.declineRefund > 0) { this.declineRefund--; return { ok: false, error: 'Banka iadeyi reddetti.' }; }
      this.returned.set(key ?? reference + ':' + this.returned.size, amount);
      if (this.loseRefund > 0) { this.loseRefund--; throw new Error('bağlantı koptu'); }
      return { ok: true };
    };
  }

  private static sum = (m: Map<string, number>) => [...m.values()].reduce((a, x) => a + x, 0);
  get in() { return Bank.sum(this.taken); }
  get out() { return Bank.sum(this.returned); }
  reset() {
    this.taken.clear();
    this.returned.clear();
    Object.assign(this, { charges: 0, lose: 0, loseRefund: 0, decline: 0, declineRefund: 0, slow: 0, down: false, running: false });
  }
}

export async function mobileKit() {
  const { app, db } = (await kitchenApp()) as { app: INestApplication; db: Client };
  const a = await deliveryKit(app, 'Tekrar A');
  const b = await deliveryKit(app, 'Tekrar B');
  for (const k of [a, b]) {
    await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await k.api.put('/loyalty/program').send({ businessId: k.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500, expiryDays: 90 }).expect(200);
    await k.save('/menu', { ...defaults.qr, published: true, orders: true });
  }
  const http = () => request(app.getHttpServer());
  const token = async (k: DeliveryKit) => (await k.api.get('/mobile-admin').query({ businessId: k.businessId }).expect(200)).body.appToken as string;
  const tokens = new Map([[a, await token(a)], [b, await token(b)]]);

  /** Üye: oturum başlığı, kimliği ve kart kodu; istenirse bakiyesiyle. */
  async function member(name: string, points = 0, k: DeliveryKit = a) {
    const m = (await http().post('/mobile-app/join').set({ 'x-app-token': tokens.get(k)! }).send({ name, consent: true }).expect(201)).body as { code: string; session: string };
    const h = { 'x-member-session': m.session };
    const id = (await http().get('/mobile-app/me').set(h).expect(200)).body.member.id as string;
    if (points) await k.api.post(`/loyalty/members/${id}/adjust`).send({ points, note: 'Başlangıç' }).expect(201);
    return {
      id, code: m.code, h,
      post: (path: string, body: object = {}) => http().post('/mobile-app' + path).set(h).send(body),
      me: async () => (await http().get('/mobile-app/me').set(h).expect(200)).body,
    };
  }
  type Member = Awaited<ReturnType<typeof member>>;

  /** Gel-al siparişinin gövdesi (aynı istek kimliğiyle yinelenir). */
  async function pickup(m: Member, extra: object = {}) {
    const menu = (await http().get(`/mobile-app/pickup/${a.branchId}`).set(m.h).expect(200)).body;
    const body = { session: randomUUID(), requestId: randomUUID(), ticketToken: menu.ticketToken, lines: [a.line], payMode: 'APP', ...extra };
    return { requestId: body.requestId, send: () => m.post(`/pickup/${a.branchId}/order`, body) };
  }

  /** Masada QR siparişi, garson onayıyla; üyeye bağlanmaya hazır. */
  async function tableOrder(quantity = 1, on?: { menuToken: string }, approve = true) {
    let menuToken = on?.menuToken;
    if (!menuToken) {
      const area = (await a.api.post('/pos/areas').send({ branchId: a.branchId, name: 'Bölüm ' + randomUUID().slice(0, 8) }).expect(201)).body;
      const layout = await a.api.put('/pos/areas/' + area.id + '/layout').send({ layoutVersion: 1, tables: [{ name: 'M' + randomUUID().slice(0, 18), shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
      const table = layout.body.tables[0].id as string;
      menuToken = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1] as string;
      await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200);
    }
    const menu = (await http().get('/pos/qr').set('x-menu-token', menuToken).expect(200)).body;
    const session = randomUUID();
    const requestId = randomUUID();
    const placed = (await http().post('/pos/qr/order').set('x-menu-token', menuToken).send({ session, ticketToken: menu.ticketToken, requestId, lines: [{ ...a.line, quantity }] }).expect(201)).body;
    if (approve) await a.post('/qr/' + placed.id, { approve: true });
    const ticketId = (await db.query('SELECT ticket_id FROM pos_qr_requests WHERE id = $1', [placed.id])).rows[0].ticket_id as string;
    return { menuToken, ticketId, link: (m: Member, payMode = 'APP', extra: object = {}) => m.post('/orders', { menuToken, session, requestId, payMode, ...extra }) };
  }

  const ticket = async (id: string) => { const r = (await a.t.get(`/pos/tickets/${id}`).expect(200)).body; return r.ticket ?? r; };
  const cmd = async (id: string, body: object) => a.t.post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version: (await ticket(id)).version, ...body });
  const rows = async (sql: string, ...params: unknown[]) => (await db.query(sql, params)).rows;
  const payment = async (id: string) => (await rows('SELECT status, amount, refunded_amount, ticket_id, ticket_payment_id, posted_at, refund_lock_at FROM mobile_payments WHERE id = $1', id))[0];
  const refunds = async (id: string) => rows('SELECT id, amount, status, ticket_action, reason, by_name, error FROM mobile_payment_refunds WHERE payment_id = $1 ORDER BY created_at', id);
  return { app, db, a, b, http, member, pickup, tableOrder, ticket, cmd, rows, payment, refunds, bank: new Bank(app.get(MOBILE_PAY_PROVIDER)), q: { businessId: a.businessId } };
}
export type MobileKit = Awaited<ReturnType<typeof mobileKit>>;
