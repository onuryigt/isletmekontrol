import { expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import type { PosApi } from './posApi';
import { printRequest } from './printRequest';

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
