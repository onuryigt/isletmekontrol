import { Logger } from '@nestjs/common';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import { lookup, resolve4 } from 'node:dns/promises';
import tls from 'node:tls';
import nodemailer from 'nodemailer';

import { readMenuLink } from '../pos/onboarding/link.controller';
import { publicAddress } from '../platform/public-address';
import { fetchTransport } from '../ai/own-key/providers';
import { generatePushKeys, HttpPushSender } from '../mobile-app/web-push';
import { DemoEgressError, installDemoEgressGuard, isDemoEnvironment, removeDemoEgressGuard } from './demo-egress';

// 192.0.2.0/24 belgeler için ayrılmıştır, gerçek bir sunucu değildir.
const OUTSIDE = '192.0.2.10';
const demo = { APP_ENVIRONMENT: 'demo', APP_DATABASE_URL: 'postgresql://u:p@postgres:5432/isletme' };

describe('Deneme kurulumunda dış bağlantı kapısı', () => {
  const connect = net.Socket.prototype.connect;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    removeDemoEgressGuard();
    jest.restoreAllMocks();
  });

  it.each([undefined, '', 'production', 'test', 'staging', 'demo2'])('APP_ENVIRONMENT=%s iken hiçbir şey değişmez', (value) => {
    const before = [net.Socket.prototype.connect, jest.requireActual('node:dns').promises.lookup];
    expect(installDemoEgressGuard({ APP_ENVIRONMENT: value })).toBe(false);
    expect([net.Socket.prototype.connect, jest.requireActual('node:dns').promises.lookup]).toEqual(before);
    expect(net.Socket.prototype.connect).toBe(connect);
  });

  it('demo değerini tanır, kaldırılınca eski hâle döner', () => {
    expect(isDemoEnvironment({ APP_ENVIRONMENT: ' Demo ' })).toBe(true);
    expect(installDemoEgressGuard(demo)).toBe(true);
    expect(installDemoEgressGuard(demo)).toBe(true);
    expect(net.Socket.prototype.connect).not.toBe(connect);
    removeDemoEgressGuard();
    expect(net.Socket.prototype.connect).toBe(connect);
  });

  describe('kapı kuruluyken', () => {
    beforeEach(() => installDemoEgressGuard(demo));
    const failure = (open: () => net.Socket | http.ClientRequest) =>
      new Promise<unknown>((resolve, reject) => {
        const s = open();
        s.once('error', resolve);
        s.once('connect', () => reject(new Error('bağlandı')));
      });

    it.each([
      ['net (seçenek)', () => net.connect({ host: OUTSIDE, port: 443 })],
      ['net (kapı, ad)', () => net.connect(443, 'example.com')],
      ['Socket.connect', () => new net.Socket().connect(25, OUTSIDE)],
      ['özel ağ adresi', () => net.connect({ host: '10.0.0.1', port: 80 })],
      ['IPv6', () => net.connect({ host: '2001:db8::1', port: 80 })],
      ['tls', () => tls.connect({ host: OUTSIDE, port: 443 })],
      ['http', () => http.get({ host: OUTSIDE, path: '/x' })],
      ['https, ajansız', () => https.request({ hostname: OUTSIDE, agent: false, path: '/x' }).end()],
    ])('%s durdurulur', async (_, open) => {
      expect(await failure(open)).toBeInstanceOf(DemoEgressError);
    });

    it('fetch, e-posta, yapay zekâ, tarayıcı bildirimi ve menü bağlantısı durdurulur', async () => {
      const refused = await fetch('https://example.com/').catch((e: Error) => String(e.cause));
      expect(refused).toContain('Deneme kurulumunda dış bağlantı kapalı.');
      const mail = nodemailer.createTransport({ host: OUTSIDE, port: 587 });
      await expect(mail.sendMail({ from: 'a@example.com', to: 'b@example.com', text: 'x' })).rejects.toThrow();
      await expect(fetchTransport({ method: 'GET', url: 'https://api.openai.com/v1/models', headers: {}, timeoutMs: 2000 })).rejects.toThrow('Sağlayıcıya bağlanılamadı');
      const keys = generatePushKeys();
      const push = await new HttpPushSender().send(keys, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: keys.publicKey, auth: 'A'.repeat(22) }, '{}');
      expect(push.ok).toBe(false);
      await expect(readMenuLink('https://menu.example.com/')).rejects.toThrow('Menü okunamadı');
      await expect(publicAddress('smtp.example.com')).rejects.toThrow();
      const hosts = warn.mock.calls.map(([line]) => String(line).split(': ')[1]);
      expect(hosts).toEqual(['example.com', OUTSIDE, 'api.openai.com', 'fcm.googleapis.com', 'menu.example.com', 'smtp.example.com']);
    });

    it('alan adı DNS sunucusuna sorulmaz', async () => {
      await expect(lookup('example.com')).rejects.toBeInstanceOf(DemoEgressError);
      await expect(resolve4('example.com')).rejects.toBeInstanceOf(DemoEgressError);
      await expect(lookup('127.0.0.1')).resolves.toMatchObject({ address: '127.0.0.1' });
    });

    it('kendi makinesine ve veritabanı adına izin verir', async () => {
      const server = http.createServer((_, res) => res.end('tamam')).listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      const { port } = server.address() as AddressInfo;
      try {
        expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('tamam');
        expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('tamam');
      } finally {
        await new Promise((r) => server.close(r));
      }
      // "postgres" burada çözülmez; hata kapıdan değil ad çözümünden gelmeli.
      const error = await failure(() => net.connect({ host: 'postgres', port: 1, lookup: (_h, _o, cb) => cb(Object.assign(new Error('ad yok'), { code: 'ENOTFOUND' }), '', 4) }));
      expect(error).not.toBeInstanceOf(DemoEgressError);
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
