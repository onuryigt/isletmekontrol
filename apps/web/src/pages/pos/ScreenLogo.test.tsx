import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { POS_TERMINAL_KEY, writeTerminalToken } from '../../lib/posTerminal';
import { device } from './deviceScreen';
import { ScreenLogo, usePinCover } from './ScreenLogo';

afterEach(() => {
  vi.useRealTimers();
  writeTerminalToken(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('eşleşmeden logo istemez, geçersiz görselde varsayılanı korur', async () => {
  const download = vi.spyOn(device, 'download').mockResolvedValue({ blob: new Blob(['x'], { type: 'text/html' }), filename: 'x' });
  render(<ScreenLogo fallback={<span>Kasa</span>} />);
  expect(download).not.toHaveBeenCalled();
  writeTerminalToken('first');
  await act(async () => { fireEvent(window, new StorageEvent('storage', { key: POS_TERMINAL_KEY })); });
  expect(download).toHaveBeenCalledWith('/pos/terminal/logo', 'logo');
  expect(screen.getByText('Kasa')).toBeVisible();
});

it('eski cihazın geciken logosunu göstermez, bozuk görselde PIN simgesine döner', async () => {
  writeTerminalToken('first');
  const createObjectURL = vi.fn(() => 'blob:logo');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  const image = { blob: new Blob(['x'], { type: 'image/png' }), filename: 'logo' };
  let resolve!: (result: typeof image) => void;
  vi.spyOn(device, 'download').mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValue(image);
  const { unmount } = render(<ScreenLogo fallback={<span>Kasa</span>} />);
  writeTerminalToken('second');
  fireEvent(window, new StorageEvent('storage', { key: POS_TERMINAL_KEY }));
  const logo = await screen.findByAltText('İşletme logosu');
  await act(async () => resolve(image));
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  fireEvent.error(logo);
  expect(screen.getByText('Kasa')).toBeVisible();
  unmount();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:logo');
});

it('odak değişmeden bağlantı geri gelince logoyu alır ve kioskta günceller', async () => {
  vi.useFakeTimers();
  writeTerminalToken('first');
  const createObjectURL = vi.fn().mockReturnValueOnce('blob:logo').mockReturnValueOnce('blob:next');
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL: vi.fn() }));
  const image = { blob: new Blob(['x'], { type: 'image/png' }), filename: 'logo' };
  const download = vi.spyOn(device, 'download').mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(image);
  const { unmount } = render(<ScreenLogo />);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByAltText('İşletme logosu')).toHaveAttribute('src', 'blob:logo');
  download.mockRejectedValueOnce(new TypeError('temporary'));
  await act(async () => { fireEvent(window, new Event('online')); });
  expect(screen.getByAltText('İşletme logosu')).toHaveAttribute('src', 'blob:logo');
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByAltText('İşletme logosu')).toHaveAttribute('src', 'blob:next');
  download.mockResolvedValue({ blob: new Blob(), filename: 'logo' });
  await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
  expect(screen.queryByAltText('İşletme logosu')).toBeNull();
  unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
  expect(download).toHaveBeenCalledTimes(5);
});

it('requests the paired terminal cover and clears it when unpaired', async () => {
  function Cover() { return <span>{usePinCover() || 'default'}</span>; }
  writeTerminalToken('first');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:cover', revokeObjectURL }));
  const download = vi.spyOn(device, 'download').mockResolvedValue({ blob: new Blob(['x'], { type: 'image/webp' }), filename: 'cover' });
  render(<Cover />);
  expect(await screen.findByText('blob:cover')).toBeVisible();
  expect(download).toHaveBeenCalledWith('/pos/terminal/pin-cover', 'pin-cover');
  writeTerminalToken(null);
  fireEvent(window, new StorageEvent('storage', { key: POS_TERMINAL_KEY }));
  expect(screen.getByText('default')).toBeVisible();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:cover');
});
