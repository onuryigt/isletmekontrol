import { currentLanguage, setLanguage, t } from '../../../i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Connection } from './Settings';
import type { Panel, Platform } from './types';

function mount(overrides: Partial<Platform> = {}, bridgeMode = true) {
  const c: Platform = {
    platform: 'GETIR', driver: 'bridge', configured: true, enabled: true, last: null, unmatched: 0,
    autoAccept: false, minutes: 15, alertMinutes: 10, commissionBp: 0, remoteBranch: 'lab', mappings: [], ...overrides,
  };
  const p = { bridgeMode, labels: { [c.platform]: 'Kanal' }, items: [] } as unknown as Panel;
  const save = vi.fn();
  const api = { get: vi.fn(), post: vi.fn() };
  render(<Connection p={p} c={c} save={save} api={api} />);
  fireEvent.click(screen.getByText(t('Kanal')));
  return { save, api };
}
const watch = 'Kasa kapalıyken sunucuda takip et';
const submit = () => fireEvent.click(screen.getByText('Ayarları kaydet'));
const current = { lastOk: new Date().toISOString(), waiting: 0, conflicts: 0, failed: false };

describe('Şubede kanal bazlı sunucu takibi', () => {
  afterEach(() => vi.useRealTimers());

  it.each(['GETIR', 'MIGROS', 'TRENDYOL', 'YEMEKSEPETI'])('%s için varsayılan kapalıdır ve ayrı onayla açılır', platform => {
    const { save, api } = mount({ platform });
    expect(screen.getByLabelText(watch)).not.toBeChecked();
    expect(screen.getByText(/Adisyon açmak için kasada paket servisi açın/)).toBeVisible();
    submit();
    expect(save).toHaveBeenCalledWith('/platform', expect.objectContaining({ platform, serverWatch: false }));
    fireEvent.click(screen.getByLabelText(watch));
    expect(save).toHaveBeenCalledTimes(1);
    submit();
    expect(save).toHaveBeenLastCalledWith('/platform', expect.objectContaining({ platform, serverWatch: true, autoAccept: false }));
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([['GETIR', false], ['MAXIJETT', true], ['FUUDY', true]] as const)(
    'desteklenmeyen kanalda veya deneme sürücüsünde görünmez (%s)', (platform, bridge) => {
      const { save } = mount({ platform, driver: undefined, serverWatch: true, serverStatus: current }, bridge);
      expect(screen.queryByLabelText(watch)).toBeNull();
      expect(screen.queryByText(/Son başarılı kontrol/)).toBeNull();
      submit();
      expect(save.mock.calls[0][1]).not.toHaveProperty('serverWatch');
    });

  it('kanal kapatıldığında sunucu takibini de kapatır ve kaydeder', () => {
    const { save } = mount({ serverWatch: true });
    fireEvent.click(screen.getByLabelText('Bu kanaldan sipariş al'));
    expect(screen.getByLabelText(watch)).toBeDisabled();
    expect(screen.getByLabelText(watch)).not.toBeChecked();
    submit();
    expect(save).toHaveBeenCalledWith('/platform', expect.objectContaining({ enabled: false, serverWatch: false }));
  });

  it('kapalı bir kanal açıldığında takip için ayrıca seçim ister', () => {
    const { save } = mount({ enabled: false });
    expect(screen.getByLabelText(watch)).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Bu kanaldan sipariş al'));
    expect(screen.getByLabelText(watch)).toBeEnabled();
    expect(screen.getByLabelText(watch)).not.toBeChecked();
    submit();
    expect(save).toHaveBeenCalledWith('/platform', expect.objectContaining({ enabled: true, serverWatch: false }));
  });

  it('kayıtlı takibi kapatırken durumu ve anahtarları geri göndermez', () => {
    const { save } = mount({ serverWatch: true, serverStatus: { ...current, failed: true, lastOk: null } });
    expect(screen.getByLabelText(watch)).toBeChecked();
    expect(screen.getByText(/Son sunucu kontrolü başarısız/)).toBeVisible();
    expect(screen.getByText(/henüz doğrulanmadı/)).toBeVisible();
    fireEvent.click(screen.getByLabelText(watch));
    submit();
    expect(save.mock.calls[0][1]).toMatchObject({ serverWatch: false, key: undefined });
    expect(save.mock.calls[0][1]).not.toHaveProperty('serverStatus');
  });

  it('iki dakikadan sonra panel açıkken eski sonucu işaretler', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:02:00Z'));
    mount({ serverWatch: true, serverStatus: { ...current, lastOk: '2026-01-01T10:00:00Z' } });
    expect(screen.queryByText(/2 dakikadan fazla/)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(/2 dakikadan fazla/)).toBeVisible();
  });

  it.each([[1, 0], [0, 2]])('bekleyen veya çakışan kayıt varsa karşılaştırma ister (%i, %i)', (waiting, conflicts) => {
    mount({ serverWatch: true, serverStatus: { ...current, waiting, conflicts } });
    expect(screen.getByText(waiting + ' bekleyen sipariş · ' + conflicts + ' çakışma')).toBeVisible();
    expect(screen.getByText(/platformla karşılaştırın/)).toBeVisible();
  });

  it('bozuk tarih veya servis hatasındaki hassas değerleri göstermez', async () => {
    const { api } = mount({ serverWatch: true, serverStatus: { ...current, lastOk: 'secret-value' } });
    api.post.mockRejectedValueOnce(new Error('secret-value'));
    fireEvent.click(screen.getByText('Bağlantıyı sına'));
    expect(await screen.findByText(/Bağlantı doğrulanamadı/)).toBeVisible();
    expect(screen.queryByText(/secret-value/)).toBeNull();
  });

  it('yönetim ekranında ilk on kaydın numarası, durumu ve yerel zamanı salt okunur gösterilir', () => {
    const receivedAt = '2026-01-01T12:13:00Z';
    const samples = Array.from({ length: 11 }, (_, i) => ({
      externalId: i === 0 ? 'a'.repeat(64) : 'örnek-' + i, conflict: !i, receivedAt,
    }));
    const { save, api } = mount({ serverWatch: true, serverStatus: { ...current, waiting: 10, conflicts: 1, samples } });
    fireEvent.click(screen.getByText(/Platform sipariş numaraları/));
    const list = within(screen.getByRole('list', { name: 'Karşılaştırılacak siparişler' }));
    expect(list.getAllByRole('listitem')).toHaveLength(10);
    expect(list.getByText(samples[0].externalId)).toHaveStyle({ overflowWrap: 'anywhere' });
    expect(list.queryByText('örnek-10')).toBeNull();
    expect(list.getAllByText('Bekliyor')).toHaveLength(9);
    expect(list.getByText('Çakışma')).toBeVisible();
    expect(list.getAllByText(new Date(receivedAt).toLocaleString('tr-TR'))).toHaveLength(10);
    expect(list.queryByRole('button')).toBeNull();
    expect(list.queryByRole('link')).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('Dönem komisyonu', () => {
  const commission = { rateBp: null, history: [{ from: '2027-04-01', rateBp: 0, byName: 'Deniz' }] };
  it('bugünkü oranı ve geçmişteki sıfırı seçilen dilde biçimlendirir', async () => {
    const previous = currentLanguage();
    try {
      await setLanguage('en', { remember: false });
      mount({ commission: { ...commission, rateBp: 1275 } });
      expect(screen.getByText(/· 12\.75%$/)).toBeVisible();
      expect(screen.getByText(/· 0% · Deniz/)).toBeInTheDocument();
    } finally {
      await setLanguage(previous, { remember: false });
    }
  });
  it.each([true, false])('başarısız işlem taslağı korur, başarı sonrası aynı dönem tekrar gönderilmez (bilinmiyor: %s)', async missing => {
    const { save } = mount({ commission });
    save.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const rate = screen.getByLabelText('Yeni komisyon (%)');
    const date = screen.getByLabelText('Başlangıç tarihi');
    const unknown = screen.getByLabelText('Oranı bilinmiyor olarak işaretle');
    const button = screen.getByText('Komisyonu kaydet');
    fireEvent.change(rate, { target: { value: '12,75' } });
    fireEvent.change(date, { target: { value: '2027-04-02' } });
    if (missing) fireEvent.click(unknown);
    await act(async () => { fireEvent.click(button); });
    expect(rate).toHaveValue('12,75');
    expect(date).toHaveValue('2027-04-02');
    expect((unknown as HTMLInputElement).checked).toBe(missing);
    await act(async () => { fireEvent.click(button); });
    expect(unknown).not.toBeChecked();
    expect(rate).toBeEnabled();
    expect(rate).toHaveValue('');
    expect(date).toHaveValue('');
    await act(async () => { fireEvent.click(button); });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('bağlantıyı kaydetmek oranı değiştirmez', () => {
    const { save } = mount({ commission });
    expect(screen.getByText(/Bugünkü komisyon · Oran girilmedi/)).toBeVisible();
    expect(screen.getByText('01.04.2027 · %0 · Deniz')).toBeInTheDocument();
    submit();
    expect(save.mock.calls[0][1]).not.toHaveProperty('commissionBp');
  });
  it('eski sunucuda önceki ayarı korur', () => {
    const { save } = mount({ commissionBp: 1234 });
    submit();
    expect(save.mock.calls[0][1].commissionBp).toBe(1234);
    expect(screen.queryByText('Komisyonu kaydet')).toBeNull();
  });
  it.each([['12,75', 1275], ['0', 0], ['100.00', 10000]])('%s oranını tarihle ayrı gönderir', async (value, rateBp) => {
    const { save } = mount({ commission });
    fireEvent.change(screen.getByLabelText('Yeni komisyon (%)'), { target: { value } });
    fireEvent.change(screen.getByLabelText('Başlangıç tarihi'), { target: { value: '2027-03-01' } });
    const button = screen.getByText('Komisyonu kaydet');
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    expect(save.mock.calls).toEqual([['/commission', { platform: 'GETIR', from: '2027-03-01', rateBp }]]);
  });
  it('boş ve geçersiz değerleri sıfıra çevirmez, yalnız açık seçimle oranı kaldırır', async () => {
    const { save } = mount({ commission });
    const button = screen.getByText('Komisyonu kaydet');
    for (const value of ['', ' ', '-1', '100,01', '1.234', '1e1']) {
      fireEvent.change(screen.getByLabelText('Yeni komisyon (%)'), { target: { value } });
      fireEvent.click(button);
    }
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Oranı bilinmiyor olarak işaretle'));
    await act(async () => { fireEvent.click(button); });
    expect(save.mock.calls).toEqual([['/commission', { platform: 'GETIR', rateBp: null }]]);
  });
});
