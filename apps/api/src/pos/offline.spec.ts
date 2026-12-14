import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { replayError } from './offline.service';
import { clientTime, CLIENT_CLOCK_SKEW_MS } from './tickets.service';

describe('POS-10a cihaz saati', () => {
  const now = Date.parse('2026-12-13T10:00:00.000Z');
  it('yok ya da bozuksa null; geçmiş ve 5 dk içindeki ileri saat aynen; daha ilerisi sunucu saatine çekilir', () => {
    expect(clientTime(undefined, now)).toBeNull();
    expect(clientTime('olmaz', now)).toBeNull();
    expect(clientTime('2026-12-13T09:00:00.000Z', now)?.toISOString()).toBe('2026-12-13T09:00:00.000Z');
    expect(clientTime(new Date(now + CLIENT_CLOCK_SKEW_MS).toISOString(), now)?.getTime()).toBe(now + CLIENT_CLOCK_SKEW_MS);
    expect(clientTime(new Date(now + CLIENT_CLOCK_SKEW_MS + 1).toISOString(), now)?.getTime()).toBe(now);
  });
});

describe('POS-10a yeniden oynatma hatası', () => {
  it('kod, ileti ve ek alanlar (details) ayrılır', () => {
    const e = new ConflictException({ statusCode: 409, code: 'TICKET_VERSION', message: 'Adisyon değişti.', ticket: { id: 'x', version: 3 } });
    expect(replayError(e)).toEqual({ status: 409, code: 'TICKET_VERSION', message: 'Adisyon değişti.', details: { ticket: { id: 'x', version: 3 } } });
  });
  it('kodsuz ve ek alansız hata; doğrulama iletisi listesi birleşir', () => {
    expect(replayError(new NotFoundException('Adisyon bulunamadı.'))).toEqual({ status: 404, message: 'Adisyon bulunamadı.' });
    expect(replayError(new BadRequestException(['a olmalı', 'b olmalı']))).toEqual({ status: 400, message: 'a olmalı b olmalı' });
  });
});
