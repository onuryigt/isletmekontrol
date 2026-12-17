import { wallet } from './SetupWallet.fixture';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SetupStudio } from './SetupStudio';

const api = vi.hoisted(() => ({ post: vi.fn(), upload: vi.fn() }));
vi.mock('../../../lib/session', () => ({ useSession: () => ({ api }) }));
const jpeg = 'data:image/jpeg;base64,' + btoa('\xff\xd8\xffsample111\xff\xd9');
const items = [{ id: 'pide', name: 'Kuşbaşılı', category: 'Pide' }, { id: 'su', name: 'Su', category: 'İçecek' }];
const file = new File(['fake'], 'pide.jpg', { type: 'image/jpeg' });

function setup(enabled = true) {
  const client = new QueryClient();
  const invalidations = vi.spyOn(client, 'invalidateQueries');
  const element = (branchId: string) => <QueryClientProvider client={client}>
    <SetupStudio wallet={wallet} branchId={branchId} enabled={enabled} items={items} />
  </QueryClientProvider>;
  const view = render(element('sube'));
  fireEvent.change(screen.getByRole('combobox', { name: 'Ürün' }), { target: { value: 'pide' } });
  const choose = (photo = file) => fireEvent.change(screen.getByLabelText('Dosya seç'), { target: { files: [photo] } });
  return { choose, invalidations, switchBranch: () => view.rerender(element('yeni')) };
}

beforeEach(() => {
  api.upload.mockResolvedValue({ imageUrl: '/example.jpg' });
  api.post.mockResolvedValue({ image: jpeg });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(), fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(jpeg);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:photo';
    static revokeObjectURL = vi.fn();
  });
  vi.stubGlobal('Image', class {
    naturalWidth = 4000;
    naturalHeight = 3000;
    decode = async () => {};
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('yerel ön izleme, gönderim izni ve katalog onayı birbirinden bağımsızdır', async () => {
  const { choose, invalidations } = setup();
  expect(screen.getByLabelText('Fotoğraf çek')).toHaveAttribute('capture', 'environment');
  choose();
  await screen.findByAltText('Kuşbaşılı orijinal');
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByText('Ön izleme oluştur')).toBeDisabled();
  fireEvent.click(screen.getByText('Koyu fon'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Ön izleme oluştur'));
  await screen.findByAltText('Kuşbaşılı öneri');
  expect(api.post).toHaveBeenCalledWith('/pos/onboarding/sube/ai/style', { image: jpeg, name: 'Kuşbaşılı', style: 'dark', requestId: expect.any(String), model: 'gpt-image-1.5:low', expectedCredits: 10, consent: true });
  expect(api.upload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Öneriyi onayla ve kaydet'));
  await screen.findByText(/fotoğraf kaydedildi/);
  expect(api.upload).toHaveBeenCalledWith('/pos/menu/items/pide/image', expect.any(FormData));
  expect(api.upload.mock.calls[0][1].get('file').type).toBe('image/jpeg');
  expect(invalidations).toHaveBeenCalledWith({ queryKey: ['pos-menu'] });
});

it('hizmet kapalıyken fotoğrafı elle kaydeder ve dışarı göndermez', async () => {
  const { choose } = setup(false);
  choose();
  fireEvent.click(await screen.findByText('Fotoğrafımı onayla ve kaydet'));
  await waitFor(() => expect(api.upload).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('Koyu fon')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

it('uygunsuz dosyayı reddeder ve şube değişince ön izlemeyi temizler', async () => {
  const { choose, switchBranch } = setup();
  choose(new File(['fake'], 'kart.pdf', { type: 'application/pdf' }));
  expect(screen.getByRole('alert')).toHaveTextContent('JPEG');
  choose();
  await screen.findByAltText('Kuşbaşılı orijinal');
  switchBranch();
  expect(screen.queryByAltText('Kuşbaşılı orijinal')).toBeNull();
  expect(screen.getByLabelText('Dosya seç')).toBeDisabled();
  expect(api.upload).not.toHaveBeenCalled();
});
