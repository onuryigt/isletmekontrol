import { additionalLocales, additionalText, isAdditionalLocale } from './terminalAdditional';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { createPosApi, type PosApi } from './posApi';
import { printRequest } from './printRequest';
import { POS_LANGUAGES } from '../../lib/posFloor';
import { translate } from './terminalWords';
import source from './printRequest.ts?raw';

function attempt(error: Error, lookup: () => Promise<unknown>) {
  const kitchenPost = vi.fn().mockRejectedValue(error);
  const kitchenGet = vi.fn(lookup);
  const result = printRequest({ kitchenPost, kitchenGet } as unknown as PosApi,
    { kind: 'REPRINT_BILL', clientRequestId: 'abc-123' }, tr => tr, 'Sırada');
  return { kitchenPost, kitchenGet, result };
}

it.each([new TypeError('lost'), new ApiError(408, 'timeout'), new ApiError(502, 'gateway')])(
  'baskı yanıtı kaybolursa aynı isteğin durumunu okur, yeniden bastırmaz %s', async error => {
    const { kitchenPost, kitchenGet, result } = attempt(error, async () => ({ status: 'PRINTED' }));
    await expect(result).resolves.toBe('Fiş basıldı.');
    expect(kitchenGet).toHaveBeenCalledExactlyOnceWith('print/requests/abc-123');
    expect(kitchenPost).toHaveBeenCalledOnce();
  },
);

it('durum henüz bulunamadıysa ikinci bir baskı göndermez', async () => {
  const { kitchenPost, kitchenGet, result } = attempt(new ApiError(0, 'lost'), async () => { throw new ApiError(404, 'not found'); });
  await expect(result).rejects.toThrow('Teslim belirsiz. Çıktıyı kontrol edin.');
  expect(kitchenGet).toHaveBeenCalledOnce();
  expect(kitchenPost).toHaveBeenCalledOnce();
});

it('yetki reddinde sorgu yapmaz ve asıl uyarıyı korur', async () => {
  const forbidden = new ApiError(403, 'Yetkiniz yok.');
  const { kitchenGet, result } = attempt(forbidden, async () => ({}));
  await expect(result).rejects.toBe(forbidden);
  expect(kitchenGet).not.toHaveBeenCalled();
});

it.each(['', '{"status":"PRINT', '{}', '{"clientRequestId":"başka","status":"PRINTED"}'])(
  'başarılı HTTP yanıtı eksik veya farklı isteğe aitse doğru fişi bir kez sorgular: %s', async text => {
    const calls: string[] = [];
    const api = createPosApi({
      getDeviceToken: () => null, getSessionToken: () => null,
      fetchImpl: async (url, init) => {
        calls.push(init?.method + ' ' + String(url).split('/pos/').pop());
        return init?.method === 'POST' ? new Response(text)
          : Response.json({ clientRequestId: 'fis-1', status: 'PENDING', noBridge: false });
      },
    });
    await expect(printRequest(api, { kind: 'REPRINT_BILL', clientRequestId: 'fis-1' }, tr => tr, 'Sırada')).resolves.toBe('Sırada');
    expect(calls).toEqual(['POST print/requests', 'GET print/requests/fis-1']);
  },
);

it('sorgu da başka fişe aitse başarı göstermez', async () => {
  const { result, kitchenPost, kitchenGet } = attempt(new ApiError(502, 'gateway'), async () => ({
    status: 'PRINTED', clientRequestId: 'başka',
  }));
  await expect(result).rejects.toThrow('Teslim belirsiz. Çıktıyı kontrol edin.');
  expect(kitchenPost).toHaveBeenCalledOnce();
  expect(kitchenGet).toHaveBeenCalledOnce();
});

it.each([
  [{ clientRequestId: 'fis-2', status: 'PRINTED' }, 'Fiş basıldı.'],
  [{ noBridge: false, error: null }, 'Sırada'],
] as const)('geçerli yanıtta ikinci bağlantı gerekmez: %j', async (reply, expected) => {
  const kitchenPost = vi.fn().mockResolvedValue(reply);
  const kitchenGet = vi.fn();
  await expect(printRequest({ kitchenPost, kitchenGet } as unknown as PosApi,
    { kind: 'REPRINT_BILL', clientRequestId: 'fis-2' }, tr => tr, 'Sırada')).resolves.toBe(expected);
  expect(kitchenGet).not.toHaveBeenCalled();
  expect(kitchenPost).toHaveBeenCalledOnce();
});

it.each([
  ['PRINTED', [{ status: 'PRINTED' }, { status: 'CANCELLED' }]],
  ['FAILED', [{ status: 'FAILED', errorCode: 'PAPER_OUT' }, { status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN' }]],
  ['FAILED', [{ status: 'PRINTED' }, { status: 'FAILED' }]],
  ['PRINTED', []],
  ['PRINTED', [{ status: 'PENDING' }]],
] as const)('mutfak işlerinin hepsi doğrulanmadan tek sonuçla yönlendirmez: %s %j', async (status, jobs) => {
  const kitchenPost = vi.fn().mockResolvedValue({ status, jobs });
  await expect(printRequest({ kitchenPost } as unknown as PosApi,
    { kind: 'REPRINT_KITCHEN', clientRequestId: 'mutfak-1' }, tr => tr, 'Sırada'))
    .rejects.toThrow('Teslim belirsiz. Çıktıyı kontrol edin.');
  expect(kitchenPost).toHaveBeenCalledOnce();
});

it('otomatik tekrar bekleyen fişi kesin hata olarak göstermez', async () => {
  const { result, kitchenPost } = attempt(new ApiError(502, 'gateway'), async () => ({
    status: 'FAILED', errorCode: 'PAPER_OUT', jobs: [{ status: 'FAILED', retrying: true }],
  }));
  await expect(result).rejects.toThrow('Yeniden baskı otomatik denenecek. Tekrar göndermeyin.');
  expect(kitchenPost).toHaveBeenCalledOnce();
});

it.each([
  ['PRINTED', 'PRINTED', 'Baskı tamamlandı.'],
  ['PENDING', 'PRINTED', 'Sırada'],
  ['DISPATCHED', 'PRINTED', 'Yazıcıya gönderildi.'],
])('birden fazla yazıcıda kalan işin durumunu korur: %s ve %s', async (status, other, expected) => {
  const kitchenPost = vi.fn().mockResolvedValue({ status, jobs: [{ status }, { status: other }] });
  await expect(printRequest({ kitchenPost } as unknown as PosApi,
    { kind: 'REPRINT_KITCHEN', clientRequestId: 'mutfak-2' }, tr => tr, 'Sırada')).resolves.toBe(expected);
  expect(kitchenPost).toHaveBeenCalledOnce();
});

it.each([...POS_LANGUAGES, ...additionalLocales])('baskı uyarıları ve başarı mesajları eksiksiz ve ayırt edilebilir (%s)', language => {
  const labels = [...source.matchAll(/\btr\('([^']+)',\s*'([^']+)'\)/g)];
  expect(labels.length).toBeGreaterThanOrEqual(9);
  const translated = labels.map(([, tr, en]) => {
    const text = translate(language, tr, en);
    if (isAdditionalLocale(language)) expect(additionalText(language, en)).toBe(text);
    expect(text.trim()).not.toBe('');
    if (language !== 'tr') expect(text).not.toBe(tr);
    return text;
  });
  expect(new Set(translated).size).toBe(labels.length);
});
