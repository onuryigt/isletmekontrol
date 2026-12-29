import { afterEach, describe, expect, it, vi } from 'vitest';

const choice = { branchId: 's1', month: '2026-10', comment: true };
/** Sayfa yenilenmiş gibi: modülün belleği boşalır, sekmenin kaydı kalır. */
const reloaded = async () => {
  vi.resetModules();
  return import('./pastMonthRequest');
};

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('geçmiş ay önerisinin istek kimliği', () => {
  it('sayfa yenilenince aynı kalır; seçim ya da hesap değişince ayrıdır; sonuçta silinir', async () => {
    const a = await reloaded();
    const id = a.heldRequestId('h1', choice);
    const b = await reloaded();
    expect(b.heldRequestId('h1', choice)).toBe(id);
    expect(b.heldRequestId('h2', choice)).not.toBe(id);
    for (const other of [{ comment: false }, { month: '2026-09' }, { branchId: 's2' }]) expect(b.heldRequestId('h1', { ...choice, ...other })).not.toBe(id);
    b.releaseRequestId('h1', choice, id);
    expect((await reloaded()).heldRequestId('h1', choice)).not.toBe(id);
  });

  it('geç gelen eski sonuç, sonradan açılan isteğin kimliğini silmez', async () => {
    const a = await reloaded();
    const old = a.heldRequestId('h1', choice);
    a.releaseRequestId('h1', choice, old);
    const next = a.heldRequestId('h1', choice);
    a.releaseRequestId('h1', choice, old);
    expect(a.heldRequestId('h1', choice)).toBe(next);
    expect((await reloaded()).heldRequestId('h1', choice)).toBe(next);
  });

  it('tarayıcı kayda izin vermezse sayfa açık kaldıkça aynı kalır', async () => {
    for (const name of ['getItem', 'setItem', 'removeItem'] as const) vi.spyOn(Storage.prototype, name).mockImplementation(() => { throw new Error('kapalı'); });
    const a = await reloaded();
    const id = a.heldRequestId('h1', choice);
    expect(a.heldRequestId('h1', choice)).toBe(id);
    a.releaseRequestId('h1', choice, id);
    expect(a.heldRequestId('h1', choice)).not.toBe(id);
  });
});
