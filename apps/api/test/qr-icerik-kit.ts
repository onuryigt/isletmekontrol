/** Misafir menüsünün üç yüzü bir arada: masadaki QR menü, kiosk ve üye uygulamasının gel-al menüsü. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { deliveryKit } from './pos-delivery-kit';

export type GuestItem = Record<string, any> & { id: string; name: string; price: number };
export type Surface = 'QR' | 'KIOSK' | 'APP';
export const SURFACES: Surface[] = ['QR', 'KIOSK', 'APP'];
/** 1x1 PNG: yüklenen görselin türü içeriğinden anlaşılır. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export async function contentKit(app: INestApplication, db: Client, name: string) {
  const a = await deliveryKit(app, name);
  const http = () => request(app.getHttpServer());
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true, direct: true };
  const product = (extra: object = {}) => ({ itemId: a.item, hidden: false, rank: 0, description: '', allergens: '', ...extra });
  const table = await a.table();
  const stationId = (await a.api.post('/pos/stations').send({ businessId: a.businessId, name: 'Mutfak', isDefault: true }).expect(201)).body.id;
  await a.api.post('/pos/printers').send({ branchId: a.branchId, name: 'Mutfak', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
  await a.save('/menu', menu);
  const token = (await a.api.get(a.panel).expect(200)).body.links.find((l: { id: string }) => l.id === table).url.split('#')[1] as string;
  await a.t.post('/pos/tickets').send({ tableId: table, clientOpId: randomUUID() }).expect(200);
  // Kasanın düzenleme kirası dolmadan misafir siparişi yazılmaz.
  await db.query("UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 hour' WHERE account_id=$1", [a.accountId]);

  const device = await a.kit.pairedTerminal(a.owner, a.branchId, 'KIOSK 1');
  const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
  await a.api.patch('/pos/terminals/' + device.id).send({ profileId: profile.id }).expect(200);
  const kiosk = a.kit.terminal(device.deviceToken);

  await a.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
  await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
  const { appToken } = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
  const member = (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: 'Menü Üyesi', consent: true }).expect(201)).body.session as string;

  const qrPath = '/pos/qr', kioskPath = '/pos/qr/kiosk', appPath = '/mobile-app/pickup/' + a.branchId;
  const get = (s: Surface) => s === 'QR' ? http().get(qrPath).set('x-menu-token', token)
    : s === 'KIOSK' ? kiosk.get(kioskPath) : http().get(appPath).set('x-member-session', member);
  const page = async (s: Surface) => (await get(s).expect(200)).body;
  const find = async (s: Surface, id = a.item): Promise<GuestItem | undefined> => (await page(s)).items.find((i: GuestItem) => i.id === id);
  const send = async (s: Surface, kind: 'quote' | 'order', lines: object[] = [a.line], status?: number, extra: object = {}) => {
    const { ticketToken, session = randomUUID() } = await page(s);
    const body = { session, ticketToken, requestId: randomUUID(), lines, ...extra };
    const req = s === 'QR' ? http().post(`${qrPath}/${kind}`).set('x-menu-token', token).send(body)
      : s === 'KIOSK' ? kiosk.post(`${kioskPath}/${kind}`).send(body) : http().post(`${appPath}/${kind}`).set('x-member-session', member).send(body);
    return (await req.expect(status ?? (s === 'APP' && kind === 'quote' ? 200 : 201))).body;
  };
  /** Verilen siparişin adisyona yazılan satırı (son yazılan). */
  const written = async () => (await db.query('SELECT l.unit_price, l.name, l.menu_item_id FROM pos_ticket_lines l WHERE l.account_id=$1 ORDER BY l.created_at DESC LIMIT 1', [a.accountId])).rows[0] as { unit_price: number; name: string; menu_item_id: string };
  const audits = async (action: string) => (await db.query('SELECT meta FROM audit_logs WHERE account_id=$1 AND action=$2 ORDER BY created_at', [a.accountId, action])).rows.map((r) => r.meta);
  const upload = async () => (await a.api.post(a.panel + '/image').attach('file', PNG, 'g.png').expect(201)).body.url as string;
  return { ...a, a, menu, product, tableId: table, token, kiosk, memberSession: member, appToken: appToken as string, http, page, find, send, written, audits, upload };
}
export type ContentKit = Awaited<ReturnType<typeof contentKit>>;
