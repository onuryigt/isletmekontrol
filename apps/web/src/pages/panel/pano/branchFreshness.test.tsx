import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useBranchFreshness } from '../../../lib/pano';

const get = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/session', () => ({ useSession: () => ({ accountId: 'a', api: { get } }) }));

function read(ids: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return renderHook(() => useBranchFreshness(ids), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  }).result;
}

it('istenmeyen veya başka gruba ait şube yanıtını sonuçlara katmaz', async () => {
  const ids = Array.from({ length: 101 }, (_, i) => String(i).padStart(3, '0'));
  get.mockResolvedValueOnce({ branches: [{ branchId: '100', state: 'ERROR' }, { branchId: '000' }] })
    .mockResolvedValueOnce({ branches: [{ branchId: 'başka' }, { branchId: '100', state: 'FRESH' }] });
  const result = read(ids);
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.branches).toEqual([{ branchId: '000' }, { branchId: '100', state: 'FRESH' }]);
});

it('ikinci grupta şube listesi yoksa kısmi yanıtı tam gibi göstermez', async () => {
  get.mockResolvedValueOnce({ branches: [{ branchId: '000' }] }).mockResolvedValueOnce({});
  const result = read(Array.from({ length: 101 }, (_, i) => String(i).padStart(3, '0')));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toBeNull();
});
