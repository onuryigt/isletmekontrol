import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { DeliveryDelays, type Delays } from './DeliveryDelays';

const found: Delays = { packages: 32, skipped: 2, usual: 30, slow: { count: 8, minutes: 53, from: 53 }, main: 'WAIT', hours: { from: 19, to: 21, count: 7 }, zone: { name: 'Uzak', count: 6 },
  stages: [{ key: 'ACCEPT', usual: 1, slow: 1 }, { key: 'KITCHEN', usual: 12, slow: 14 }, { key: 'WAIT', usual: 2, slow: 22 }, { key: 'ROAD', usual: 15, slow: 16 }] };
async function show(answer: Partial<Delays> = {}) {
  const get = vi.fn(async (_path: string) => ({ ...found, ...answer }));
  render(<DeliveryDelays api={{ get, post: vi.fn() } as never} query="courier=m1&from=2027-03-01&to=2027-03-28&" />);
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Göster' }));
  await screen.findByText(/Süreler düğmelere/);
  return get;
}

it('istenince aynı süzgeçle okunur; nedeni, saati ve bölgeyi söyler', async () => {
  const get = await show();
  expect(get).toHaveBeenCalledExactlyOnceWith('/courier-deliveries/delays?courier=m1&from=2027-03-01&to=2027-03-28&');
  expect(screen.getByText('En uzun süren 8 paket genelde 53 dakikada gitti, ötekiler 30 dakikada. Fark en çok şurada: Kurye bekleme.')).toBeVisible();
  expect(screen.getByText('Bunların 7 tanesi 19.00 ile 21.00 arasında sipariş edildi.')).toBeVisible();
  expect(screen.getByText('6 tanesi Uzak bölgesine gitti.')).toBeVisible();
  expect(screen.getByRole('row', { name: 'Kurye bekleme 2 dk 22 dk' })).toBeVisible();
  expect(screen.getByText(/Adımı eksik 2 paket/)).toBeVisible();
});

it('fark küçükse neden, paket azsa süre söylemez', async () => {
  await show({ main: null, hours: null, zone: null, skipped: 0 });
  expect(screen.getByText(/Belirgin bir gecikme yok/)).toBeVisible();
  expect(screen.queryByText(/kurye daha/)).toBeNull();
});

it('az pakette daha geniş aralık ister', async () => {
  await show({ packages: 4, slow: null, usual: null, main: null, hours: null, zone: null, stages: [] });
  expect(screen.getByText(/bu aralıkta 4 paket var/)).toBeVisible();
  expect(screen.queryByRole('table')).toBeNull();
});

it('adımlara basılmıyorsa aralığı genişletmeyi önermez', async () => {
  await show({ packages: 0, skipped: 200, slow: null, usual: null, main: null, hours: null, zone: null, stages: [] });
  expect(screen.getByText(/200 pakette onay, hazır ya da yola çıktı adımı eksik/)).toBeVisible();
  expect(screen.queryByText(/Daha geniş bir aralık/)).toBeNull();
});
