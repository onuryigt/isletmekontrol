import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { PosApi } from './posApi';
import { rewardOf, useReward } from './rewardHint';

const quote = (over: object = {}) => ({ ticketId: 'a', canPay: true, suggestedAmount: 1200, remaining: 5000, member: { balance: 1200 }, program: { type: 'POINTS' }, ...over });

it('kullanılabilecek tutarı ya da yeten ilk ödülün adını verir', () => {
  expect(rewardOf(quote(), 'a')).toEqual({ amount: 1200 });
  const rewards = [{ lineId: '1', name: 'Pasta', amount: 9000, cost: 2000 }, { lineId: '2', name: 'Çay', amount: 1500, cost: 800 }];
  expect(rewardOf(quote({ rewards }), 'a')).toEqual({ name: 'Çay', amount: 1500 });
});

it('hakkı yoksa, yanıt başka adisyonunsa ya da bozuksa bir şey söylemez', () => {
  for (const q of [quote({ canPay: false }), quote({ suggestedAmount: 0 }), quote({ ticketId: 'b' }), quote({ suggestedAmount: 'x' }), quote({ rewards: [] }), null, 'x']) expect(rewardOf(q, 'a')).toBeNull();
});

it('adisyon değişince yeniden sorar; başka müşteride eskisini göstermez, okunamazsa susar', async () => {
  let answer: unknown = quote();
  const ask = vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; });
  const api = { loyaltyQuote: ask } as unknown as PosApi;
  type P = { t: { id: string; customerLabel: string | null; version: number } | null };
  const hook = renderHook(({ t }: P) => useReward(api, t, 0, 0), { initialProps: { t: { id: 'a', customerLabel: 'Ayşe', version: 1 } } as P });
  await waitFor(() => expect(hook.result.current).toEqual({ amount: 1200 }));
  answer = quote({ suggestedAmount: 900 });
  hook.rerender({ t: { id: 'a', customerLabel: 'Ayşe', version: 2 } });
  // Yeni yanıt gelene kadar düğme kaybolup geri gelmez.
  expect(hook.result.current).toEqual({ amount: 1200 });
  await waitFor(() => expect(hook.result.current).toEqual({ amount: 900 }));
  answer = new Error('ağ');
  hook.rerender({ t: { id: 'a', customerLabel: 'Ali', version: 3 } });
  expect(hook.result.current).toBeNull();
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(3));
  expect(hook.result.current).toBeNull();
  hook.rerender({ t: null });
  expect(hook.result.current).toBeNull();
});
