import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useBirthday } from './birthdayHint';
import type { PosApi } from './posApi';

type Props = { t: { id: string; customerLabel: string | null } | null; saved?: number };

it('müşteri bağlanınca bir kez sorulur; müşteri değişince eski bilgi kalmaz, okunamazsa çıkmaz', async () => {
  const ask = vi.fn((id: string) => (id === 'bozuk' ? Promise.reject(new Error('404')) : Promise.resolve({ birthday: id === 'a' })));
  const api = { occasion: ask } as unknown as PosApi;
  const hook = renderHook(({ t, saved }: Props) => useBirthday(api, t, saved), { initialProps: { t: { id: 'a', customerLabel: 'Ayşe' } } as Props });
  expect(hook.result.current).toBe(false);
  await waitFor(() => expect(hook.result.current).toBe(true));
  hook.rerender({ t: { id: 'a', customerLabel: 'Ayşe' } });
  expect(ask).toHaveBeenCalledTimes(1);
  // Maskesi aynı başka numara yazıldı.
  hook.rerender({ t: { id: 'a', customerLabel: 'Ayşe' }, saved: 1 });
  expect(hook.result.current).toBe(false);
  await waitFor(() => expect(hook.result.current).toBe(true));
  hook.rerender({ t: { id: 'b', customerLabel: 'Ali' } });
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(3));
  expect(hook.result.current).toBe(false);
  hook.rerender({ t: { id: 'bozuk', customerLabel: 'Ali' } });
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(4));
  expect(hook.result.current).toBe(false);
  hook.rerender({ t: null });
  expect(hook.result.current).toBe(false);
});
