import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PanelAddressBook, draftErrors, draftRows, validMobile } from './PanelAddressBook';
import type { Customer } from './types';

const ada: Customer = {
  id: 'c1', name: 'Deneme Müşteri', kind: 'Bireysel', phone: '905551112233',
  addresses: [
    { id: 'a1', label: 'Ev', address: 'Örnek Sk. No 1', note: 'Kat 2', location: '', contact: '', expiresAt: '2027-06-01T00:00:00.000Z' },
    { id: 'a2', label: 'İş', address: 'Deneme Cd. No 5', note: '', location: '', contact: '905559998877', expiresAt: '2027-06-01T00:00:00.000Z' },
  ],
};
const gelAl: Customer = { id: 'c2', name: 'Gel Al', kind: 'Kurumsal', phone: '905550000000', addresses: [] };

function setup(customers: Customer[] = [ada, gelAl]) {
  const post = vi.fn(async (path: string, _body?: unknown) => (path === '/customers' ? customers : { ids: ['c1'] }));
  const download = vi.fn();
  render(<PanelAddressBook api={{ get: vi.fn(), post: post as never }} download={download} />);
  return { post, download };
}

describe('Panel adres defteri', () => {
  it('her adresi ayrı satırda, adressiz müşteriyi de listeler', async () => {
    setup();
    expect(await screen.findByText('Örnek Sk. No 1')).toBeInTheDocument();
    expect(screen.getByText('Deneme Cd. No 5')).toBeInTheDocument();
    expect(screen.getByText('905559998877')).toBeInTheDocument();
    expect(screen.getByText('Kayıtlı adres yok')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /adres ekle/ })).toHaveLength(3);
  });

  it('boş durumda yeni müşteri düğmesi gösterir', async () => {
    setup([]);
    expect(await screen.findByText('Henüz paket müşterisi yok')).toBeInTheDocument();
  });

  it('yeni müşteriyi birden çok adresle tek istekte kaydeder', async () => {
    const { post } = setup([]);
    await screen.findByText('Henüz paket müşterisi yok');
    fireEvent.click(screen.getAllByRole('button', { name: 'Yeni müşteri' })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Ad soyad/), { target: { value: 'Yeni Kişi' } });
    fireEvent.change(within(dialog).getByLabelText(/Cep telefonu/), { target: { value: '0555 111 22 33' } });
    fireEvent.change(within(dialog).getAllByLabelText(/Açık adres/)[0], { target: { value: 'Birinci adres' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Başka adres ekle' }));
    fireEvent.change(within(dialog).getAllByLabelText(/Adres adı/)[1], { target: { value: 'İş' } });
    fireEvent.change(within(dialog).getAllByLabelText(/Açık adres/)[1], { target: { value: 'İkinci adres' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/import', expect.anything()));
    const body = post.mock.calls.find((c) => c[0] === '/import')![1] as unknown as { rows: { address: string; label: string; phone: string }[] };
    expect(body.rows).toHaveLength(2);
    expect(body.rows.map((r) => r.address)).toEqual(['Birinci adres', 'İkinci adres']);
    expect(body.rows[1].label).toBe('İş');
    expect(await screen.findByRole('status')).toHaveTextContent('2 adres kaydedildi.');
  });

  it('geçersiz telefonla kaydetmez, hatayı alanda gösterir', async () => {
    const { post } = setup([]);
    await screen.findByText('Henüz paket müşterisi yok');
    fireEvent.click(screen.getAllByRole('button', { name: 'Yeni müşteri' })[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Ad soyad/), { target: { value: 'Yeni Kişi' } });
    fireEvent.change(within(dialog).getByLabelText(/Cep telefonu/), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText(/Geçerli bir cep telefonu/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalledWith('/import', expect.anything());
  });

  it('adresi düzenlerken adres kimliğini gönderir', async () => {
    const { post } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Deneme Müşteri Ev düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Cep telefonu/)).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Açık adres/), { target: { value: 'Yeni sokak' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/import', { rows: [expect.objectContaining({ addressId: 'a1', address: 'Yeni sokak', phone: '905551112233' })] }));
  });

  it('silmeyi onay penceresiyle yapar', async () => {
    const { post } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Deneme Müşteri İş sil' }));
    const dialog = await screen.findByRole('dialog');
    expect(post).not.toHaveBeenCalledWith('/address/a2/remove', {});
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/address/a2/remove', {}));
    expect(await screen.findByRole('status')).toHaveTextContent('Adres silindi.');
  });

  it('XLSX indir düğmesi indirmeyi başlatır', async () => {
    const { download } = setup();
    await screen.findByText('Örnek Sk. No 1');
    fireEvent.click(screen.getByRole('button', { name: 'XLSX indir' }));
    expect(download).toHaveBeenCalled();
  });
});

describe('adres taslağı kuralları', () => {
  it('cep telefonu biçimlerini sunucuyla aynı biçimde tanır', () => {
    expect(validMobile('0555 111 22 33')).toBe(true);
    expect(validMobile('5551112233')).toBe(true);
    expect(validMobile('+90 (555) 111-22-33')).toBe(true);
    expect(validMobile('0212 111 22 33')).toBe(false);
    expect(validMobile('abc')).toBe(false);
  });

  it('adres alanları doluysa açık adresi ister; boş adres satırını göndermez', () => {
    const blank = { key: 1, label: '', address: '', note: '', location: '', contact: '' };
    const d = { name: 'A', kind: 'Bireysel', phone: '05551112233', addresses: [blank, { ...blank, key: 2, label: 'Ev' }] };
    expect(draftErrors(d)).toEqual({ 'address.1': 'Açık adres gerekli.' });
    expect(draftRows({ ...d, addresses: [blank] })).toEqual([{ name: 'A', kind: 'Bireysel', phone: '05551112233' }]);
  });
});
