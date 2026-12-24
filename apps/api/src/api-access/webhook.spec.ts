import type { SaleStatus, SaleType } from '@prisma/client';
import { createHmac } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { ApiData, keyPrefixFor } from './api-key.guard';
import { DataApiController } from './v1.controller';
import { saleEventOf } from './webhook-events';
import { signatureHeader, type Target, WebhookTransport, webhookUrl } from './webhook-transport';

const sale = (status: SaleStatus, type: SaleType = 'SALE') => ({ status, type });

describe('dış olay: hangi satış yazımı haberdir', () => {
  // Aynı içerikle yeniden yazım ve hiç duyurulmamış adisyonun iptali kayda bakılarak elenir: test/dis-olay-denetim.e2e-spec.ts.
  it.each([
    ['yeni kapanmış fiş', null, sale('COMPLETED'), 'sale.completed'],
    ['açık adisyon', null, sale('OPEN'), null],
    ['açık adisyon değişti', 'OPEN', sale('OPEN'), null],
    ['adisyon kapandı', 'OPEN', sale('COMPLETED'), 'sale.completed'],
    ['açıkken iptal', 'OPEN', sale('CANCELLED'), 'sale.cancelled'],
    ['ilk kez iptal olarak geldi', null, sale('CANCELLED'), null],
    ['kapandıktan sonra iptal', 'COMPLETED', sale('CANCELLED'), 'sale.cancelled'],
    ['iptal yeniden gönderildi', 'CANCELLED', sale('CANCELLED'), null],
    ['iptal edilen fiş yeniden tamamlandı', 'CANCELLED', sale('COMPLETED'), 'sale.completed'],
    ['iade', null, sale('COMPLETED', 'RETURN'), 'sale.refunded'],
    ['kapalı fiş yeniden yazıldı', 'COMPLETED', sale('COMPLETED'), 'sale.updated'],
    ['kapalı fiş yeniden açıldı', 'COMPLETED', sale('OPEN'), 'sale.updated'],
  ] as const)('%s', (_, before, after, event) => expect(saleEventOf(before, after)).toBe(event));
});

describe('dış olay: adres', () => {
  it.each([
    'http://ornek.com/k', 'https://127.0.0.1/k', 'https://2130706433/k', 'https://0x7f.1/k', 'https://[::1]/k', 'https://10.0.0.5/k', 'https://169.254.169.254/latest',
    'https://localhost/k', 'https://postgres/k', 'https://kasa.local/k', 'https://api.internal/k', 'https://ad:parola@ornek.com/k', 'https://ornek.com:5432/k', 'https://ornek.com/k#a', 'ornek.com', 'file:///etc/passwd',
  ])('%s kaydedilmez', (url) => expect(() => webhookUrl(url)).toThrow());
  it('herkese açık HTTPS adresi kaydedilir', () => {
    expect(webhookUrl(' https://Kancalar.Ornek.com/roof?a=1 ')).toBe('https://kancalar.ornek.com/roof?a=1');
    expect(webhookUrl('https://ornek.com:8443/k')).toBe('https://ornek.com:8443/k');
  });

  it.each(['127.0.0.1', '10.1.2.3', '192.168.1.10', '169.254.169.254', '100.64.0.1'])('adı %s adresine çözülen alıcıya bağlanılmaz', async (address) => {
    const lookup = jest.spyOn(dns.promises, 'lookup').mockResolvedValue([{ address, family: 4 }] as never);
    const request = jest.spyOn(http, 'request');
    const r = await new WebhookTransport().post('https://kanca.ornek.com/k', '{}', {});
    expect(r).toMatchObject({ ok: false, status: null, error: 'ADDRESS' });
    expect(request).not.toHaveBeenCalled();
    lookup.mockRestore();
    request.mockRestore();
  });

  it('deneme kurulumunda ad bile çözülmez', async () => {
    const lookup = jest.spyOn(dns.promises, 'lookup');
    const before = process.env.APP_ENVIRONMENT;
    process.env.APP_ENVIRONMENT = 'demo';
    try {
      expect(await new WebhookTransport().post('https://kanca.ornek.com/k', '{}', {})).toMatchObject({ ok: false, error: 'OUTBOUND_CLOSED' });
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      if (before === undefined) delete process.env.APP_ENVIRONMENT;
      else process.env.APP_ENVIRONMENT = before;
      lookup.mockRestore();
    }
  });
});

describe('dış olay: gönderim', () => {
  let server: http.Server;
  let hits: string[];
  let answer: (res: http.ServerResponse) => void;
  class Local extends WebhookTransport {
    protected async target(): Promise<Target> {
      return { address: '127.0.0.1', family: 4, port: (server.address() as AddressInfo).port, secure: false };
    }
  }
  beforeAll((done) => {
    server = http.createServer((req, res) => { hits.push(`${req.headers.host}${req.url}`); answer(res); });
    server.listen(0, '127.0.0.1', done);
  });
  afterAll((done) => { server.closeAllConnections(); server.close(() => done()); });
  beforeEach(() => { hits = []; });
  const post = () => new Local().post('https://kanca.ornek.com/k?a=1', '{}', {});

  it('2xx kabul, diğer durumlar ret', async () => {
    answer = (res) => res.writeHead(204).end();
    expect(await post()).toMatchObject({ ok: true, status: 204, error: null });
    answer = (res) => res.writeHead(500).end();
    expect(await post()).toMatchObject({ ok: false, status: 500, error: 'HTTP_STATUS' });
  });

  it('iç ağa yönlendirme izlenmez', async () => {
    answer = (res) => res.writeHead(307, { Location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/ic` }).end();
    expect(await post()).toMatchObject({ ok: false, status: 307, error: 'REDIRECT' });
    expect(hits).toEqual(['kanca.ornek.com/k?a=1']);
  });

  it('bağlantıyı kapatan alıcı hata olarak döner', async () => {
    answer = (res) => { res.socket!.destroy(); };
    expect(await post()).toMatchObject({ ok: false, status: null, error: 'CONNECTION' });
  });
});

it('imza: süreyle gövde birlikte imzalanır, geçiş süresinde iki özet vardır', () => {
  const at = new Date('2027-03-01T10:00:00Z');
  const t = at.getTime() / 1000;
  const mac = (s: string) => createHmac('sha256', s).update(`${t}.{"a":1}`).digest('hex');
  expect(signatureHeader(['yeni', 'eski'], '{"a":1}', at)).toBe(`t=${t},v1=${mac('yeni')},v1=${mac('eski')}`);
});

describe('veri grubu', () => {
  it('grubu ayrı verilen anahtarın başı eski sunucunun tanımadığı başlıktır', () => {
    expect([keyPrefixFor('READ', false), keyPrefixFor('READ', true), keyPrefixFor('POS_READ', false)]).toEqual(['ika_', 'ikr_', 'ikpos_']);
  });
  it('her /v1 ucu veri grubuyla işaretli', () => {
    const probe = () => undefined;
    ApiData('ANY')(probe);
    const [key] = Reflect.getMetadataKeys(probe);
    const names = Object.getOwnPropertyNames(DataApiController.prototype).filter((n) => n !== 'constructor');
    const groups = Object.fromEntries(names.map((n) => [n, Reflect.getMetadata(key, (DataApiController.prototype as unknown as Record<string, object>)[n])]));
    expect(groups).toEqual({ me: 'ANY', branches: 'ANY', staff: 'STAFF', shifts: 'STAFF', attendance: 'STAFF', salesSummary: 'SALES', receipts: 'SALES', stockLevels: 'STOCK', writeSales: 'SALES' });
  });
});
