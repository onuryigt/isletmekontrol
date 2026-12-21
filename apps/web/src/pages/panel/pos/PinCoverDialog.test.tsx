import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PinCoverButton } from './PinCoverDialog';

const api = vi.hoisted(() => ({ download: vi.fn(), upload: vi.fn(), delete: vi.fn() }));
vi.mock('../../../lib/session', () => ({ useSession: () => ({ accountId: 'account', api }) }));

afterEach(() => { vi.unstubAllGlobals(); });

it('previews the selected file before saving and removes only the selected branch cover', async () => {
  const path = '/pos/terminal/branches/one/pin-cover';
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:preview', revokeObjectURL: vi.fn() }));
  api.download.mockResolvedValueOnce({ blob: new Blob() }).mockResolvedValue({ blob: new Blob(['photo'], { type: 'image/webp' }) });
  render(<QueryClientProvider client={new QueryClient()}>
    <PinCoverButton branch={{ id: 'one', name: 'Merkez' }} />
  </QueryClientProvider>);
  const open = screen.getByRole('button', { name: 'PIN ekranı fotoğrafı' });
  fireEvent.click(open);
  await screen.findByText('Varsayılan görünüm');
  expect(api.download).toHaveBeenCalledWith(path, 'pin-cover');
  const input = screen.getByRole('dialog').querySelector('input')!;
  fireEvent.change(input, { target: { files: [new File(['x'], 'x.svg', { type: 'image/svg+xml' })] } });
  expect(screen.getByText('Kaydet')).toBeDisabled();
  fireEvent.change(input, { target: { files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] } });
  expect(await screen.findByAltText('PIN ekranı fotoğrafı')).toHaveAttribute('src', 'blob:preview');
  expect(api.upload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Kaydet'));
  await waitFor(() => expect(api.upload).toHaveBeenCalledWith(path, expect.any(FormData)));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(open);
  fireEvent.click(await screen.findByText('Fotoğrafı kaldır'));
  expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Kaydet'));
  await waitFor(() => expect(api.delete).toHaveBeenCalledWith(path));
});
