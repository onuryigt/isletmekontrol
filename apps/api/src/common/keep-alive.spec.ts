import { readFileSync } from 'node:fs';
import { Agent, createServer, get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { KEEP_ALIVE_MS, keepConnections, PROXY_IDLE_MS } from './keep-alive';

describe('boştaki bağlantının süresi', () => {
  let server: Server;
  let agent: Agent;
  beforeEach(() => { agent = new Agent({ keepAlive: true }); });
  afterEach(() => { agent.destroy(); server.closeAllConnections(); server.close(); });
  const ask = () => new Promise<string>((done, fail) => {
    get({ port: (server.address() as AddressInfo).port, agent }, (res) => { let body = ''; res.on('data', (c) => (body += c)).on('end', () => done(body)); }).on('error', fail);
  });
  const listen = () => new Promise<void>((done) => server.listen(0, '127.0.0.1', done));

  it('bağlantıyı önce vekil bırakır: API vekilin süresinden uzun, başlık süresi ondan da uzun bekler', () => {
    server = keepConnections(createServer());
    expect(server.keepAliveTimeout).toBe(KEEP_ALIVE_MS);
    expect(server.keepAliveTimeout).toBeGreaterThan(PROXY_IDLE_MS);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
    expect(server.requestTimeout).toBeGreaterThanOrEqual(server.headersTimeout);
  });

  it('vekil ayarında süre değişirse bu sınır da değişmeli', () => {
    // Caddyfile süreyi yazmaz; Caddy'nin varsayılanı 2 dakikadır.
    const config = readFileSync(join(__dirname, '../../../../deploy/Caddyfile'), 'utf8').replace(/^\s*#.*$/gm, '');
    expect(config).toContain('reverse_proxy api:3000');
    expect(config).not.toMatch(/keepalive|transport/);
    expect(PROXY_IDLE_MS).toBe(120_000);
  });

  it('kapanışta süren istek yanıtlanır, bağlantı bekletilmeden kapanır', async () => {
    server = keepConnections(createServer((_req, res) => setTimeout(() => res.end('tamam'), 200)));
    await listen();
    const answer = ask();
    await new Promise((done) => server.once('request', done));
    const started = Date.now();
    const closed = new Promise<void>((done) => server.close(() => done()));
    expect(await answer).toBe('tamam');
    await closed;
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});
