import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';

import { PROXY_IDLE_MS } from '../src/common/keep-alive';
import { createTestApp } from './helpers';

jest.setTimeout(120000);

describe('sunucu bağlantı süreleri', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => app?.close());

  it('açılan uygulama boştaki bağlantıyı vekilden uzun tutar', () => {
    const server = app.getHttpServer() as Server;
    expect(server.keepAliveTimeout).toBeGreaterThan(PROXY_IDLE_MS);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });
});
