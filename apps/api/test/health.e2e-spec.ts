/** Sağlık uçları: girişsiz, hesap başlığısız çalışır. */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { createTestApp } from './helpers';

describe('Sağlık kontrolü', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(() => app.close());

  it('GET /health giriş istemez', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /health/ready gerçek veritabanına sorar', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'ok' });
  });
});
