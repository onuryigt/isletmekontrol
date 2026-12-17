import 'reflect-metadata';
import https from 'node:https';
import { PassThrough } from 'node:stream';
import { fetchMenuHtml, menuText, readMenuLink } from './link.controller';

describe('Genel menü bağlantısı', () => {
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  it.each(['http://menu.example', 'https://user:pw@menu.example', 'https://menu.example:444/',
    'https://127.1', 'https://[::1]', 'https://0xa9fea9fe', 'https://m.local', 'file:///tmp/menu'])(
    '%s için sorgu yapılmaz', async url => {
      const dns = jest.fn();
      await expect(readMenuLink(url, dns)).rejects.toThrow('HTTPS');
      expect(dns).not.toHaveBeenCalled();
    });

  it.each(['127.0.0.1', '10.0.1.2', '100.64.0.1', '169.254.169.254', '192.168.9.1', '172.31.0.1',
    '192.0.2.3', '168.63.129.16', '224.0.0.2', '::1', 'not-ip'])('özel veya ayrılmış adres %s', async address => {
    const fetch = jest.fn();
    await expect(readMenuLink('https://menu.example', async () => ['1.1.1.1', address], fetch)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('tek DNS yanıtını sabitler ve TLS ile alan adını doğrular', async () => {
    const dns = jest.fn().mockResolvedValueOnce(['1.1.1.1']).mockResolvedValueOnce(['127.0.0.1']);
    const get = jest.fn().mockResolvedValue('<h1>Pide &amp; Lahmacun</h1><p>Pide&nbsp;120 ₺</p><script>secret</script><span hidden>0500</span>');
    const data = await readMenuLink('https://menu.example/qr?a=1#x', dns, get);
    expect(data).toEqual({ text: 'Pide & Lahmacun\nPide 120 ₺' });
    expect(dns).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({
      hostname: '1.1.1.1', servername: 'menu.example', rejectUnauthorized: true, agent: false, path: '/qr?a=1',
      headers: { Host: 'menu.example', Accept: 'text/html', 'Accept-Encoding': 'identity' },
    }));
  });

  it('DNS süresi dolduktan sonra bağlantı açmaz', async () => {
    jest.useFakeTimers();
    const get = jest.fn();
    const result = readMenuLink('https://menu.example', () => new Promise(resolve => setTimeout(() => resolve(['1.1.1.1']), 6500)), get);
    const assertion = expect(result).rejects.toThrow('HTTPS');
    await jest.advanceTimersByTimeAsync(7000);
    await assertion;
    expect(get).not.toHaveBeenCalled();
  });

  it.each([[302, 0], [200, 524289]])('yönlendirme veya aşırı boyut engellenir %s %s', async (statusCode, size) => {
    const res = Object.assign(new PassThrough(), { statusCode, headers: { 'content-type': 'text/html' }, complete: true });
    const get = jest.spyOn(https, 'get').mockImplementation(((_options: unknown, cb: (response: typeof res) => void) => {
      cb(res);
      res.end(Buffer.alloc(size));
      return new PassThrough();
    }) as unknown as typeof https.get);
    await expect(fetchMenuHtml({})).rejects.toThrow();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('boş SPA veya eksik aktarılacak kadar uzun menüyü reddeder', () => {
    expect(() => menuText('<title>Menü 123</title><div id="root"></div><script>3</script>')).toThrow('ürün');
    expect(() => menuText('<p>' + 'Pide 120 '.repeat(4000) + '</p>')).toThrow('çok uzun');
  });
});
