import { HttpException } from '@nestjs/common';
import sharp from 'sharp';

import { MobileFilesController } from './mobile-app.controller';
import { encodeMobileImage } from './mobile-files';

const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#b5651d' }, limitInputPixels: false });
const result = (data: Buffer) => encodeMobileImage(data).then(
  (r) => ({ status: 200, code: null, width: r.width }),
  (e: HttpException) => ({ status: e.getStatus(), code: (e.getResponse() as { code?: string }).code ?? null, width: 0 }),
);

describe('uygulama görselinin çözülmesi', () => {
  it('görseller tek sırada çözülür; sıra uzayınca beklemeden 503 BUSY döner, sonra yeniden açılır', async () => {
    const photo = await flat(3000, 2000).jpeg().toBuffer();
    const all = await Promise.all(Array.from({ length: 12 }, () => result(photo)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(5);
    expect(all.filter((r) => r.status === 503 && r.code === 'BUSY')).toHaveLength(7);
    expect(await result(photo)).toMatchObject({ status: 200, width: 1920 });
  });

  it('büyük fotoğraf çözülmeden reddedilir; aşamalı ve geçmeli dosyanın sınırı daha düşüktür', async () => {
    const tooLarge = { status: 400, code: 'IMAGE_PIXELS', width: 0 };
    expect(await result(await flat(5000, 4000).jpeg().toBuffer())).toMatchObject({ status: 200 });
    expect(await result(await flat(5100, 5000).jpeg().toBuffer())).toEqual(tooLarge);
    expect(await result(await flat(4000, 3000).jpeg({ progressive: true }).toBuffer())).toMatchObject({ status: 200 });
    expect(await result(await flat(5000, 4000).jpeg({ progressive: true }).toBuffer())).toEqual(tooLarge);
    expect(await result(await flat(5000, 4000).png({ progressive: true }).toBuffer())).toEqual(tooLarge);
  });

  it('arka arkaya büyük fotoğraf bu sürecin belleğini büyütmez', async () => {
    const noise = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 20 } } }).jpeg({ progressive: true, chromaSubsampling: '4:4:4' }).toBuffer();
    const before = process.memoryUsage().rss;
    for (let i = 0; i < 6; i++) expect(await result(noise)).toMatchObject({ status: 200 });
    expect((process.memoryUsage().rss - before) / 1048576).toBeLessThan(80);
  }, 60_000);

  it('herkese açık dosya ucunun istek sınırı vardır', () => {
    expect(Reflect.getMetadata('rateLimit:rules', MobileFilesController)).toEqual([expect.objectContaining({ by: ['ip'], limit: 1200, windowSec: 60 })]);
  });
});
