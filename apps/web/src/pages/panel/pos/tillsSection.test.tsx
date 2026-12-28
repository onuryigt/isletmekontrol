import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import { type Till, TillsSection } from './TillsSection';

const session = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }, accountId: 'a' }));
vi.mock('../../../lib/session', () => ({ useSession: () => session }));
const { get, post, patch } = session.api;
const URL = '/pos-admin/drawers/s1/tills';
const main: Till = { id: 'ana', name: 'Ana kasa', main: true, sortOrder: 0, open: true, terminals: [{ id: 't1', name: 'Tezgâh' }] };
const garden: Till = { id: 'bahce', name: 'Bahçe kasası', main: false, sortOrder: 1, open: false, terminals: [{ id: 't2', name: 'Bahçe tableti' }] };
const mount = (tills: Till[], canEdit = true) => {
  get.mockResolvedValue({ limit: 20, tills });
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TillsSection branchId="s1" canEdit={canEdit} /></QueryClientProvider>);
};
beforeEach(() => { for (const f of Object.values(session.api)) f.mockReset().mockResolvedValue({}); });

describe('şubedeki kasalar', () => {
  it('tek kasalı şubede yalnız Ana kasa ve ekleme vardır; ad gönderilir', async () => {
    mount([main]);
    fireEvent.click(await screen.findByRole('button', { name: 'Kasa ekle' }));
    expect(screen.queryByText('Cihazların kasası')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ana kasa: kaldır' })).toBeNull();
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: /Kasa adı/ }), { target: { value: ' Bahçe kasası ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(URL, { name: 'Bahçe kasası' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('cihazı başka kasaya bağlar; Ana kasa için null gider; sunucunun nedeni görünür', async () => {
    mount([main, garden]);
    const choose = async (device: string, till: string) => {
      const box = await screen.findByRole('combobox', { name: device });
      await waitFor(() => expect(box).not.toHaveAttribute('aria-disabled'));
      fireEvent.mouseDown(box);
      fireEvent.click(await screen.findByRole('option', { name: till }));
    };
    await choose('Bahçe tableti', 'Ana kasa');
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/pos/terminals/t2', { drawerId: null }));
    patch.mockRejectedValue(new ApiError(409, 'Cihazın kasası açık. Önce kasayı kapatın.'));
    await choose('Tezgâh', 'Bahçe kasası');
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/pos/terminals/t1', { drawerId: 'bahce' }));
    expect(await screen.findByText('Cihazın kasası açık. Önce kasayı kapatın.')).toBeInTheDocument();
  });

  it('sıralama Ana kasaya dokunmaz', async () => {
    mount([main, garden, { ...garden, id: 'paket', name: 'Paket', sortOrder: 2, terminals: [] }]);
    expect(await screen.findByRole('button', { name: 'Bahçe kasası: yukarı taşı' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Paket: yukarı taşı' }));
    await waitFor(() => expect(patch.mock.calls).toEqual([[`${URL}/paket`, { sortOrder: 1 }], [`${URL}/bahce`, { sortOrder: 2 }]]));
  });

  it('yetkisiz kişi tek kasalı şubede bölümü görmez; eski sunucuda bölüm yoktur', async () => {
    const first = mount([main], false);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(first.container).toBeEmptyDOMElement());
    first.unmount();
    const old = mount([main]);
    old.unmount();
    get.mockRejectedValue(new ApiError(404, 'yok'));
    const { container } = render(<QueryClientProvider client={new QueryClient()}><TillsSection branchId="s1" canEdit /></QueryClientProvider>);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
