import { describe, expect, it, vi } from 'vitest';

import { ApiError, createApi } from '../api/client';
import { createSafePost } from './safePost';

const lost = () => new ApiError(0, 'Sunucuya ulaşılamadı.');
const post = (...answers: (Error | object)[]) => {
  const fn = vi.fn();
  for (const a of answers) if (a instanceof Error) fn.mockRejectedValueOnce(a); else fn.mockResolvedValueOnce(a);
  return { api: { post: fn } as never, ids: () => fn.mock.calls.map((c) => (c[1] as { clientRequestId: string }).clientRequestId), fn };
};
const A = { amount: 100 };
const B = { amount: 200 };

describe('form başına istek kimliği', () => {
  it.each([[0], [408], [500], [502], [504]])('yanıt kaybolunca (%s) aynı kimlik gider, kişiye açık ileti gösterilir', async (status) => {
    const p = post(new ApiError(status, 'Sorun.', undefined, { x: 1 }), { id: 'k' });
    const safe = createSafePost();
    await expect(safe.post(p.api, '/a', A)).rejects.toMatchObject({ status, message: expect.stringMatching(/^Sorun\. Kayıt yapılmış olabilir\..*ikinci kayıt açılmaz/), details: { x: 1 } });
    expect(safe.uncertain()).toBe(true);
    await expect(safe.post(p.api, '/a', A)).resolves.toEqual({ id: 'k' });
    expect(safe.uncertain()).toBe(false);
    expect(p.ids()[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.ids()[1]).toBe(p.ids()[0]);
    expect(p.fn.mock.calls[0][1]).toEqual({ ...A, clientRequestId: p.ids()[0] });
  });

  it('yarım kalan yanıt da belirsizdir', async () => {
    const p = post(new SyntaxError('JSON'), {});
    const safe = createSafePost();
    await expect(safe.post(p.api, '/a', A)).rejects.toMatchObject({ status: 0, message: expect.stringContaining('Kayıt yapılmış olabilir') });
    await safe.post(p.api, '/a', A);
    expect(p.ids()[1]).toBe(p.ids()[0]);
  });

  it('kesin ret: aynı içerik aynı kimlik, değişen içerik yeni kimlik; sunucunun iletisi olduğu gibi', async () => {
    const no = new ApiError(409, 'Gün kapalı.', 'DAY_CLOSED');
    const p = post(no, no, {});
    const safe = createSafePost();
    await expect(safe.post(p.api, '/a', A)).rejects.toBe(no);
    await expect(safe.post(p.api, '/a', A)).rejects.toBe(no);
    await safe.post(p.api, '/a', B);
    const [x, y, z] = p.ids();
    expect(y).toBe(x);
    expect(z).not.toBe(x);
  });

  it('yanıt kaybolduktan sonra içerik değişse de, araya ret girse de kimlik korunur; 409 sonrası yeni kimlik', async () => {
    const p = post(lost(), new ApiError(403, 'Yetki yok.'), new ApiError(409, 'x', 'REQUEST_ID_REUSED'), {});
    const safe = createSafePost();
    await expect(safe.post(p.api, '/a', A)).rejects.toThrow();
    await expect(safe.post(p.api, '/a', B)).rejects.toThrow('Yetki yok.');
    await expect(safe.post(p.api, '/a', B)).rejects.toMatchObject({ code: 'REQUEST_ID_REUSED', message: expect.stringContaining('ilk hali daha önce kaydedilmiş') });
    await safe.post(p.api, '/a', B);
    const [a, b, c, d] = p.ids();
    expect([b, c]).toEqual([a, a]);
    expect(d).not.toBe(a);
  });

  it('kayıttan sonra aynı bilgilerle ikinci kayıt ayrı istektir; tek kayıtlık pencerede aynı istektir', async () => {
    const open = post({}, {});
    const many = createSafePost();
    await many.post(open.api, '/a', A);
    await many.post(open.api, '/a', A);
    expect(open.ids()[1]).not.toBe(open.ids()[0]);
    const once = post({}, {}, {});
    const single = createSafePost({ keepAfterSuccess: true });
    await single.post(once.api, '/a', A);
    await single.post(once.api, '/a', A);
    await single.post(once.api, '/a', B);
    expect(new Set(once.ids()).size).toBe(1);
  });

  it('saklanan kimlik istek gitmeden bildirilir, kesin rette bırakılır; geri verilince aynı istek sürer', async () => {
    const seen: (string | null)[] = [];
    const no = new ApiError(400, 'Eksik.');
    const p = post(no, lost(), {});
    const safe = createSafePost({ keepAfterSuccess: true, onHold: (id) => seen.push(id) });
    await expect(safe.post(p.api, '/a', A)).rejects.toBe(no);
    expect(seen).toEqual([p.ids()[0], null]);
    await expect(safe.post(p.api, '/a', B)).rejects.toThrow();
    expect(seen.at(-1)).toBe(p.ids()[1]);
    const later = createSafePost();
    later.resume('/a', seen.at(-1)!);
    await later.post(p.api, '/a', A);
    expect(p.ids()[2]).toBe(p.ids()[1]);
  });

  it('başka uç başka taslaktır', async () => {
    const p = post(lost(), {});
    const safe = createSafePost();
    await expect(safe.post(p.api, '/uye/1', A)).rejects.toThrow();
    await safe.post(p.api, '/uye/2', A);
    expect(p.ids()[1]).not.toBe(p.ids()[0]);
  });

  it('eski sunucu alanı reddederse kimliksiz yinelenmez; kişiye kaydın yapılmadığı söylenir', async () => {
    const p = post(new ApiError(400, 'property clientRequestId should not exist', undefined, { message: ['property clientRequestId should not exist'] }));
    await expect(createSafePost().post(p.api, '/a', A)).rejects.toThrow('Kayıt yapılmadı: sistem güncelleniyor.');
    expect(p.fn).toHaveBeenCalledTimes(1);
  });
});

it('iki sekmede açılan tek fatura taslağı ilk gönderimden önce aynı kimliği taşır', async () => {
  const path = '/finance/invoices';
  const original = createSafePost({ keepAfterSuccess: true });
  const second = createSafePost({ keepAfterSuccess: true });
  const id = original.reserve(path);
  expect(original.uncertain()).toBe(false);
  expect(original.reserve(path)).toBe(id);
  second.resume(path, id);
  const p = post(lost(), { duplicate: true });
  await expect(original.post(p.api, path, A)).rejects.toThrow();
  await expect(second.post(p.api, path, A)).resolves.toEqual({ duplicate: true });
  expect(p.ids()).toEqual([id, id]);
  expect(createSafePost().reserve(path)).not.toBe(id);
});

it('aynı fatura taslağında farklı içerik eski kimlikle sunucuya gider ve çakışma gizlenmez', async () => {
  const path = '/finance/invoices';
  const original = createSafePost({ keepAfterSuccess: true });
  const second = createSafePost({ keepAfterSuccess: true });
  const id = original.reserve(path);
  second.resume(path, id);
  const p = post({}, new ApiError(409, 'Çakışma', 'REQUEST_ID_REUSED'));
  await original.post(p.api, path, A);
  await expect(second.post(p.api, path, B)).rejects.toMatchObject({ code: 'REQUEST_ID_REUSED' });
  expect(p.ids()).toEqual([id, id]);
});

it('çift dokunma tek istek açar, sonuç gelmeden farklı tutar gönderilmez', async () => {
  const safe = createSafePost();
  const p = post({ id: 'a' }, { id: 'b' });
  const first = safe.post(p.api, '/a', A);
  const second = safe.post(p.api, '/a', A);
  const other = post({ id: 'other' });
  const changed = safe.post(p.api, '/a', B);
  const switched = safe.post(other.api, '/a', A);
  await Promise.all([changed, switched].map(answer => expect(answer).rejects.toMatchObject({ code: 'REQUEST_PENDING' })));
  expect(other.fn).not.toHaveBeenCalled();
  expect(p.fn).toHaveBeenCalledTimes(1);
  await expect(Promise.all([first, second])).resolves.toEqual([{ id: 'a' }, { id: 'a' }]);
  await expect(safe.post(p.api, '/a', B)).resolves.toEqual({ id: 'b' });
  expect(p.ids()[1]).not.toBe(p.ids()[0]);
});

it.each([undefined, null, false, ''])('boş yanıt (%s) başarılı kayıt sayılmaz ve kimlik değişmez', async value => {
  const safe = createSafePost();
  const p = post();
  p.fn.mockResolvedValueOnce(value).mockResolvedValueOnce({ id: 'a', duplicate: true });
  await expect(safe.post(p.api, '/a', A)).rejects.toMatchObject({ status: 0 });
  expect(safe.uncertain()).toBe(true);
  await expect(safe.post(p.api, '/a', A)).resolves.toMatchObject({ duplicate: true });
  expect(p.ids()[0]).toBe(p.ids()[1]);
});

it('zaman aşımında beklemeyi sonlandırır ve gönderilen kimliği korur', async () => {
  vi.useFakeTimers();
  try {
    const ids: string[] = [];
    const api = createApi({
      getAccountId: () => 'acc', getToken: () => null,
      fetchImpl: async (_, init) => {
        ids.push(JSON.parse(String(init?.body)).clientRequestId);
        if (ids.length > 1) return new Response('{"id":"ok"}');
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abort'))));
      },
    });
    const draft = createSafePost({ timeoutMs: 45_000 });
    const result = expect(draft.post(api, '/stock/entries', A)).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(45_000);
    await result;
    expect(draft.uncertain()).toBe(true);
    await draft.post(api, '/stock/entries', B);
    expect(ids).toEqual([expect.any(String), ids[0]]);
    expect(draft.uncertain()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
