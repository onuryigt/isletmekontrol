import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { cropRect, WideCrop } from './WideCrop';

const drawImage = vi.fn(), fillRect = vi.fn();
let size: [number, number];
beforeEach(() => {
  Object.assign(URL, { createObjectURL: () => 'blob:genis', revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, fillRect } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb, type) {
    size = [this.width, this.height];
    cb(new Blob(['x'], { type }));
  });
});
afterEach(() => { vi.restoreAllMocks(); drawImage.mockClear(); });

const open = (w: number, h: number) => {
  const onDone = vi.fn(), onClose = vi.fn();
  render(<WideCrop file={new File(['a'], 'masa.png', { type: 'image/png' })} onDone={onDone} onClose={onClose} />);
  const img = screen.getByRole('img', { name: 'Kırpılacak görsel' });
  Object.defineProperties(img, { naturalWidth: { value: w }, naturalHeight: { value: h } });
  fireEvent.load(img);
  return { onDone, onClose, img };
};

it('çerçeve hep 7:2 oranında ve görselin içinde kalır', () => {
  expect(cropRect(1400, 1000, 1, 0.5, 0.5)).toEqual({ x: 0, y: 300, width: 1400, height: 400 });
  expect(cropRect(1400, 1000, 2, 1, 0)).toEqual({ x: 700, y: 0, width: 700, height: 200 });
  // Çok geniş görselde yükseklik sınırlar.
  expect(cropRect(3500, 200, 1, 0, 1)).toEqual({ x: 0, y: 0, width: 700, height: 200 });
});

it('seçilen bölge en çok 1050x300 olarak JPEG yazılır', async () => {
  const { onDone, img } = open(2800, 2000);
  fireEvent.change(screen.getByRole('slider', { name: 'Yakınlık' }), { target: { value: 2 } });
  fireEvent.change(screen.getByRole('slider', { name: 'Yukarı ve aşağı' }), { target: { value: 100 } });
  await userEvent.click(screen.getByRole('button', { name: 'Kırp ve yükle' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(drawImage).toHaveBeenCalledWith(img, 700, 1600, 1400, 400, 0, 0, 1050, 300);
  expect(size).toEqual([1050, 300]);
  const file = onDone.mock.calls[0][0] as File;
  expect([file.name, file.type]).toEqual(['masa.jpg', 'image/jpeg']);
});

it('küçük görsel büyütülmez; vazgeçince yükleme olmaz', async () => {
  const { onDone, onClose } = open(700, 500);
  await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Kırp ve yükle' }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(size).toEqual([700, 200]);
});

it('açılamayan dosya söylenir, yüklenmez', () => {
  render(<WideCrop file={new File(['a'], 'bozuk.png', { type: 'image/png' })} onDone={vi.fn()} onClose={vi.fn()} />);
  fireEvent.error(screen.getByRole('img', { name: 'Kırpılacak görsel' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Görsel açılamadı');
  expect(screen.getByRole('button', { name: 'Kırp ve yükle' })).toBeDisabled();
});
