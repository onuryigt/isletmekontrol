import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { DeliveryZones, neighborhoodsOf } from './DeliveryZones';

const near = { id: 'z1', name: 'Yakın', neighborhoods: ['Caferağa', 'Osmanağa'], minimum: 5000, fee: 2990, taxRateBp: 2000, active: true, sortOrder: 0 };
const far = { id: 'z2', name: 'Uzak', neighborhoods: ['Göztepe'], minimum: null, fee: 0, taxRateBp: 0, active: false, sortOrder: 1 };

function show(zones = [near, far], branchMinimum = 10000) {
  const api = {
    get: vi.fn(async () => ({ zonesActive: zones.some(z => z.active), zones })),
    post: vi.fn(async () => near), put: vi.fn(async () => near), delete: vi.fn(async () => ({ ok: true })),
  };
  render(<DeliveryZones api={api as never} branchMinimum={branchMinimum} />);
  return api;
}
const type = (box: HTMLElement, label: string | RegExp, value: string) => fireEvent.change(within(box).getByLabelText(label), { target: { value } });

it('bölgenin mahallelerini, ücretini ve en az sepetini gösterir; bölge sınırı yoksa şubeninki geçer', async () => {
  show();
  const rows = await screen.findAllByRole('listitem');
  expect(rows[0]).toHaveTextContent('Caferağa, Osmanağa');
  expect(rows[0]).toHaveTextContent('29,90');
  expect(rows[0]).toHaveTextContent('50,00');
  expect(rows[1]).toHaveTextContent('Kapalı');
  expect(rows[1]).toHaveTextContent('Ücretsiz');
  expect(rows[1]).toHaveTextContent('100,00');
});

it('bölge yokken adres denetimi yapılmadığını söyler', async () => {
  show([]);
  expect(await screen.findByText(/Bölge eklemezseniz her adrese sipariş alınır/)).toBeVisible();
});

it('yeni bölge TL yazılır, kuruş gider; boş en az sepet şubenin sınırıdır', async () => {
  const api = show([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Bölge ekle' }));
  const box = await screen.findByRole('dialog');
  type(box, /Bölge adı/, ' Yakın ');
  type(box, /Mahalleler/, 'Caferağa, Osmanağa\nRasimpaşa\n\nCaferağa');
  type(box, /Teslimat ücreti/, '29,90');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  // Ücretin KDV oranı seçilmeden kayıt gitmez.
  expect(await within(box).findByRole('alert')).toHaveTextContent('KDV');
  expect(api.post).not.toHaveBeenCalled();
  type(box, /KDV oranı/, '2000');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/zones', {
    name: 'Yakın', neighborhoods: ['Caferağa', 'Osmanağa', 'Rasimpaşa'], minimum: null, fee: 2990, taxRateBp: 2000, active: true,
  }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
});

it('mahalle yazmadan bütün adreslere tek ücret kaydedilir ve listede okunur', async () => {
  const api = show([{ ...near, name: 'Her yer', neighborhoods: [], everywhere: true } as never]);
  expect(await screen.findByText('Mahallesi başka bölgede yazmayan bütün adresler')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Bölge ekle' }));
  const box = await screen.findByRole('dialog');
  type(box, /Bölge adı/, 'Bütün adresler');
  type(box, /Geçerli olduğu adresler/, 'all');
  expect(within(box).queryByLabelText(/Mahalleler/)).toBeNull();
  type(box, /Teslimat ücreti/, '40');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  expect(await within(box).findByRole('alert')).toHaveTextContent('KDV');
  type(box, /KDV oranı/, '2000');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/zones', { name: 'Bütün adresler', neighborhoods: [], everywhere: true, minimum: null, fee: 4000, taxRateBp: 2000, active: true }));
});

it('yanıtı kaybolan kayıt yazılmış olabilir: liste arkada yenilenir, pencere ve yazılanlar durur', async () => {
  const api = show([]);
  api.post.mockImplementationOnce(async () => { api.get.mockResolvedValue({ zonesActive: true, zones: [near] }); throw new ApiError(0, 'Bağlantı koptu'); });
  fireEvent.click(await screen.findByRole('button', { name: 'Bölge ekle' }));
  const box = await screen.findByRole('dialog');
  type(box, /Bölge adı/, 'Yakın');
  type(box, /Mahalleler/, 'Caferağa');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  expect(await within(box).findByRole('alert')).toBeVisible();
  expect(await screen.findByText('Caferağa, Osmanağa')).toBeInTheDocument();
  expect(within(box).getByLabelText(/Bölge adı/)).toHaveValue('Yakın');
  fireEvent.click(within(box).getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
});

it('düzenlemede kaydın tamamı gider ve sıra korunur', async () => {
  const api = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Yakın bölgesini düzenle' }));
  const box = await screen.findByRole('dialog');
  type(box, /En az sepet/, '0');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/zones/z1', {
    name: 'Yakın', neighborhoods: ['Caferağa', 'Osmanağa'], minimum: 0, fee: 2990, taxRateBp: 2000, active: true, sortOrder: 0,
  }));
});

it('geçersiz tutar gitmez, sunucunun reddi pencerede kalır ve yazılan silinmez', async () => {
  const api = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Uzak bölgesini düzenle' }));
  const box = await screen.findByRole('dialog');
  type(box, /Teslimat ücreti/, 'on lira');
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  expect(await within(box).findByRole('alert')).toHaveTextContent('Teslimat ücretini TL olarak yazın');
  expect(api.put).not.toHaveBeenCalled();
  type(box, /Teslimat ücreti/, '');
  type(box, /Mahalleler/, 'Göztepe\nCaferağa');
  api.put.mockRejectedValueOnce(new ApiError(409, 'Caferağa mahallesi zaten Yakın bölgesinde.', 'DELIVERY_ZONE_OVERLAP'));
  fireEvent.click(within(box).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(within(box).getByRole('alert')).toHaveTextContent('Caferağa mahallesi zaten Yakın bölgesinde.'));
  expect(within(box).getByLabelText(/Mahalleler/)).toHaveValue('Göztepe\nCaferağa');
});

it('silme onay ister', async () => {
  const api = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Yakın bölgesini sil' }));
  expect(api.delete).not.toHaveBeenCalled();
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Bölgeyi sil' }));
  await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/zones/z1'));
});

it('mahalle listesi virgül, noktalı virgül ve satırla ayrılır; büyük küçük harf ve "Mah." eki yinelenen sayılır', () => {
  expect(neighborhoodsOf('Cumhuriyet (Şişli), Cumhuriyet Mah. (Kartal), Cumhuriyet Mah. (şişli)')).toEqual(['Cumhuriyet (Şişli)', 'Cumhuriyet Mah. (Kartal)']);
  expect(neighborhoodsOf('Caferağa Mah.; CAFERAĞA,İçerenköy\n  içerenköy  mahallesi ')).toEqual(['Caferağa Mah.', 'İçerenköy']);
});

it('ücretin KDV oranı ülkenin oranlarından seçilir', async () => {
  render(<DeliveryZones api={{ get: async () => ({ zonesActive: false, zones: [], taxRates: [0, 700, 1900] }) } as never} branchMinimum={0} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Bölge ekle' }));
  const select = within(await screen.findByRole('dialog')).getByLabelText(/KDV oranı/);
  expect([...(select as HTMLSelectElement).options].map((o) => o.value).filter(Boolean)).toEqual(['0', '700', '1900']);
});
