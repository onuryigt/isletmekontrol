import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueueReminder, RolloutHints, terminalBuild, TerminalRollout } from './TerminalRollout';

const off = vi.hoisted(() => ({
  conflicts: [] as object[], prints: [] as { status: string }[], conn: { testMode: false, browserOnline: true },
  pending: 2, kitchen: [], offline: false, openPanel: vi.fn(),
}));
vi.mock('./offline/OfflineContext', () => ({ useOffline: () => off, useOfflineOptional: () => off }));

const flags = { setupHints: true, queueStatus: true, releaseBanner: true };
const release = { enabled: true, flags, revision: 3, targetVersion: 'pilot-2027' };
const response = (value: unknown) => ({ ok: true, json: async () => value });
const tick = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const renderApp = (fetchImpl: typeof fetch, token: string | null = 'ipt-device', id = 'desk') => (
  <StrictMode>
    <TerminalRollout terminalId={id} token={token} fetchImpl={fetchImpl}>
      <div>Masalar</div><RolloutHints /><QueueReminder />
    </TerminalRollout>
  </StrictMode>
);

beforeEach(() => {
  vi.useFakeTimers();
  off.offline = false;
  off.conn.testMode = false;
  off.prints = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('uyguladığı revizyonu sonraki bildirimde doğrular, kuyruk düğmesini açar ve geri almayı uygular', async () => {
  const fetchImpl = vi.fn().mockResolvedValueOnce(response(release)).mockResolvedValue(response({ ...release, enabled: false }));
  render(renderApp(fetchImpl));
  await tick();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [path, init] = fetchImpl.mock.calls[0];
  expect(path).toMatch(/\/pos\/terminal\/rollout$/);
  expect(init.headers).toEqual({ 'X-App-Version': expect.stringMatching(/^[ -~]{1,40}$/), Authorization: 'Bearer ipt-device', 'Content-Type': 'application/json' });
  expect(JSON.parse(init.body)).toEqual({ version: terminalBuild, health: 'ok' });
  expect(terminalBuild).toMatch(/^[a-zA-Z0-9._-]{1,40}$/);
  expect(screen.getByText(/Planlanan sürüm/)).toHaveTextContent('pilot-2027');
  expect(screen.getByText(/Vardiya başında/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Bekleyen işlem 2/ }));
  expect(off.openPanel).toHaveBeenCalledTimes(1);
  await tick(299999);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ version: terminalBuild, health: 'ok', appliedRevision: 3 });
  await tick(300000);
  expect(JSON.parse(fetchImpl.mock.calls[2][1].body)).not.toHaveProperty('appliedRevision');
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/Planlanan sürüm/)).toBeNull();
  expect(screen.getByText('Masalar')).toBeVisible();
});

it('demo, eşlenmemiş, deneme kipi ve çevrimdışı terminalde istek göndermez', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(response(release));
  const view = render(renderApp(fetchImpl, null));
  await tick();
  vi.stubEnv('VITE_POS_DEMO', '1');
  view.rerender(renderApp(fetchImpl));
  await tick();
  vi.unstubAllEnvs();
  off.conn.testMode = true;
  view.rerender(renderApp(fetchImpl));
  await tick();
  off.conn.testMode = false;
  off.offline = true;
  view.rerender(renderApp(fetchImpl));
  await tick(310000);
  expect(fetchImpl).not.toHaveBeenCalled();
  off.offline = false;
  view.rerender(renderApp(fetchImpl));
  await tick();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('yazıcı hatasını dönem beklemeden bildirir, yanıt hatasında satış ve kilit akışını değiştirmez', async () => {
  const fetchImpl = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(response(release));
  const view = render(renderApp(fetchImpl));
  await tick();
  expect(screen.getByText('Masalar')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  off.prints = [{ status: 'failed' }];
  view.rerender(renderApp(fetchImpl));
  await tick();
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body).health).toBe('error');
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/Vardiya başında/)).toBeNull();
  view.rerender(renderApp(fetchImpl, null));
  expect(screen.queryByRole('button')).toBeNull();
});

it('önceki cihazın geç yanıtını ve biçimsiz hedef sürümünü yoksayar', async () => {
  let finish!: (r: unknown) => void;
  const fetchImpl = vi.fn().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue(response({ ...release, targetVersion: 'https://example.com' }));
  const view = render(renderApp(fetchImpl));
  await tick();
  view.rerender(renderApp(fetchImpl, 'ipt-other', 'other'));
  await tick();
  expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finish(response(release)));
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/Planlanan sürüm/)).toBeNull();
});

it('arka planda bekler, görünür olduğunda bir kez bildirir ve sadece açık özellikleri uygular', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const fetchImpl = vi.fn().mockResolvedValue(response({ ...release, flags: { setupHints: true, queueStatus: false, releaseBanner: false } }));
  render(renderApp(fetchImpl));
  await tick(600000);
  expect(fetchImpl).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  await tick();
  fireEvent(document, new Event('visibilitychange'));
  await tick();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Vardiya başında/)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/Planlanan sürüm/)).toBeNull();
});

it('hata sırasında seçenekleri kapatır ve düzelince yeni yanıtı bekler', async () => {
  const fetchImpl = vi.fn().mockResolvedValueOnce(response(release)).mockResolvedValue(response({ ...release, revision: 4 }));
  const view = render(renderApp(fetchImpl));
  await tick();
  expect(screen.getByText(/Vardiya başında/)).toBeVisible();
  off.prints = [{ status: 'failed' }];
  view.rerender(renderApp(fetchImpl));
  expect(screen.queryByText(/Vardiya başında/)).toBeNull();
  await tick();
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ version: terminalBuild, health: 'error', appliedRevision: 3 });
  await tick(300000);
  expect(JSON.parse(fetchImpl.mock.calls[2][1].body)).toEqual({ version: terminalBuild, health: 'error' });
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('Masalar')).toBeVisible();
  off.prints = [];
  view.rerender(renderApp(fetchImpl));
  expect(screen.queryByText(/Vardiya başında/)).toBeNull();
  await tick();
  expect(JSON.parse(fetchImpl.mock.calls[3][1].body)).toEqual({ version: terminalBuild, health: 'ok' });
  expect(screen.getByText(/Vardiya başında/)).toBeVisible();
  await tick(300000);
  expect(JSON.parse(fetchImpl.mock.calls[4][1].body).appliedRevision).toBe(4);
});

it('eşleme değişirse, yanıt biçimsizse veya bağlantı koparsa eski revizyonu onaylamaz', async () => {
  const fetchImpl = vi.fn().mockResolvedValueOnce(response(release))
    .mockResolvedValueOnce(response({ ...release, flags: { ...flags, queueStatus: 'true' } }))
    .mockResolvedValueOnce(response(release)).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(response(release));
  const view = render(renderApp(fetchImpl));
  await tick();
  view.rerender(renderApp(fetchImpl, 'ipt-replaced'));
  expect(screen.queryByText(/Vardiya başında/)).toBeNull();
  await tick();
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).not.toHaveProperty('appliedRevision');
  expect(screen.queryByText(/Vardiya başında/)).toBeNull();
  await tick(300000);
  expect(JSON.parse(fetchImpl.mock.calls[2][1].body)).not.toHaveProperty('appliedRevision');
  await tick(300000);
  expect(JSON.parse(fetchImpl.mock.calls[3][1].body).appliedRevision).toBe(3);
  expect(screen.queryByText(/Vardiya başında/)).toBeNull();
  await tick(300000);
  expect(JSON.parse(fetchImpl.mock.calls[4][1].body)).not.toHaveProperty('appliedRevision');
  expect(screen.getByText(/Vardiya başında/)).toBeVisible();
});
