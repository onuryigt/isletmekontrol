import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PanelAddressBook, draftErrors, draftRows, validMobile } from './PanelAddressBook';
import { buildXlsx } from '../../../components/table/exportTable';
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

  it('adresin mahallesini gösterir ve kaydeder; yazılmamışsa alanı göndermez', async () => {
    const { post } = setup([{ ...ada, addresses: [{ ...ada.addresses[0], neighborhood: 'Caferağa' }, ada.addresses[1]] }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Deneme Müşteri Ev düzenle' }));
    const box = within(await screen.findByRole('dialog')).getByLabelText('Mahalle');
    expect(box).toHaveValue('Caferağa');
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/import', { rows: [expect.objectContaining({ addressId: 'a1', neighborhood: '' })] }));
    const blank = { key: 1, label: '', address: 'Yeni Sk. 1', note: '', location: '', contact: '', neighborhood: ' ' };
    const draft = { name: 'A', kind: 'Bireysel', phone: '05551112233' };
    expect(draftRows({ ...draft, addresses: [blank] })[0]).not.toHaveProperty('neighborhood');
    expect(draftRows({ ...draft, addresses: [{ ...blank, neighborhood: ' Osmanağa ' }] })[0]).toHaveProperty('neighborhood', 'Osmanağa');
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

  it('XLSX dosyasının satırlarını yükler; şablona uymayan dosyayı göndermez', async () => {
    const { post } = setup();
    await screen.findByText('Örnek Sk. No 1');
    const headers = ['Ad', 'Tip', 'Telefon', 'Adres', 'Not', 'Konum', 'Adres adı', 'İrtibat telefonu'];
    const pick = (title: string, head: string[], rows: (string | number | null)[][]) =>
      fireEvent.change(screen.getByLabelText('XLSX dosyası seç'), { target: { files: [new File([buildXlsx({ title, headers: head, rows }) as BlobPart], 'adresler.xlsx')] } });
    pick('Yanlış', ['Müşteri', 'Telefon'], [['Ece', '905330000011']]);
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(post).not.toHaveBeenCalledWith('/import', expect.anything());

    const listed = post.mock.calls.filter(([path]) => path === '/customers').length;
    // Excel telefonu sayıya çevirebilir; adressiz müşteri de satırdır.
    pick('Adresler', headers, [['Ece Örnek', 'Kurumsal', 5330000011, 'Birinci Sk. 1', 'Kat 2', 'Moda', 'Ev', '905330000012'], ['Gel Al', 'Bireysel', '905330000013', null, null, null, null, null]]);
    expect(await screen.findByRole('status')).toHaveTextContent('2 satır içe aktarıldı.');
    expect(post).toHaveBeenCalledWith('/import', { rows: [
      { name: 'Ece Örnek', kind: 'Kurumsal', phone: '5330000011', address: 'Birinci Sk. 1', note: 'Kat 2', location: 'Moda', label: 'Ev', contact: '905330000012' },
      { name: 'Gel Al', kind: 'Bireysel', phone: '905330000013', address: undefined, note: '', location: '', label: '', contact: '' },
    ] });
    // Liste yeniden okunur ve eski hata kalkar.
    expect(post.mock.calls.filter(([path]) => path === '/customers')).toHaveLength(listed + 1);
    expect(screen.queryByRole('alert')).toBeNull();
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
