import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PosUnitBranch } from '../../../lib/posPanel';
import { readCustomerFile } from '../../../lib/sheet';
import { checkCustomerFile, customerSheet } from './customerSheet';
import { LegacyCustomers } from './LegacyCustomers';

const post = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/session', () => ({ useSession: () => ({ accountId: 'acct', api: { post } }) }));
const primary = { id: 'first', businessId: 'business', businessName: 'Örnek', name: 'Merkez' } as PosUnitBranch;
const other = { ...primary, id: 'second', name: 'Moda' };
const preview = { total: 1, newCustomers: 1, newAddresses: 0, duplicates: 0, issues: [], token: 'proof', committed: false };
const file = (text: string) => new File([text], 'deneme.csv', { type: 'text/csv' });
const header = 'Ad;Telefon;Adres\r\n';
const row = 'Deneme;05000000000;Örnek';
const upload = () => screen.getByLabelText('GoPOS müşteri dosyası');
async function mount(branches = [primary]) {
  const actor = userEvent.setup();
  const ui = render(<LegacyCustomers branches={branches} />);
  await actor.click(screen.getByText('Müşterileri içe aktar'));
  return { actor, ...ui };
}
beforeEach(() => { post.mockReset().mockResolvedValue(preview); });

describe('GoPOS dosya güvenliği', () => {
  it.each([
    ['Deneme;05000000000;"eksik\n' + row, /Satır 2 .*kapanış/],
    ['Deneme;05000000000;yanlış;ayraç', /Satır 2 .*Sütun/],
    ['Deneme;05000000000;"kapalı"ek', /Satır 2 .*çift tırnak/],
  ] as const)('bozuk CSV alanlarını reddeder (%s)', async (input, message) => {
    await expect(readCustomerFile(file(header + input))).rejects.toThrow(message);
  });
  it('boş satır ve çok satırlı adreslerden sonra gerçek satır numarasıyla bildirir, göndermeden durur', async () => {
    const { actor } = await mount();
    await actor.upload(upload(), file(header + 'Deneme;05000000000;"Sokak, A, B, C\r\nDaire"\r\n\r\nHata;123;Adres'));
    await screen.findByText(/veri satırı/);
    await actor.click(screen.getByText('Önizle'));
    expect(await screen.findByText(/Satır 5 · Türkiye cep/)).toBeVisible();
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByText('Onayla ve aktar')).toBeNull();
  });
  it('aynı telefonun farklı adreslerini korur, birebir tekrarı sayar ve sonraki bölümdeki kimlik çakışmasını bulur', () => {
    const rows = [['Ad','Telefon','Adres'], ['Ali','05000000000','Ev'], ['Ali','+90 500 000 00 00','İş'], ['Ali','5000000000','ev']];
    expect(checkCustomerFile(customerSheet(rows))).toEqual({ duplicates: 1, issues: [] });
    const sheet = customerSheet([...rows, ...Array.from({ length: 497 }, () => rows[1]), ['Diğer','5000000000','Ev']]);
    expect(checkCustomerFile(sheet).issues).toEqual([{ row: 501, message: expect.stringContaining('Satır 2') }]);
  });
  it('şube değişince önizleme ve dosyayı temizler', async () => {
    const { actor } = await mount([primary, other]);
    await actor.click(screen.getByRole('combobox', { name: /Hedef şube/ }));
    await actor.click(await screen.findByRole('option', { name: /Merkez/ }));
    await actor.upload(upload(), file(header + row));
    await screen.findByText(/veri satırı/);
    await actor.click(screen.getByText('Önizle'));
    await screen.findByText('Onayla ve aktar');
    await actor.click(screen.getByRole('combobox', { name: /Hedef şube/ }));
    await actor.click(await screen.findByRole('option', { name: /Moda/ }));
    expect(screen.queryByText('Onayla ve aktar')).toBeNull();
    expect(screen.getByText('Önizle')).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('eşlemeyi değiştirince önceki jetonla kayıt oluşturamaz', async () => {
    const { actor } = await mount();
    await actor.upload(upload(), file(header + row));
    await screen.findByText(/1 veri satırı/);
    await actor.click(screen.getByText('Önizle'));
    await screen.findByText('Onayla ve aktar');
    await actor.click(screen.getByRole('combobox', { name: /^Adres$/ }));
    await actor.click(await screen.findByRole('option', { name: 'Aktarma' }));
    expect(screen.queryByText('Onayla ve aktar')).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('arka planda süresi dolmuş önizleme için kaydetme isteği göndermez', async () => {
    const { actor } = await mount();
    await actor.upload(upload(), file(header + row));
    await screen.findByText(/1 veri satırı/);
    await actor.click(screen.getByText('Önizle'));
    const button = await screen.findByText('Onayla ve aktar');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      await actor.click(button);
      expect(await screen.findByText(/Önizleme süresi doldu/)).toBeVisible();
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });
  it('hedef değişirken gelen eski önizlemeyi yeni şubede açmaz', async () => {
    let resolve!: (value: typeof preview) => void;
    post.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const { actor, rerender } = await mount();
    await actor.upload(upload(), file(header + row));
    await screen.findByText(/veri satırı/);
    await actor.click(screen.getByText('Önizle'));
    rerender(<LegacyCustomers branches={[other]} />);
    resolve(preview);
    expect(await screen.findByText('Örnek · Moda')).toBeVisible();
    expect(screen.queryByText('Onayla ve aktar')).toBeNull();
    expect(screen.getByText('Önizle')).toBeDisabled();
  });
  it('ikinci bölümde sunucu çakışmasını gerçek satırla gösterir, dosya düzeltmeye izin verir', async () => {
    post.mockResolvedValueOnce({ ...preview, total: 500, duplicates: 500, newCustomers: 0, token: null })
      .mockResolvedValueOnce({ ...preview, token: null, issues: [{ row: 1, message: 'Çakışma' }] });
    const { actor } = await mount();
    await actor.upload(upload(), file(header + (row + '\n').repeat(500) + '\nYeni;05111111111;Ev'));
    await screen.findByText(/veri satırı/);
    await actor.click(screen.getByText('Önizle'));
    await actor.click(await screen.findByText('Sonraki bölüme geç'));
    await actor.click(screen.getByText('Önizle'));
    expect(await screen.findByText('Satır 503 · 501. kayıt · Çakışma')).toBeVisible();
    expect(screen.getByText('Farklı dosya seç')).toBeEnabled();
    expect(screen.queryByText('Onayla ve aktar')).toBeNull();
  });
});
