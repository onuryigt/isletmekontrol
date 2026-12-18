import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useQuote } from './SetupWallet';
import { wallet } from './SetupWallet.fixture';

vi.mock('../../../lib/session', () => ({ useSession: () => ({ accountId: 'branch-account' }) }));

it('ikinci harcamayı kilitler, işlem bitince tüm ortak bakiye önbelleklerini yeniler', async () => {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const menu = renderHook(() => useQuote(wallet, 'extract', 2), { wrapper });
  const guide = renderHook(() => useQuote(wallet, 'guide'), { wrapper });
  act(() => {
    menu.result.current.setConsent(true);
    guide.result.current.setConsent(true);
  });
  const charge = act(() => {
    const order = menu.result.current.begin();
    expect(order).not.toBeNull();
    expect(guide.result.current.begin()).toBeNull();
    return order;
  });
  const order = await charge;
  expect(order?.charge).toMatchObject({ model: 'gpt-4.1-mini', expectedCredits: 4, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/) });
  expect(menu.result.current.consent).toBe(false);
  await order?.finish();
  for (const name of ['setup-ai', 'ai', 'ai-usage']) {
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [name, 'branch-account'] });
  }
  const next = await act(() => guide.result.current.begin());
  expect(next?.charge.requestId).not.toBe(order?.charge.requestId);
  await next?.finish();
});

it('aynı maliyetli başka sağlayıcıya geçişte önceki veri aktarım onayını kullanmaz', () => {
  const client = new QueryClient();
  const wrapper = ({children}:{children:ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const choice={...wallet,models:[
    {id:'claude-sonnet',label:'Sonnet',provider:'claude' as const,feature:'extract' as const,credits:3},
    {id:'gemini-flash',label:'Flash',provider:'gemini' as const,feature:'extract' as const,credits:3},
  ]};
  const {result}=renderHook(()=>useQuote(choice,'extract',2),{wrapper});
  expect(result.current.recipient).toContain('Anthropic');
  act(()=>result.current.setConsent(true));
  expect(result.current.consent).toBe(true);
  act(()=>result.current.select('gemini-flash'));
  expect(result.current.recipient).toContain('Google Gemini');
  expect(result.current.consent).toBe(false);
  expect(result.current.begin()).toBeNull();
});
