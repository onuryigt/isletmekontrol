import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TgoStage } from './TgoStage';

const session = vi.hoisted(() => ({ api: { post: vi.fn() }, accountId: 'a', user: { id: 'u' }, view: false }));
vi.mock('../../../lib/session', () => ({ useSession: () => session }));
const { post } = session.api;
const props = { branchId: 'b', platform: 'TRENDYOL', revision: 3, configured: true };
const packageId = 'X7af'.repeat(16);
const data = { branchId: 'b', platform: 'TRENDYOL', revision: 3, status: 'Picking', total: 12450, units: 2, payment: 'ONLINE', courier: 'OWN' };
const input = () => screen.getByRole('textbox', { name: 'Test paket kimliği' });
const fill = (value = packageId) => fireEvent.change(input(), { target: { value } });
const button = () => screen.getByRole('button', { name: 'Test paketini oku' });
function submit() {
  fill();
  fireEvent.click(button());
}

beforeEach(() => {
  session.accountId = 'a';
  session.view = false;
  post.mockReset().mockResolvedValue(data);
});

describe('Trendyol Go test mağazası', () => {
  it('bağlantı olmadan, yerel kontrol öncesinde ve görüntüleme modunda sorgu açmaz', () => {
    const ui = render(<TgoStage {...props} configured={false} />);
    expect(screen.getByText('Test mağazası bağlantısı tanımlanmadı.')).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    ui.rerender(<TgoStage {...props} revision={0} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    session.view = true;
    ui.rerender(<TgoStage {...props} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('yalnız tam 64 alfanümerik karakterle ve kullanıcı isteğiyle okur, kimliği temizler', async () => {
    post.mockResolvedValue({ ...data, details: 'private-provider-data' });
    render(<TgoStage {...props} />);
    for (const invalid of ['', packageId.slice(1), packageId + 'A', packageId.slice(1) + '-', packageId.slice(1) + 'ğ']) {
      fill(invalid);
      expect(button()).toBeDisabled();
    }
    fill();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(button());
    expect(input()).toHaveValue('');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/pos/onboarding/b/channel-lab/tgo-read', { platform: 'TRENDYOL', revision: 3, packageId });
    const result = await screen.findByRole('status');
    expect(result).toHaveTextContent('Hazırlanıyor');
    expect(result).toHaveTextContent('2 adet');
    expect(result).toHaveTextContent('124,50');
    expect(result).toHaveTextContent('Çevrimiçi ödeme · İşletme kuryesi');
    expect(screen.getByText(/resmî onay/)).toHaveTextContent('Canlı sisteme istek gönderilmez.');
    expect(document.body.textContent).not.toContain('private-provider-data');
    fill('a');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([{ branchId: 'other' }, { platform: 'GETIR' }, { revision: 4 }, { units: 0 }, { total: 1.2 },
    { total: -1 }, { payment: 'toString' }, { courier: 'unknown' }, { status: 'private-provider-data' }])(
    'yanlış kapsam ve tutarsız özeti gizler %j', async invalid => {
      post.mockResolvedValue({ ...data, ...invalid });
      render(<TgoStage {...props} />);
      submit();
      expect(await screen.findByRole('alert')).toHaveTextContent('Test paketi doğrulanamadı');
      expect(screen.queryByRole('status')).toBeNull();
      expect(document.body.textContent).not.toContain('private-provider-data');
    });

  it('GetirYemek hata yanıtında sağlayıcı mesajını ya da paket kimliğini göstermez', async () => {
    post.mockRejectedValue(Error('private-provider-data ' + packageId));
    render(<TgoStage {...props} platform="GETIR" />);
    submit();
    await screen.findByRole('alert');
    expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ platform: 'GETIR' }));
    expect(input()).toHaveValue('');
    expect(document.body.textContent).not.toContain(packageId);
    expect(document.body.textContent).not.toContain('private-provider-data');
  });

  it.each([{ branchId: 'next' }, { revision: 4 }, { platform: 'GETIR' }, { configured: false }])(
    'ikinci dokunuşu ve kapsam değiştiğinde gecikmiş sonucu engeller %j', async changed => {
      let finish!: (response: typeof data) => void;
      post.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
      const ui = render(<TgoStage {...props} />);
      submit();
      fireEvent.submit(input().closest('form')!);
      expect(post).toHaveBeenCalledTimes(1);
      ui.rerender(<TgoStage {...props} {...changed} />);
      await act(async () => finish(data));
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('Test mağazası erişim tanısı', () => {
  it.each([
    ['LOCAL_ONLY', 'ayrı bir test ortamı'],
    ['DISABLED', 'paket okuma özelliğini açmasını'],
    ['INVALID', 'yetki bilgilerini düzeltmesini'],
    ['UNBOUND', 'bu şubeye bağlamasını'],
    ['CONFLICT', 'yinelenen eşleştirmeleri kaldırmasını'],
  ] as const)('%s durumunda sonraki adımı gösterir ve okuma açmaz', (access, hint) => {
    render(<TgoStage {...props} access={access} />);
    expect(document.body).toHaveTextContent(hint);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('hazır yapılandırmada erişim iddiasında bulunmaz, yerel kontrolleri atlamaz', async () => {
    const ui = render(<TgoStage {...props} access="READY" localPassed={false} />);
    expect(screen.getByText(/tüm yerel kontrolleri geçin/)).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    ui.rerender(<TgoStage {...props} access="READY" localPassed />);
    expect(screen.getByText(/Mağaza erişimi henüz doğrulanmadı/)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
    submit();
    await screen.findByRole('status');
    expect(screen.queryByText(/henüz doğrulanmadı/)).toBeNull();
  });

  it.each([
    ['TGO_AUTH', 'IP iznini'],
    ['TGO_NOT_FOUND', 'Test paketi bulunamadı'],
    ['TGO_LIMIT', 'Sorgu sınırına ulaşıldı'],
    ['TGO_UNAVAILABLE', 'Test hizmetine ulaşılamadı'],
    ['TGO_MISMATCH', 'beklenen kayıtla uyuşmuyor'],
    ['constructor', 'Test paketi doğrulanamadı'],
    ['private-provider-data', 'Test paketi doğrulanamadı'],
  ])('%s için yalnız güvenli hata metnini sunar', async (code, hint) => {
    post.mockRejectedValue({ code, message: 'private-provider-data ' + packageId });
    render(<TgoStage {...props} access="READY" />);
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(hint);
    expect(document.body).not.toHaveTextContent(packageId);
    expect(document.body).not.toHaveTextContent('private-provider-data');
    fill('a');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
