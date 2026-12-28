import 'reflect-metadata';
import https from 'node:https';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { fetchMenu, readMenuLink, readPage } from './link.controller';
import { menuSheets } from './link-images';

const html = (body: string) => ({ type: 'text/html; charset=utf-8', body: Buffer.from(body) });
const picture = (width: number, height: number, svg = '') => sharp({ create: { width, height, channels: 3, background: '#f4efe6' } })
  .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svg}</svg>`) }]).png().toBuffer();
const sizeOf = async (url: string) => {
  const m = await sharp(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')).metadata();
  return [m.width, m.height];
};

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
    const get = jest.fn().mockResolvedValue(html('<h1>Pide &amp; Lahmacun</h1><p>Pide&nbsp;120 ₺</p><script>secret</script><span hidden>0500</span>'));
    const data = await readMenuLink('https://menu.example/qr?a=1#x', dns, get);
    expect(data).toEqual({ text: 'Pide & Lahmacun\nPide 120 ₺', images: [], labels: [], missing: 0 });
    expect(dns).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({
      hostname: '1.1.1.1', servername: 'menu.example', rejectUnauthorized: true, agent: false, path: '/qr?a=1',
      headers: expect.objectContaining({ Host: 'menu.example' }),
    }), expect.any(Number));
  });

  it('DNS süresi dolduktan sonra bağlantı açmaz', async () => {
    jest.useFakeTimers();
    const get = jest.fn();
    const result = readMenuLink('https://menu.example', () => new Promise(resolve => setTimeout(() => resolve(['1.1.1.1']), 10500)), get);
    const assertion = expect(result).rejects.toThrow('HTTPS');
    await jest.advanceTimersByTimeAsync(11000);
    await assertion;
    expect(get).not.toHaveBeenCalled();
  });

  const answer = (statusCode: number, headers: Record<string, string>, body: Buffer) => jest.spyOn(https, 'get')
    .mockImplementation(((_options: unknown, cb: (response: PassThrough) => void) => {
      const res = Object.assign(new PassThrough(), { statusCode, headers, complete: true });
      cb(res);
      res.end(body);
      return new PassThrough();
    }) as unknown as typeof https.get);

  it('aşırı boyut, açılınca büyüyen yanıt ve başka dosya türü engellenir', async () => {
    answer(200, { 'content-type': 'text/html' }, Buffer.alloc(1001));
    await expect(fetchMenu({}, 1000)).rejects.toThrow('okunamadı');
    answer(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }, gzipSync(Buffer.alloc(50_000)));
    await expect(fetchMenu({}, 1000)).rejects.toThrow('okunamadı');
    answer(200, { 'content-type': 'application/pdf' }, Buffer.alloc(10));
    await expect(fetchMenu({}, 1000)).rejects.toThrow('okunamadı');
    answer(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }, gzipSync('<p>Pide</p>'));
    await expect(fetchMenu({}, 1000)).resolves.toMatchObject({ body: Buffer.from('<p>Pide</p>') });
  });

  it('kısa bağlantının yönlendirmesi izlenir, her adım yeniden denetlenir', async () => {
    const hop = (location: string) => ({ type: '', body: Buffer.alloc(0), location });
    const dns = jest.fn(async (host: string) => [host === 'ic.example' ? '10.0.0.5' : '1.1.1.1']);
    const get = jest.fn().mockResolvedValueOnce(hop('https://menu.example/manisa')).mockResolvedValueOnce(html('<p>Pide 120 ₺</p>'));
    await expect(readMenuLink('https://qr.example/x', dns, get)).resolves.toMatchObject({ text: 'Pide 120 ₺' });
    expect(dns.mock.calls.map(([host]) => host)).toEqual(['qr.example', 'menu.example']);
    for (const target of ['http://menu.example/', 'https://169.254.169.254/', 'https://ic.example/', 'https://menu.example:8443/']) {
      const once = jest.fn().mockResolvedValue(hop(target));
      await expect(readMenuLink('https://qr.example/x', dns, once)).rejects.toThrow('okunamadı');
      expect(once).toHaveBeenCalledTimes(1);
    }
    const loop = jest.fn().mockResolvedValue(hop('/x'));
    await expect(readMenuLink('https://qr.example/x', dns, loop)).rejects.toThrow('okunamadı');
    expect(loop).toHaveBeenCalledTimes(5);
  });

  const wix = 'https://static.wixstatic.com/media/';
  // Onur'un denediği Wix sayfasının yapısı: menü görselde, yazıda yalnız başlık ve telefon var.
  const wixPage = `<h2>Pizzalar</h2><p>Tel 0236 000 00 00</p>
    <img width="120" height="120" src="${wix}1_logo~mv2.png/v1/fill/w_120,h_120,al_c/1.png">
    <img alt="Genel Menü-01.png" src="${wix}1_a~mv2.png/v1/crop/x_0,y_21,w_1080,h_1080/fill/w_49,h_49,al_c,q_85,blur_2,enc_avif/Genel%20Men%C3%BC-01.png">
    <img alt="Genel Menü-02.png" src="${wix}1_b~mv2.png/v1/crop/x_0,y_21,w_1080,h_1080/fill/w_429,h_429,al_c/b.png">
    <img src="${wix}1_b~mv2.png/v1/fill/w_300,h_300/b.png"><img src="data:image/gif;base64,AA">
    <img src="/bos.gif" data-src="https://cdn.example/uzun.png"><div style="background-image:url('http://cdn.example/x.png')"></div>`;

  it('menüsü görsel olan sayfada yazı yerine görsellerin özgün adresleri alınır', () => {
    expect(readPage(wixPage, 'https://menu.example/manisa')).toEqual({
      text: '', images: [wix + '1_a~mv2.png', wix + '1_b~mv2.png', 'https://cdn.example/uzun.png'].map(url => ({ url, label: '' })),
    });
    expect(readPage('<img src="/a.jpg"><p>Pide 120 ₺</p><p>Ayran 30 ₺</p><p>Çay 20 ₺</p>', 'https://m.example')).toMatchObject({ images: [], text: expect.stringContaining('Ayran') });
    expect(readPage('<img srcset="/a,w_1.jpg 300w, /a,w_2.jpg 1200w" src="/a.jpg">', 'https://m.example').images).toEqual([{ url: 'https://m.example/a,w_2.jpg', label: '' }]);
  });

  it('kapalı kategori sekmeleri de okunur, başka gizli yazı okunmaz', () => {
    const tabs = (inner: string[]) => inner.map((x, i) => `<button id="t${i}"><span>Bölüm</span> ${i}</button><div role="tabpanel" aria-labelledby="t${i}" aria-hidden="${i > 0}">${x}</div>`).join('');
    expect(readPage(tabs(['<img src="/pizza.png">', '<img src="/tatli.png">']), 'https://m.example').images)
      .toEqual([{ url: 'https://m.example/pizza.png', label: 'Bölüm 0' }, { url: 'https://m.example/tatli.png', label: 'Bölüm 1' }]);
    expect(readPage(tabs(['Pide 120 ₺', 'Ayran 30 ₺']) + '<p aria-hidden="true">Gizli 5 ₺</p>', 'https://m.example').text).toBe('Bölüm 0\nPide 120 ₺ Bölüm 1\nAyran 30 ₺');
  });

  it('görseller indirilir, inmeyen sayılır ve iç ağ adresine gidilmez', async () => {
    const png = await picture(1080, 1080, '<text x="50" y="200" font-size="80">Pizza 470</text>');
    const dns = jest.fn(async (host: string) => [host === 'cdn.example' ? '192.168.1.5' : '1.1.1.1']);
    const get = jest.fn(async (o: { servername?: string }) => o.servername === 'menu.example' ? html(wixPage) : { type: 'image/png', body: png });
    const result = await readMenuLink('https://menu.example/manisa', dns, get as never);
    expect(result).toMatchObject({ text: '', missing: 1 });
    // İki kare görsel tek sayfada alt alta.
    expect(result.images).toHaveLength(1);
    expect(await sizeOf(result.images[0])).toEqual([1080, 2160]);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('uzun şerit yazının ortasından değil boşluktan bölünür', async () => {
    const line = (y: number) => `<rect x="60" y="${y}" width="900" height="60" fill="#222"/>`;
    const lines = Array.from({ length: 26 }, (_, i) => 40 + i * 200);
    const { images, missing } = await menuSheets([{ label: '', bytes: await picture(1080, 5291, lines.map(line).join('')) }]);
    expect(missing).toBe(0);
    const heights = (await Promise.all(images.map(sizeOf))).map(([, h]) => h!);
    expect(heights.reduce((a, b) => a + b, 0)).toBe(5291);
    let y = 0;
    for (const h of heights) {
      expect(h).toBeLessThanOrEqual(2160);
      y += h;
      expect(lines.some(top => y > top && y < top + 60)).toBe(false);
    }
  });

  it('saydam zemindeki açık renk yazı okunur kalır, bozuk dosya atlanır', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect x="50" y="50" width="300" height="60" fill="#fff"/></svg>');
    const { images, missing } = await menuSheets([{ label: '', bytes: await sharp(svg).png().toBuffer() }, { label: '', bytes: Buffer.from('bozuk') }]);
    expect(missing).toBe(1);
    const { channels } = await sharp(Buffer.from(images[0].split(',')[1], 'base64')).stats();
    expect(channels[0].max - channels[0].min).toBeGreaterThan(150);
  });

  it('boş SPA veya eksik aktarılacak kadar uzun menüyü reddeder', () => {
    expect(() => readPage('<title>Menü 123</title><div id="root"></div><script>3</script>', 'https://m.example')).toThrow('ürün');
    expect(() => readPage('<p>' + 'Pide 120 '.repeat(4000) + '</p>', 'https://m.example')).toThrow('çok uzun');
  });
});
