import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { BranchSettings } from './Settings';
import type { Panel } from './types';

const ADVICE = { days: 90, limit: 0, tours: 70, skipped: 3, usual: 12, long: 22, advice: { limit: 3, tours: 15, long: 12, otherTours: 55, otherLong: 2 } as object | null,
  sizes: [{ size: 1, tours: 20, minutes: 12, long: 0 }, { size: 5, tours: 15, minutes: 43, long: 12 }] };
const panel = (extra: object = {}) => ({ acceptsZones: true, courierLimitAdvice: true, staff: [], printPolicy: null, ...extra,
  branch: { phone: true, assign: true, requireMinutes: false, printOnAccept: false, alertMinutes: 10, minimum: 0, retention: 90, couriers: [], courierLimit: 0 } }) as unknown as Panel;
const ask = () => screen.getByRole('button', { name: 'Kuryeye kaç paket verelim?' });

it('öneri istenince okunur; sayı alana yazılır, kaydetmeden geçerli olmaz', async () => {
  const get = vi.fn(async () => ADVICE), save = vi.fn();
  render(<BranchSettings p={panel()} save={save} api={{ get, post: vi.fn() } as never} />);
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(ask());
  expect(await screen.findByText('Kurye başına en çok 3 paket deneyin.')).toBeVisible();
  expect(get).toHaveBeenCalledExactlyOnceWith('/courier-deliveries/limit');
  expect(screen.getByText(/4 ve daha çok paketle çıkılan 15 turun 12 tanesinde .* 55 turda bu sayı 2\./)).toBeVisible();
  expect(screen.getAllByRole('row').slice(1).map((x) => x.textContent)).toEqual(['12012 dk0', '5 ve üstü1543 dk12']);
  fireEvent.click(screen.getByRole('button', { name: 'Sınıra 3 yaz' }));
  expect(screen.getByLabelText(/Kurye başına en çok paket/)).toHaveValue(3);
  expect(screen.getByText(/şube kurallarını kaydedin/)).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Şube kurallarını kaydet' }));
  expect(save).toHaveBeenCalledWith('/settings', expect.objectContaining({ courierLimit: 3 }));
});

it('yeterli fark yoksa sınır önerilmez; eski sunucuda düğme yoktur', async () => {
  const view = render(<BranchSettings p={panel()} save={vi.fn()} api={{ get: vi.fn(async () => ({ ...ADVICE, advice: null })), post: vi.fn() } as never} />);
  fireEvent.click(ask());
  expect(await screen.findByText(/sınırı değiştirmeniz gerekmiyor/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Sınıra/ })).toBeNull();
  view.unmount();
  render(<BranchSettings p={panel({ courierLimitAdvice: undefined })} save={vi.fn()} api={{ get: vi.fn(), post: vi.fn() } as never} />);
  expect(screen.queryByRole('button', { name: 'Kuryeye kaç paket verelim?' })).toBeNull();
});

it('kayıtlı sınır öneriye uyuyorsa bunu yazar, yeniden önermez', async () => {
  const p = panel();
  p.branch.courierLimit = 2;
  const view = render(<BranchSettings p={p} save={vi.fn()} api={{ get: vi.fn(async () => ADVICE), post: vi.fn() } as never} />);
  fireEvent.click(ask());
  expect(await screen.findByText(/Kayıtlı sınırınız 2\. Kayıtlarda yol 3 paketten sonra uzuyor/)).toBeVisible();
  view.unmount();
  p.branch.courierLimit = 3;
  render(<BranchSettings p={p} save={vi.fn()} api={{ get: vi.fn(async () => ADVICE), post: vi.fn() } as never} />);
  fireEvent.click(ask());
  expect(await screen.findByText(/Kayıtlı sınırınız \(3\) kayıtlarınıza uyuyor/)).toBeVisible();
  expect(screen.queryByText(/yeterli kayıt yok|şube kurallarını kaydedin/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Sınıra/ })).toBeNull();
});
