import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { receiptTrackingUrl } from '../src/pos/qr/receipt-tracking';
import { createTestApp } from './helpers';
import { deliveryKit } from './pos-delivery-kit';

describe('Fişten müşteri sipariş takibi', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => app?.close());
  it('oturum açmadan yalnız tek siparişin durumunu gösterir, başka şube, hesap ve eski kodu reddeder', async () => {
    const a = await deliveryKit(app);
    const b = await deliveryKit(app, 'Diğer işletme');
    const { id, ticketId } = (await a.post('/orders', a.order({ note: 'Özel not' }))).body;
    const scope = { accountId: a.accountId, branchId: a.branchId, ticketId };
    const link = (s = scope, now = Date.now()) => receiptTrackingUrl(s, now).split('#')[1];
    const read = (token: string) => request(app.getHttpServer()).post('/pos/qr/receipt-status').send({ token });
    const token = link();
    await read(token).expect(200, { status: 'RECEIVED' }).expect('Cache-Control', /no-store/);
    await read(link({ ...scope, branchId: b.branchId })).expect(404);
    await read(link({ ...scope, accountId: b.accountId })).expect(404);
    await read(link(scope, Date.now() - 7 * 3600000)).expect(404);
    await a.act(id, 'approve', { minutes: 10 });
    await read(token).expect(200, { status: 'PREPARING', readyIn: 10 });
    await a.act(id, 'prepared');
    await read(token).expect(200, { status: 'READY' });
    await a.act(id, 'deliver');
    await read(token).expect(200, { status: 'COMPLETED' });
  });
});
