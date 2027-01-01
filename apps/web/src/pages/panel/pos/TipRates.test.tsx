import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';

import type { ReportPage } from '../../../lib/posPayments';
import { TipRates } from './TipRates';

const rates = { offered: 320, tipped: 96, tip: 110_000, base: 1_000_000, presets: [{ rate: 5, count: 30 }, { rate: 10, count: 40 }, { rate: 15, count: 0 }], typed: 20, left: 6, add: { rate: 20, count: 18 }, unused: [15] };
const show = (over: Partial<NonNullable<ReportPage['rates']>> = {}, canEdit = true) => render(<MemoryRouter><TipRates rates={{ ...rates, ...over }} canEdit={canEdit} /></MemoryRouter>);

it('oranların kaç kez seçildiğini, eklenecek ve hiç seçilmeyen oranı yazar', () => {
  show();
  expect(screen.getByText(/^Kasada bahşiş alınabilen/)).toHaveTextContent('320 ödemenin 96 tanesinde bahşiş bırakıldı (%30). Bırakılan bahşiş hesabın ortalama %11 kadarı.');
  expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['%5: 30 kez', '%10: 40 kez', '%15: 0 kez', 'Elle yazılan: 20 kez', 'Para üstü bırakılan: 6 kez']);
  expect(screen.getByRole('alert')).toHaveTextContent('Misafirler elle en çok %20 yazdırdı (18 kez).');
  expect(screen.getByRole('alert')).toHaveTextContent('hiç seçilmeyen öneri: %15.');
  expect(screen.getByRole('link', { name: 'Oranları değiştir' })).toHaveAttribute('href', '/panel/satis-ekrani/ayarlar');
});

it('bahşiş bırakılmadıysa oran listesi, söylenecek yoksa uyarı, yetki yoksa bağlantı çizilmez', () => {
  const view = show({ tipped: 0, tip: 0, base: 0, typed: 0, add: null, unused: [] });
  expect(screen.queryByRole('list')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  view.unmount();
  show({}, false);
  expect(screen.queryByRole('link')).toBeNull();
});
