import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { wallet } from './SetupWallet.fixture';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SetupSource } from './SetupSource';

const { post, qr } = vi.hoisted(() => ({ post: vi.fn(), qr: vi.fn() }));
vi.mock('../../../lib/session', () => ({ useSession: () => ({ accountId: 'a', api: { post } }) }));
vi.mock('jsqr', () => ({ default: qr }));
const draft = { items: [{ name: 'Pide', price: 27000, category: 'Fırın', description: '' }], warnings: ['Fiyatı kontrol edin'] };
const file = new File(['demo'], 'menu.jpg', { type: 'image/jpeg' });
const image = 'data:image/jpeg;base64,ZXhhbXBsZQ==';

function mount(node: ReactNode) {
  const client = new QueryClient();
  return render(node, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

function prepare() {
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 100, height: 80, close: vi.fn() }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(), drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(image);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  post.mockReset();
  qr.mockReset();
});

describe('Menü kurulumu', () => {
  it('yapay zekâ kapalıyken boş satırla başlar', async () => {
    const onDraft = vi.fn();
    mount(<SetupSource wallet={wallet} branchId="b" enabled={false} onDraft={onDraft} />);
    expect(screen.queryByText('Taslak oluştur')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Ürünleri elle gir'));
    expect(onDraft).toHaveBeenCalledWith([{ category: '', description: '', name: '', price: null }], []);
    expect(post).not.toHaveBeenCalled();
  });

  it('düzenleme ve şube değişimi onayı temizler', async () => {
    const user = userEvent.setup();
    const onDraft = vi.fn();
    const view = mount(<SetupSource wallet={wallet} branchId="b" enabled onDraft={onDraft} />);
    await user.click(screen.getByText('Metin'));
    await user.type(screen.getByLabelText('Menü metni'), 'Pide');
    await user.click(screen.getByRole('checkbox'));
    await user.type(screen.getByLabelText('Menü metni'), ' 270');
    expect(screen.getByText('Taslak oluştur')).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    post.mockResolvedValueOnce(draft);
    await user.click(screen.getByText('Taslak oluştur'));
    expect(post).toHaveBeenCalledWith('/pos/onboarding/b/ai/extract', { requestId: expect.any(String), model: 'gpt-4.1-mini', expectedCredits: 2, consent: true, text: 'Pide 270' });
    expect(onDraft).toHaveBeenCalledWith(draft.items, draft.warnings);
    view.rerender(<SetupSource wallet={wallet} branchId="c" enabled onDraft={onDraft} />);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('özel hizmeti gösterir, hedef değiştiğinde yeni onay ve geçerli sürüm ister', async () => {
    const user = userEvent.setup();
    const custom = {
      id: 'vendor/model:v1', label: 'Menü okuyucu', feature: 'extract' as const, credits: 3,
      provider: 'custom5' as const, providerName: 'Mutfak AI', providerRevision: 12,
    };
    const form = (providerRevision?: number, providerName = custom.providerName) =>
      <SetupSource wallet={{ ...wallet, models: [{...custom, providerRevision, providerName}] }} branchId="b" enabled onDraft={vi.fn()} />;
    const view = mount(form(12));
    await user.click(screen.getByText('Metin'));
    await user.type(screen.getByLabelText('Menü metni'), 'Pide 270');
    expect(screen.getByRole('option')).toHaveTextContent('Mutfak AI · Menü okuyucu · 3 kredi');
    await user.click(screen.getByRole('checkbox', { name: /Mutfak AI/ }));
    view.rerender(form(13));
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    await user.click(screen.getByRole('checkbox'));
    view.rerender(form(13, 'Diğer AI'));
    expect(screen.getByRole('checkbox', { name: /Diğer AI/ })).not.toBeChecked();
    view.rerender(form());
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByText(/Sağlayıcı bilgileri eksik/)).toBeVisible();
    view.rerender(form(14, ''));
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(post).not.toHaveBeenCalled();
    view.rerender(form(14));
    post.mockResolvedValueOnce(draft);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('Taslak oluştur'));
    expect(post).toHaveBeenCalledWith('/pos/onboarding/b/ai/extract', {
      requestId: expect.any(String), model: custom.id, providerRevision: 14, expectedCredits: 3, consent: true, text: 'Pide 270',
    });
  });

  it('QR yalnız cihazda çözülür, onaylanınca bağlantı üzerinden metin alınır', async () => {
    prepare();
    const user = userEvent.setup();
    const url = 'https://menu.example/pide';
    qr.mockReturnValue({ data: url });
    mount(<SetupSource wallet={wallet} branchId="b" enabled onDraft={vi.fn()} />);
    await user.click(screen.getByText('QR veya bağlantı'));
    await user.upload(screen.getByLabelText('QR görseli'), file);
    await screen.findByDisplayValue(url);
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce({ text: 'Pide 270' }).mockResolvedValueOnce(draft);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('Taslak oluştur'));
    expect(post.mock.calls).toEqual([
      ['/pos/onboarding/b/link', { url }],
      ['/pos/onboarding/b/ai/extract', { text: 'Pide 270', requestId: expect.any(String), model: 'gpt-4.1-mini', expectedCredits: 2, consent: true }],
    ]);
  });

  it('fazla sayfa ve geçersiz URL gönderilmez, fotoğraflar onayla işlenir', async () => {
    prepare();
    const user = userEvent.setup();
    mount(<SetupSource wallet={wallet} branchId="b" enabled onDraft={vi.fn()} />);
    await user.click(screen.getByText('QR veya bağlantı'));
    await user.type(screen.getByLabelText('Herkese açık menü bağlantısı'), 'http://menu.example/');
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await user.click(screen.getByText('Fotoğraf'));
    await user.upload(screen.getByLabelText('Menü görselleri'), Array(5).fill(file));
    expect(await screen.findByRole('alert')).toHaveTextContent('En fazla dört');
    await user.upload(screen.getByLabelText('Menü görselleri'), [file, file]);
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce(draft);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByText('Taslak oluştur'));
    expect(post).toHaveBeenCalledWith('/pos/onboarding/b/ai/extract', { requestId: expect.any(String), model: 'gpt-4.1-mini', expectedCredits: 4, consent: true, images: [image, image] });
  });
});

it('deneme menüsünde fotoğraf veya harici bağlantı kabul etmez', async () => {
  mount(<SetupSource wallet={{ ...wallet, demo: true }} branchId="b" enabled onDraft={vi.fn()} />);
  expect(screen.queryByText('QR veya bağlantı')).toBeNull();
  expect(screen.queryByLabelText('Menü görselleri')).toBeNull();
  expect(screen.getByRole('textbox')).toHaveAttribute('readonly');
  expect(post).not.toHaveBeenCalled();
});
