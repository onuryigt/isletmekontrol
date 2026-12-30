import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { makeTheme } from '../../theme';
import { AttendanceCode } from './AttendancePanel';
import { FiscalBoundary } from './FiscalTools';
import { PairScreen } from './PairScreen';
import { LanguageScope } from './terminalLanguage';
import { ConnectionNotice, MoreMenu, PosShellContext } from './PosShell';
import { TopBar } from './TopBar';
import type { PosApi } from './posApi';
import { offlineServer, renderPos } from './offlineTestKit';

const theme = makeTheme('light');
afterEach(() => vi.useRealTimers());

it('A·P-97/05,10 · altı hane sonrasında cihaz işletme ve şubeyi onaylamadan eşlenmez', async () => {
  const target = { businessName: 'Deneme', branchName: 'Üst kat', name: 'Salon' };
  const api = {
    deviceCode: vi.fn().mockResolvedValue({ code: '123456', proof: 'gizli', expiresAt: new Date(Date.now() + 300000).toISOString() }),
    deviceTarget: vi.fn().mockResolvedValue(target),
  };
  const pair = vi.fn();
  render(<ThemeProvider theme={theme}><PairScreen api={api} onPair={pair} /></ThemeProvider>);
  fireEvent.click(screen.getByText('Cihaz kodu göster'));
  expect(await screen.findByLabelText('Cihaz kodu')).toHaveTextContent('123456');
  expect(screen.queryByText('gizli')).toBeNull();
  fireEvent.click(screen.getByText('Şubeyi kontrol et'));
  expect(await screen.findByText('Deneme / Üst kat / Salon')).toBeVisible();
  expect(pair).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByText('Bu şubeyle eşle')); });
  expect(pair).toHaveBeenCalledWith('gizli', true);
});

it('X-08/05 · mola kapalıyken giriş ve çıkış kodu çalışır', async () => {
  const api = { attendanceQr: async () => ({ shift: 'giriş', pause: null, refreshMs: 10000 }) } as unknown as PosApi;
  render(<AttendanceCode api={api} />);
  expect(await screen.findByAltText('Giriş / çıkış QR')).toBeVisible();
  expect(screen.queryByText('Mola')).toBeNull();
});

it("Bekleyen sayısı yalnız ilk sayfa doluysa alt sınır gösterir", () => {
  const bar = (count: number, limited: boolean) => <ThemeProvider theme={theme}>
    <TopBar branchName="Şube" terminalName="Terminal" staffName="Deneme" staffInitials="D" openCount={count} openCountLimited={limited} online
      onOpenTickets={vi.fn()} onRecent={vi.fn()} onLock={vi.fn()} onFloor={vi.fn()} onStockOut={vi.fn()} menu={[]} />
  </ThemeProvider>;
  const { rerender } = render(bar(99, true));
  expect(screen.getByLabelText("Bekleyenler (99+)")).toBeVisible();
  rerender(bar(120, false));
  expect(screen.getByLabelText("Bekleyenler (120)")).toBeVisible();
  rerender(bar(0, true));
  expect(screen.getByLabelText("Bekleyenler (0)")).toBeVisible();
});

it.each([360, 768, 1366])('§7/15 · %i px kilit ve bekleyenler tek dokunuş, kısa yol veya menü yardımı', async width => {
  const lock = vi.fn(), tickets = vi.fn();
  render(<ThemeProvider theme={theme}><div style={{ width }}>
    <TopBar branchName={'Şube'.repeat(14)} terminalName="Terminal" staffName="Deneme" staffInitials="D" openCount={3} online
      onOpenTickets={tickets} onRecent={vi.fn()} onLock={lock} onFloor={vi.fn()} onStockOut={vi.fn()} menu={[]} />
    <input aria-label="Yazı" />
  </div></ThemeProvider>);
  const press = (code: string, target: Window | HTMLElement = window) => fireEvent.keyDown(target, { altKey: true, code });
  fireEvent.click(screen.getByLabelText('Ekranı kilitle'));
  fireEvent.click(screen.getByLabelText('Bekleyenler (3)'));
  press('KeyL'); press('KeyB'); press('KeyB', screen.getByLabelText('Yazı'));
  expect(lock).toHaveBeenCalledTimes(2);
  expect(tickets).toHaveBeenCalledTimes(2);
  const path = within(screen.getByRole('banner')).getByRole('navigation', { name: 'Sayfa yolu' });
  expect(path).toHaveTextContent('Şube'.repeat(14) + ' / Hızlı satış');
  expect(within(path).getByText(/Hızlı satış/)).toHaveAttribute('aria-current', 'page');
  expect(path).toHaveAttribute('title', 'Şube'.repeat(14) + ' › Terminal › Hızlı satış');
});

it.each([
  [{ area: 'Salon', table: 'Masa 12', ticket: '#141' }, 'Salon › Masa 12', 'Masa 12'],
  [{ area: null, table: 'Bahçe 3', ticket: 'Ç-2' }, 'Bahçe 3', 'Bahçe 3'],
  [{ ticket: '#141' }, 'Merkez › Hızlı satış › #141', 'Kasa'],
])('Adisyon yolu konumu kısa tutar ve tam bilgiyi korur · %s', (trail, visible, heading) => {
  render(<ThemeProvider theme={theme}>
    <TopBar branchName="Merkez" terminalName="Kasa" staffName="Deneme" staffInitials="D" openCount={0} online
      modeLabel={heading === 'Kasa' ? 'Hızlı satış' : 'Masalar'} trail={trail}
      onOpenTickets={vi.fn()} onRecent={vi.fn()} onLock={vi.fn()} />
  </ThemeProvider>);
  const path = screen.getByRole('navigation', { name: 'Sayfa yolu' });
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(heading);
  expect(path.textContent).toBe(visible);
  expect(path.querySelector('[aria-current="page"]')).toHaveTextContent(visible.split(' › ').at(-1)!);
  expect(path.title).toBe(heading === 'Kasa' ? 'Merkez › Kasa › Hızlı satış › #141' : `Merkez › Kasa › Masalar › ${visible} › ${trail.ticket}`);
});

it('X-26/01 · kesintide ağ, sunucu ve akış ayrı, menü ve yardım açıkken kısayol işlemez', async () => {
  const srv = offlineServer({ replay: true });
  renderPos(srv, { signedIn: true });
  const item = await screen.findByRole('button', { name: /^Çay, ₺/ });
  srv.net.down = true;
  fireEvent.click(item);
  expect(await screen.findByText(/Sunucuya ulaşılamıyor.*Gönderilmeyen işlem/)).toBeVisible();
  fireEvent.click(screen.getByLabelText('Diğer işlemler'));
  const list = await screen.findByRole('list', { name: 'Bağlantı durumu' });
  expect(list).toHaveTextContent('Tarayıcı ağı · Bağlı');
  expect(list).toHaveTextContent('Sunucu · Ulaşılamıyor');
  expect(list).toHaveTextContent('Canlı akış');
  fireEvent.keyDown(window, { altKey: true, code: 'KeyL' });
  fireEvent.click(screen.getByText('Klavye kısayolları'));
  const dialog = await screen.findByRole('dialog', { name: 'Klavye kısayolları' });
  expect(within(dialog).getByText('F7')).toBeVisible();
  fireEvent.keyDown(window, { altKey: true, code: 'KeyL' });
  expect(dialog).toBeVisible();
});

it('A·S-15/04 · İngilizce kabukta terminal ayarları, kısayollar ve cihaz durumu çevrilir', async () => {
  render(<ThemeProvider theme={theme}><LanguageScope.Provider value={{ id: 'deneme', languages: ['en'] }}>
    <PosShellContext.Provider value={{ canManage: true, status: { internet: 'ok', bridge: 'down', device: 'none' } }}>
      <MoreMenu />
    </PosShellContext.Provider>
  </LanguageScope.Provider></ThemeProvider>);
  fireEvent.click(screen.getByLabelText('More actions'));
  expect(await screen.findByText('Terminal settings')).toBeVisible();
  expect(screen.getByLabelText('Connection status')).toHaveTextContent('Print bridge: disconnected');
  fireEvent.click(screen.getByText('Keyboard shortcuts'));
  expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveTextContent('Lock screen');
});

it('X-26/02 · köprü atanmamışsa kesinti gösterilmez', async () => {
  const post = vi.fn().mockResolvedValue({ bridgeMs: null, enabled: false, states: [] });
  const api = { fiscal: { post } } as unknown as PosApi;
  await act(async () => {
    render(<ThemeProvider theme={theme}><PosShellContext.Provider value={{ status: { internet: 'ok', bridge: 'none', device: 'none' } }}>
      <FiscalBoundary api={api}><ConnectionNotice /></FiscalBoundary>
    </PosShellContext.Provider></ThemeProvider>);
  });
  expect(post).toHaveBeenCalled();
  expect(screen.queryByRole('status')).toBeNull();
});

it('X-26/02,06 · mali cihaz kapalı olsa da köprü altıncı saniyede düşer, alt uyarı 60 saniye kalır', async () => {
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValueOnce({ bridgeMs: 6000, enabled: false, states: [] }).mockRejectedValue(new Error('Kesik'));
  const api = { fiscal: { post } } as unknown as PosApi;
  render(<ThemeProvider theme={theme}><PosShellContext.Provider value={{ status: { internet: 'ok', bridge: 'unknown', device: 'none' } }}>
    <FiscalBoundary api={api}><ConnectionNotice /></FiscalBoundary>
  </PosShellContext.Provider></ThemeProvider>);
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  await advance(0);
  await advance(5999);
  expect(screen.queryByRole('status')).toBeNull();
  await advance(1);
  expect(screen.getByRole('status')).toHaveTextContent('Köprüden yanıt yok');
  await advance(59999);
  expect(screen.getByRole('status')).toBeVisible();
  await advance(1);
  expect(screen.queryByRole('status')).toBeNull();
});
