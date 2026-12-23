import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LANGS, readLanguage } from '../../../../scripts/i18n-lib.mjs';
import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import { buildXlsx } from '../../../components/table/exportTable';
import { setLanguage, t } from '../../../i18n';
import { ADDRESS_HEADERS } from './addressFile';
import { PanelAddressBook } from './PanelAddressBook';

const turkish = ['Ad', 'Tip', 'Telefon', 'Adres', 'Not', 'Konum', 'Adres adı', 'İrtibat telefonu'];
const row = ['Ece Örnek', 'Kurumsal', '905330000011', 'Birinci Sk. 1', '', '', 'Ev', ''];
const many = (n: number) => Array.from({ length: n }, (_, i) => [...row.slice(0, 3), 'Adres ' + i, ...row.slice(4)]);
type Body = { rows: { address?: string }[] };

async function open(importRows: (body: Body) => Promise<unknown> = async () => ({ ids: [] })) {
  const post = vi.fn(async (path: string, body?: unknown) => (path === '/customers' ? [] : importRows(body as Body)));
  render(<PanelAddressBook api={{ get: vi.fn(), post: post as never }} download={vi.fn()} />);
  await screen.findByText(t('Henüz paket müşterisi yok'));
  const input = screen.getByLabelText(t('XLSX dosyası seç'));
  const pick = (headers: string[], rows: string[][]) =>
    fireEvent.change(input, { target: { files: [new File([buildXlsx({ title: 'Adresler', headers, rows }) as BlobPart], 'adresler.xlsx')] } });
  const imports = () => post.mock.calls.filter(([path]) => path === '/import').map(([, body]) => (body as Body).rows);
  return { post, pick, imports };
}

afterEach(() => setLanguage('tr', { remember: false }));

describe('adres dosyası yükleme', () => {
  const api = join(__dirname, '../../../../../api/src');
  it.skipIf(!existsSync(api)).each(LANGS)('%s panelde inen dosya geri yüklenir', async (lang) => {
    const dict = readLanguage(api, lang).merged;
    const headers = turkish.map((h) => dict.get(h)!);
    expect(headers.slice(0, 6).join('|')).toBe(ADDRESS_HEADERS[lang]);
    const { pick, imports } = await open();
    pick(headers, [row]);
    expect(await screen.findByRole('status')).toHaveTextContent('1 satır içe aktarıldı.');
    expect(imports()).toEqual([[{ name: 'Ece Örnek', kind: 'Kurumsal', phone: '905330000011', address: 'Birinci Sk. 1', note: '', location: '', label: 'Ev', contact: '' }]]);
  });

  it('elle hazırlanmış altı sütunlu Türkçe dosya İngilizce panelde de yüklenir', async () => {
    await setLanguage('en', { remember: false });
    const { pick, imports } = await open();
    pick(turkish.slice(0, 6), [row.slice(0, 6)]);
    expect(await screen.findByRole('status')).toHaveTextContent('1 rows imported.');
    expect(imports()).toEqual([[{ name: 'Ece Örnek', kind: 'Kurumsal', phone: '905330000011', address: 'Birinci Sk. 1', note: '', location: '' }]]);
  });

  it('şablona uymayan ya da boş dosyada ne yapılacağı panel dilinde söylenir', async () => {
    const { pick, imports } = await open();
    pick(['Müşteri', 'Telefon'], [['Ece', '905330000011']]);
    expect(await screen.findByText('İndirilen adres şablonunu kullanın.')).toBeVisible();
    pick(turkish, []);
    expect(await screen.findByText('Dosyada satır yok.')).toBeVisible();
    await setLanguage('en', { remember: false });
    pick(['Müşteri', 'Telefon'], [['Ece', '905330000011']]);
    expect(await screen.findByText('Use the address template you downloaded.')).toBeVisible();
    expect(imports()).toEqual([]);
  });

  it('bozuk dosyada okuyucunun yazdığı neden görünür', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('XLSX dosyası seç'), { target: { files: [new File([new Uint8Array([0x50, 0x4b, 1, 2])], 'adresler.xlsx')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Dosya bir Excel (.xlsx) dosyası değil ya da bozuk.');
  });

  it('500 satırdan büyük dosya sunucu sınırına uygun parçalarla, sırayla ve eksiksiz gider', async () => {
    const { pick, imports } = await open();
    pick(turkish, many(501));
    expect(await screen.findByRole('status')).toHaveTextContent('501 satır içe aktarıldı.');
    expect(imports().map((r) => r.length)).toEqual([200, 200, 101]);
    expect(imports().flat().map((r) => r.address)).toEqual(many(501).map((r) => r[3]));
  });

  it('bir parça düşerse kaç satırın kaydolduğu söylenir, sonraki parçalar gönderilmez, liste yenilenir', async () => {
    let calls = 0;
    const { post, pick, imports } = await open(async () => {
      if (++calls === 2) throw new ApiError(409, 'Adres açık siparişte kullanılıyor.');
      return { ids: [] };
    });
    const listed = post.mock.calls.filter(([path]) => path === '/customers').length;
    pick(turkish, many(501));
    expect(await screen.findByRole('alert')).toHaveTextContent('İlk 200 satır kaydedildi, kalan 301 satır tamamlanmadı. Adres açık siparişte kullanılıyor. Aynı dosyayı yeniden yükleyebilirsiniz; kayıtlı adresler ikinci kez eklenmez.');
    expect(screen.queryByText(/içe aktarıldı/)).toBeNull();
    expect(imports()).toHaveLength(2);
    expect(post.mock.calls.filter(([path]) => path === '/customers')).toHaveLength(listed + 1);
    // Yeniden yükleme baştan gider ve eski uyarı kalkar.
    await waitFor(() => expect(screen.getByLabelText('XLSX dosyası seç')).toBeEnabled());
    pick(turkish, many(501));
    expect(await screen.findByRole('status')).toHaveTextContent('501 satır içe aktarıldı.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('yükleme sürerken ikinci dosya seçilemez', async () => {
    let finish: (() => void) | undefined;
    const { pick } = await open(() => new Promise((done) => { finish = () => done({ ids: [] }); }));
    pick(turkish, [row]);
    await waitFor(() => expect(screen.getByLabelText('XLSX dosyası seç')).toBeDisabled());
    await waitFor(() => expect(finish).toBeDefined());
    finish!();
    await waitFor(() => expect(screen.getByLabelText('XLSX dosyası seç')).toBeEnabled());
  });
});

it('yalnız bizim yazdığımız iletiler görünür; iç hatanın metni ekrana çıkmaz', () => {
  expect(errorText(new Error('connect ECONNREFUSED 10.0.0.4:5432'))).toBe('Bir sorun oluştu. Lütfen tekrar deneyin.');
  expect(errorText({ message: 'iç hata' })).toBe('Bir sorun oluştu. Lütfen tekrar deneyin.');
});
