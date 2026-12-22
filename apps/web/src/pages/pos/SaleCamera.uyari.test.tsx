import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SaleCamera } from './SaleCamera';

/**
 * Elde tutulan kamerada barkod bir karede görünür, sonrakinde kaybolur.
 * Uyarı okunabilecek kadar kalmalı; doğru barkod ise hiç beklememeli.
 */
type Frame = { rawValue: string }[];
const EMPTY: Frame = [];
const INVALID: Frame = [{ rawValue: 'ab#1' }];
const MANY: Frame = [{ rawValue: '001' }, { rawValue: '002' }];
const invalidText = /Ürün barkodu okunamadı/;
const manyText = /Birden çok barkod/;

let frame: Frame;
const detect = vi.fn(async () => frame);
const track = { stop: vi.fn(), getCapabilities: () => ({}) };
const stream = { getTracks: () => [track], getVideoTracks: () => [track] };

beforeEach(() => {
  vi.useFakeTimers();
  frame = EMPTY;
  detect.mockClear();
  track.stop.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream }, vibrate: vi.fn(), onLine: true, language: 'tr-TR', userAgent: 'test' });
  vi.stubGlobal('BarcodeDetector', class { detect = detect; });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function show(next: Frame, ms = 130) {
  frame = next;
  await wait(ms);
}
async function mount() {
  const scan = vi.fn();
  render(<SaleCamera disabled={false} market={false} onScan={scan} />);
  fireEvent.click(screen.getByLabelText('Barkod okut'));
  await wait(1);
  expect(detect).toHaveBeenCalled();
  return scan;
}

describe('satış kamerası: uyarının ekranda kalma süresi', () => {
  it.each([['geçersiz barkod', INVALID, invalidText], ['birden çok barkod', MANY, manyText]] as const)(
    '%s uyarısı ardından gelen boş karelerle hemen silinmez',
    async (_, bad, text) => {
      const scan = await mount();
      await show(bad as Frame);
      expect(screen.getByText(text)).toBeInTheDocument();
      const before = detect.mock.calls.length;
      await show(EMPTY, 500);
      expect(detect.mock.calls.length).toBeGreaterThan(before + 2);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(scan).not.toHaveBeenCalled();
    },
  );

  it('barkod uzun süre görünmezse uyarı kendiliğinden kalkar', async () => {
    await mount();
    await show(INVALID);
    await show(EMPTY, 6000);
    expect(screen.queryByText(invalidText)).toBeNull();
  });

  it('uyarı dururken gelen doğru barkod ilk karede işlenir', async () => {
    const scan = await mount();
    await show(INVALID);
    await show([{ rawValue: '8690000000012' }]);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(scan).toHaveBeenCalledWith('8690000000012');
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('boş kareden sonra gelen doğru barkod da uyarının bitmesini beklemez', async () => {
    const scan = await mount();
    await show(MANY);
    await show(EMPTY);
    await show([{ rawValue: '8690000000012' }]);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('sorun değişirse yeni uyarı eskisinin süresini beklemeden görünür', async () => {
    await mount();
    await show(MANY);
    await show(INVALID);
    expect(screen.getByText(invalidText)).toBeInTheDocument();
    expect(screen.queryByText(manyText)).toBeNull();
  });

  it('pencere kapanıp yeniden açılınca eski uyarı görünmez', async () => {
    await mount();
    await show(INVALID);
    frame = EMPTY;
    fireEvent.click(screen.getByText('Kapat'));
    await wait(1000);
    fireEvent.click(screen.getByLabelText('Barkod okut'));
    await wait(1);
    expect(screen.queryByText(invalidText)).toBeNull();
  });

  it.each(['pencere kapanırsa', 'sekme gizlenirse'])('uyarı dururken %s süren okuma satışa dönüşmez', async way => {
    const scan = await mount();
    await show(INVALID);
    let finish!: (result: Frame) => void;
    detect.mockImplementationOnce(() => new Promise<Frame>(resolve => { finish = resolve; }));
    await wait(130);
    expect(finish).toBeDefined();
    if (way === 'pencere kapanırsa') fireEvent.click(screen.getByText('Kapat'));
    else {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
      hidden.mockReturnValue(false);
    }
    const calls = detect.mock.calls.length;
    await act(async () => finish([{ rawValue: '8690000000012' }]));
    await wait(3000);
    expect(scan).not.toHaveBeenCalled();
    expect(detect).toHaveBeenCalledTimes(calls);
    expect(track.stop).toHaveBeenCalledTimes(1);
  });
});
