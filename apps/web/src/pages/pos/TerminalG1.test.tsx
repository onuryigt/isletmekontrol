import { NumberPasteGuard } from '../../components/NumberPasteGuard';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { fakeApi } from '../../test/fakeApi';
import { ConnectionWarning } from './ConnectionIndicator';
import { useTerminalOption } from './Handheld';
import { Connectivity } from './offline/connectivity';
import { PairScreen } from './PairScreen';
import { PaymentDialog } from './PaymentDialog';
import { PosScreen } from './PosScreenPage';
import { KgDialog, MultiplierDialog } from './QuantityDialogs';
import { SaleScanner, useMarketScan } from './SaleScanner';
import { SubscriptionNotice } from './SubscriptionNotice';
import { translate } from './terminalWords';
import { lockedReason } from './useLease';
import type { PosApi } from './posApi';

const now = '2026-03-01T08:00:00Z';
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
});

function mount(path: string, locked = false) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  window.history.replaceState(null, '', path);
  const terminal = { id: 't', name: 'Terminal 1', businessName: 'Deneme', branchName: 'Şube', timezone: 'UTC', currency: 'TRY' };
  const staff = { membershipId: 's', name: 'Görevli', initials: 'G', pinLength: 4 };
  const settings = { role: 'CASHIER', version: '1', can: {}, settings: { ...DEFAULT_SETTINGS, askGuestCount: false, askCustomerName: false, guestCountRequired: false, selfServiceTable: 'Salon / A' } };
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_test');
  if (!locked) sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ staff, sessionToken: 'pss_test', expiresAt: '2026-03-01T17:00:00Z' }));
  const api = fakeApi({
    'GET /pos/terminal': { terminal, staff: [staff], settings },
    'GET /pos/terminal/settings': settings,
    'GET /pos/terminal/ops': { can: {}, policy: { serviceChargeType: 'PER_GUEST', serviceChargeAuto: true, serviceChargeValue: 10, serviceChargeOrderTypes: ['DINE_IN'] } },
    'GET /pos/terminal/work': { tasks: [], present: 1, onBreak: 0, start: false },
    'GET /pos/terminal/approvals': { rows: [] },
    'GET /pos/terminal/subscription': { visible: false },
    'GET /pos/menu/terminal': { version: 'v', terminal, categories: [], items: [], paymentMethods: [] },
    'GET /pos/tickets': [],
    'GET /pos/tickets/11111111-1111-4111-8111-111111111111': { status: 'CLOSED', number: 77 },
    'GET /pos/floor': { serverNow: now, quickTickets: [], areas: [
      { id: 'a', name: 'Salon', fixtures: [], showPlan: false, colorRules: [], tables: [
        { id: 'm', name: 'A', shape: 'RECT', seats: 2, tickets: [], state: 'EMPTY' },
      ] },
    ] },
  });
  render(<PosScreen fetchImpl={api.fetchImpl} />);
  return api;
}

describe('A01 · satış terminali', () => {
  it('A·S-01/12 · doğrudan adreste de önce logo ve PIN', async () => {
    const api = mount('/satis?arac=tasks', true);
    expect(await screen.findByAltText('Satış terminali')).toHaveAttribute('src', '/icons/icon.svg');
    expect(screen.getByRole('region', { name: 'Personel PIN girişi' })).toBeVisible();
    expect(api.find('GET', '/pos/terminal/work')).toHaveLength(0);
  });
  it('A·S-02/05,09 · doğrudan hızlı satış adresi ve sayfa yolu', async () => {
    mount('/satis?ekran=hizli');
    expect(await screen.findByLabelText('Sayfa yolu')).toHaveTextContent('Şube › Hızlı satış');
    expect(location.search).toContain('ekran=hizli');
  });
  it.each([['tasks','Görevler'], ['shift','QR mesai'], ['approvals','Onay talepleri']])('A·S-02/09 · %s penceresini adresten açar', async (tool, title) => {
    mount('/satis?arac=' + tool);
    expect(await screen.findByRole('dialog', { name: title })).toBeVisible();
  });
  it('A·S-02/09 · adisyon adresi yenilenince sunucudan doğrular, kapanmışsa satışa geçmez', async () => {
    const api = mount('/satis?ekran=adisyon&adisyon=11111111-1111-4111-8111-111111111111');
    expect(await screen.findByText('Adisyon #77 artık açık değil.')).toBeVisible();
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
    expect(location.search).not.toContain('adisyon');
  });
  it('D·A3/06 · genel soru kapalıyken kişi başı servis masada sayı ister', async () => {
    const api = mount('/satis?ekran=masalar');
    fireEvent.click(await screen.findByRole('button', { name: 'Self Servis' }));
    expect(await screen.findByRole('radiogroup', { name: 'Kişi sayısı' })).toBeVisible();
    expect(api.find('POST', '/pos/tickets')).toHaveLength(0);
  });
  it('B·S5/04 · kamera tekrar okumaz ve kapanırken görüntüyü bırakır', async () => {
    const stop = vi.fn();
    const track = { stop, getCapabilities: () => ({ torch: true }) };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    const read = vi.fn();
    vi.stubGlobal('BarcodeDetector', class { async detect() { return [{ rawValue: '123456' }]; } });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    try {
      render(<SaleScanner read={read} market={false} setMarket={vi.fn()} />);
      fireEvent.click(screen.getByLabelText('Kamerayla tara'));
      await waitFor(() => expect(stop).toHaveBeenCalled());
      expect(read).toHaveBeenCalledWith('123456');
      expect(read).toHaveBeenCalledTimes(1);
    } finally { play.mockRestore(); }
  });
  it('B·S5/05 · yalnız markette 150 ms içinde satırları tek kodda birleştirir', () => {
    vi.useFakeTimers();
    const scan = vi.fn();
    const { result } = renderHook(() => useMarketScan(scan, true));
    result.current.read('1234');
    expect(scan).toHaveBeenCalledWith('1234');
    act(() => result.current.setMarket(true));
    result.current.read('1234');
    vi.advanceTimersByTime(149);
    result.current.read('5678\r\n9000');
    expect(scan).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(150);
    expect(scan).toHaveBeenLastCalledWith('123456789000');
  });
  it('B·S5/05 · market seçimi terminal ayarıyla ortaktır, kapatınca bekleyen okuma düşer', () => {
    vi.useFakeTimers();
    const scan = vi.fn();
    const settings = renderHook(() => useTerminalOption('market'));
    const reader = renderHook(() => useMarketScan(scan, true));
    act(() => reader.result.current.setMarket(true));
    expect(settings.result.current[0]).toBe(true);
    reader.unmount();
    const reopened = renderHook(() => useMarketScan(scan, true));
    expect(reopened.result.current.market).toBe(true);
    reopened.result.current.read('1234');
    act(() => settings.result.current[1]());
    vi.advanceTimersByTime(150);
    expect(scan).not.toHaveBeenCalled();
    reopened.result.current.read('5678');
    expect(scan).toHaveBeenCalledWith('5678');
  });
  it.each([
    ['X-01/01','nl','Scan met camera'], ['X-01/02','ru','Сканировать камерой'],
    ['X-01/03','uz','Kamerada skanerlash'], ['X-01/04','pl','Skanuj kamerą'],
    ['X-01/05','ro','Scanează cu camera'], ['X-01/06','sr','Skeniraj kamerom'],
    ['A·S-15/04','en','Scan with camera'],
  ] as const)('%s · %s için kamera, PIN ve toplu adet çevirisi', (_, lang, label) => {
    expect(translate(lang, 'Kamera', 'Scan with camera')).toBe(label);
    localStorage.setItem('ik.pos.language', lang);
    render(<MultiplierDialog initial="2501" onClose={vi.fn()} onSubmit={vi.fn()} />);
    const warning = screen.getByText(/2500/);
    expect(warning).not.toHaveTextContent('Tek seferde');
    expect(translate(lang,'Yardım','Help and support')).not.toBe('Yardım');
    if (lang !== 'en') expect(warning).not.toHaveTextContent('Maximum per entry');
  });
  it('X-10/03,10 · ölçüm ve satış miktarı korunur, tekrar üç saniye engellenir', () => {
    vi.useFakeTimers();
    const submit = vi.fn();
    render(<KgDialog item={{ name: 'Ölçüm', price: 12000 }} mode="add" onClose={vi.fn()} onSubmit={submit} />);
    fireEvent.change(screen.getByLabelText(/Miktar \(kg\)/), { target: { value: '0,35056' } });
    fireEvent.click(screen.getByText('351 g · Onayla'));
    const button = screen.getByRole('button', { name: /Adisyona ekle/ });
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledWith(0.351, 0.35056);
    act(() => vi.advanceTimersByTime(2999));
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest('form')!);
    expect(submit).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1));
    expect(button).toBeEnabled();
  });
  it('X-10/04 · 2500 kabul edilir, 2501 için doğru sınır gösterilir', () => {
    render(<MultiplierDialog initial="2500" onClose={vi.fn()} onSubmit={vi.fn()} />);
    const button = screen.getByRole('button', { name: /Çarpanı ayarla/ });
    expect(button).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Adet'), { target: { value: '2501' } });
    expect(button).toBeDisabled();
    expect(screen.getByText(/en fazla 2500/)).toBeVisible();
  });
  it('C·P3-11/09 · cihaz kilidi personel kilidinden ayrılır', () => {
    expect(lockedReason(new ApiError(423,'ÖKC','TICKET_FISCAL_LOCKED'))?.kind).toBe('device');
    expect(lockedReason(new ApiError(409,'Kilit','TICKET_LOCKED'))?.kind).toBe('locked');
  });
  it('X-26/01 · site erişilirken bulut bağlantısı kesilebilir', async () => {
    const conn = new Connectivity({ probe: async () => { throw new TypeError(); }, internetProbe: async () => true });
    await conn.probeNow();
    await conn.probeNow();
    expect(conn.snapshot()).toMatchObject({ state: 'offline', internet: true, cloud: false });
  });
  it('X-26/01 · sunucu hatasında uyarı verir, ulaşılabilir sunucuda eşitlemeyi kesmez', async () => {
    const conn = new Connectivity({ probe: async () => false, internetProbe: async () => true });
    await conn.probeNow();
    expect(conn.snapshot()).toMatchObject({ state: 'online', internet: true, cloud: false });
  });
  it('X-26/06 · alt uyarı aynı mesaj için 60 saniye', () => {
    vi.useFakeTimers();
    render(<ConnectionWarning message="Bağlantı kesildi" />);
    act(() => vi.advanceTimersByTime(59999));
    expect(screen.getByRole('status')).toBeVisible();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('A06 ve A16 · kasa', () => {
  it.each(['Cihaz kodu göster', 'Aktivasyon kodu üret'])('A·P-97/10 · %s yalnız kendi onay yolundan PIN ekranına geçer', async action => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    const expiresAt = '2026-03-01T08:05:00Z';
    const api = fakeApi({
      'POST /pos/terminal/device-code': { code: '123456', proof: 'cihaz', expiresAt },
      'POST /pos/terminal/device-target': { businessName: 'Deneme', branchName: 'Şube', name: 'Kasa' },
      'POST /pos/terminal/device-pair': { deviceToken: 'ipt_elle' },
      'POST /pos/terminal/activation': { deviceToken: 'ipt_oto', expiresAt },
      'POST /pos/terminal/activation/status': { status: 'paired' },
      'GET /pos/terminal': {
        terminal: { id: 't', name: 'Kasa', businessName: 'Deneme', branchName: 'Şube', timezone: 'UTC', currency: 'TRY' },
        staff: [{ membershipId: 's', name: 'Görevli', initials: 'G', pinLength: 4 }],
      },
    });
    render(<PosScreen fetchImpl={api.fetchImpl} />);
    await act(async () => { fireEvent.click(screen.getByText(action)); });
    const manual = action === 'Cihaz kodu göster';
    if (manual) {
      await act(async () => { fireEvent.click(screen.getByText('Şubeyi kontrol et')); });
      expect(screen.getByText('Deneme / Şube / Kasa')).toBeVisible();
    }
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBeNull();
    await act(async () => {
      if (manual) fireEvent.click(screen.getByText('Bu şubeyle eşle'));
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(api.find('POST', '/pos/terminal/device-pair').map(r => r.body)).toEqual(manual ? [{ proof: 'cihaz' }] : []);
    expect(api.find('POST', '/pos/terminal/activation').map(r => r.body)).toEqual(manual ? [] : [{ code: expect.stringMatching(/^\d{6}$/) }]);
    expect(api.find('POST', '/pos/terminal/activation/status').map(r => r.body)).toEqual(manual ? [] : [{ deviceToken: 'ipt_oto' }]);
    expect(api.find('POST', '/pos/terminal/pair')).toHaveLength(0);
    expect(localStorage.getItem(POS_TERMINAL_KEY)).toBe(manual ? 'ipt_elle' : 'ipt_oto');
    expect(screen.getByAltText('Satış terminali')).toBeVisible();
  });

  it.each(['150', '40,50'])('%s üzerinden yeni giriş reddedilince eski para üstü ve kalan gösterilmez', async (old) => {
    const confirm = vi.fn();
    render(<><NumberPasteGuard /><PaymentDialog method={{ name: 'Nakit', kind: 'CASH', id: 'p', showChangeCalculator: true }} total={9415} onClose={vi.fn()} onConfirm={confirm} /></>);
    const input = screen.getByLabelText('Alınan nakit');
    fireEvent.change(input, { target: { value: old } });
    if (old === '150') expect(screen.getByLabelText('Para üstü')).toHaveTextContent('₺55,85');
    else expect(screen.getByText(/kalan ₺53,65/)).toBeVisible();

    fireEvent.paste(input, { clipboardData: { getData: () => '1\n200' } });
    expect(input).toHaveValue(old);
    expect(screen.queryByText(/kalan ₺53,65/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Para üstü')).toHaveTextContent('—');
    expect(screen.getByRole('button', { name: /Ödemeyi al/ })).toBeDisabled();
    if (old === '150') {
      fireEvent.input(input, { inputType: 'insertFromPaste', target: { value: old } });
      expect(screen.getByLabelText('Para üstü')).toHaveTextContent('₺55,85');
      fireEvent.paste(input, { clipboardData: { getData: () => '1\n200' } });
    }
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    expect(input).toHaveValue('50');
    expect(screen.getByText(/kalan ₺44,15/)).toBeVisible();
    await act(async () => { fireEvent.submit(input.closest('form')!); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith({ amount: 5000, mode: 'AMOUNT', tendered: 5000, tip: 0 });
  });

  it.each(['iPad', 'Desktop'])('%s çok hücre reddedilince boş kutu tam tahsilata dönüşmez', async (device) => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(device);
    try {
      const confirm = vi.fn();
      render(<><NumberPasteGuard /><PaymentDialog method={{ name: 'Nakit', kind: 'CASH', id: 'p', showChangeCalculator: true }} total={9415} onClose={vi.fn()} onConfirm={confirm} /></>);
      const input = screen.getByLabelText('Alınan nakit');
      const submit = screen.getByRole('button', { name: /Ödemeyi al/ });
      expect(input).toHaveAttribute('inputmode', device === 'iPad' ? 'none' : 'decimal');
      expect(fireEvent.paste(input, { clipboardData: { getData: () => '1\r\n200' } })).toBe(false);
      expect(input).toHaveValue('');
      fireEvent.submit(input.closest('form')!);
      expect(confirm).not.toHaveBeenCalled();
      expect(submit).toBeDisabled();
      fireEvent.click(screen.getByText('₺100'));
      expect(submit).toBeEnabled();
      await act(async () => { fireEvent.click(submit); });
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ amount: 9415, tendered: 10000 }));
    } finally {
      agent.mockRestore();
    }
  });
  it.each([[9,100],[10,150],[11,200]])('D·E8/%i · %i lira tek dokunuşla girilir', (_, value) => {
    render(<PaymentDialog method={{ name: 'Nakit', kind: 'CASH', id: 'p', showChangeCalculator: true }} total={9415} onClose={vi.fn()} onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByText('₺' + value));
    expect(screen.getByLabelText('Alınan nakit')).toHaveValue(String(value));
  });
  it('borcu karşılamayan hızlı tutar çıkmaz; 314,15 ₺ için 500 ve 1.000 TL çıkar', () => {
    render(<PaymentDialog method={{ name: 'Nakit', kind: 'CASH', id: 'p', showChangeCalculator: true }} total={31415} onClose={vi.fn()} onConfirm={vi.fn()} />);
    for (const small of ['₺100', '₺150', '₺200']) expect(screen.queryByText(small)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('₺1.000'));
    expect(screen.getByLabelText('Alınan nakit')).toHaveValue('1000');
    expect(screen.getByText('₺500')).toBeVisible();
  });
  it('X-03/11,12,13 · borç ve eksik bilgi gösterilir, on dakika sonra yenilenir', async () => {
    vi.useFakeTimers();
    const subscription = vi.fn().mockResolvedValueOnce({ visible: true, due: true, missing: true, payment: {
      totalKurus: 12500, currency: 'TRY', periodStart: now, periodEnd: '2026-04-01T08:00:00Z',
    } }).mockResolvedValue({ visible: true, due: false });
    render(<SubscriptionNotice api={{ subscription } as unknown as PosApi} online onFatal={() => false} />);
    await act(() => vi.advanceTimersByTimeAsync(599999));
    expect(screen.getByText(/125,00 TRY/)).toBeVisible();
    expect(screen.getByText('Fatura bilgileri eksik.')).toBeVisible();
    expect(subscription).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(subscription).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('A·P-97/05,10 · altı haneyi cihaz üretir ve yalnız cihaz anahtarı ile yoklar', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    const startActivation = vi.fn().mockResolvedValue({ deviceToken: 'ipt_test', expiresAt: '2026-03-01T08:05:00Z' });
    const activationStatus = vi.fn().mockResolvedValue({ status: 'paired' });
    const onPaired = vi.fn();
    render(<PairScreen api={{ pair: vi.fn(), startActivation, activationStatus }} onPaired={onPaired} />);
    await act(async () => { fireEvent.click(screen.getByText('Aktivasyon kodu üret')); });
    expect(startActivation).toHaveBeenCalledWith(expect.stringMatching(/^\d{6}$/));
    expect(screen.getByText(startActivation.mock.calls[0][0])).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(activationStatus).toHaveBeenCalledWith('ipt_test');
    expect(onPaired).toHaveBeenCalledWith('ipt_test');
  });
});

it('toplu adette belirsiz nokta Enter ile geçilemez ve üst sınırı aşan seçenek çıkmaz', () => {
  const submit = vi.fn();
  render(<MultiplierDialog initial="2.501" onClose={vi.fn()} onSubmit={submit} />);
  const save = screen.getByRole('button', { name: /Çarpanı ayarla/ });
  fireEvent.submit(save.closest('form')!);
  expect(submit).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '2501' })).toBeNull();
  expect(screen.getByRole('button', { name: '2,501' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Adet'), { target: { value: '2.500' } });
  fireEvent.click(screen.getByRole('button', { name: '2500' }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(save);
  expect(submit).toHaveBeenCalledExactlyOnceWith(2500);
});

it('kilogramda belirsiz nokta Enter ile geçilmez, tartıdan gelen kesin değer doğrudan geçer', async () => {
  const submit = vi.fn();
  render(<KgDialog item={{ name: 'Tatlı', price: 12000 }} mode="add" onClose={vi.fn()} onSubmit={submit}
    readScale={async () => ({ canAdd: true, weightKg: 1.235 })} />);
  const button = screen.getByRole('button', { name: /Adisyona ekle/ });
  fireEvent.change(screen.getByLabelText(/Miktar \(kg\)/), { target: { value: '1.500 kg' } });
  fireEvent.submit(button.closest('form')!);
  expect(submit).not.toHaveBeenCalled();
  expect(button).toBeDisabled();
  expect(screen.getByRole('button', { name: '1500 kg' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '1,500 kg' }));
  expect(button).toBeEnabled();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Tartıdan oku' }));
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(submit).toHaveBeenCalledExactlyOnceWith(1.235);
});
