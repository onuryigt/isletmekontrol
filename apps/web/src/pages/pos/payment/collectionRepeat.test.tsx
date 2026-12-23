/** Satış ekranından cari tahsilatın tekrarı (docs/pos-8.md "Cari tahsilatın tekrarı"). */
import { ThemeProvider } from '@mui/material';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import { makeTheme } from '../../../theme';
import { AccountsScreen } from './AccountsScreen';
import { forgetCollections } from './collectionDraft';

afterEach(forgetCollections);

const T1 = '0c000000-0000-4000-8000-000000000001';
const T2 = '0c000000-0000-4000-8000-000000000002';
const lost = new ApiError(0, 'Sunucuya ulaşılamadı.');
const NEW = { acceptsRequestId: true, acceptsSessionId: true };

function setup(first: object = { ...NEW, drawerSessionId: T1 }) {
  const cari = { id: 'c1', name: 'Örnek Cari', balance: -50000, canDiscount: true };
  const api = {
    accounts: vi.fn(async () => ({ items: [cari] })),
    account: vi.fn(async () => ({ account: cari, entries: [], ...first }) as object),
    collect: vi.fn(async (_id: string, _body: Record<string, unknown>) => ({}) as object),
    collectionResult: vi.fn(async (_id: string) => ({ recorded: false }) as object),
  };
  const open = async () => {
    const view = render(<ThemeProvider theme={makeTheme('light')}><AccountsScreen api={api as never} open onClose={vi.fn()} /></ThemeProvider>);
    await userEvent.click(await screen.findByRole('button', { name: /Örnek Cari/ }));
    await screen.findByText('Hareket yok.');
    return view;
  };
  const bodies = () => api.collect.mock.calls.map((c) => c[1]);
  return { api, open, bodies, cari };
}
const amount = () => screen.getByLabelText('Tutar');
const take = async (text = '100') => {
  await userEvent.type(amount(), text);
  await userEvent.click(screen.getByRole('button', { name: 'Tahsil et' }));
};

describe('cari tahsilatın tekrarı', () => {
  it('istek kimliği ve görülen kasa gider; sonraki tahsilat yeni kimliktir', async () => {
    const s = setup();
    await s.open();
    await take();
    expect(await screen.findByText('₺100,00 tahsil edildi.')).toBeVisible();
    expect(s.bodies()[0]).toEqual({ amount: 10000, method: 'CASH', clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/), sessionId: T1 });
    await take();
    await waitFor(() => expect(s.bodies()).toHaveLength(2));
    expect(s.bodies()[1].clientRequestId).not.toBe(s.bodies()[0].clientRequestId);
    expect(s.api.collectionResult).not.toHaveBeenCalled();
  });

  it('yanıt kaybolur, kayıt yazılmış: bir kez başarı gösterilir, önceki kasa söylenir', async () => {
    const s = setup();
    await s.open();
    s.api.collect.mockRejectedValueOnce(lost);
    s.api.collectionResult.mockResolvedValueOnce({ recorded: true, sessionId: T2 });
    await take();
    expect(await screen.findByText('₺100,00 tahsil edildi. Tahsilat önceki kasaya yazıldı.')).toBeVisible();
    expect(s.api.collectionResult).toHaveBeenCalledWith(s.bodies()[0].clientRequestId);
    expect(s.bodies()).toHaveLength(1);
    expect(amount()).toHaveValue('');
  });

  it('sonuç bilinmiyor: alanlar kilitlenir, kapatıp açınca da aynı istek aynı kimlikle sürer', async () => {
    const s = setup();
    const view = await s.open();
    s.api.collect.mockRejectedValueOnce(lost);
    s.api.collectionResult.mockRejectedValueOnce(lost);
    await take('125,5');
    expect(await screen.findByText(/Tahsilatın sonucu alınamadı/)).toBeVisible();
    expect(amount()).toBeDisabled();
    expect(screen.getByLabelText('Not')).toBeDisabled();
    view.unmount();

    await s.open();
    expect(amount()).toHaveValue('125,50');
    expect(amount()).toBeDisabled();
    s.api.collect.mockResolvedValueOnce({ duplicate: true });
    s.api.collectionResult.mockResolvedValueOnce({ recorded: true, sessionId: T1 });
    await userEvent.click(screen.getByRole('button', { name: 'Yeniden gönder' }));
    expect(await screen.findByText('₺125,50 tahsil edildi.')).toBeVisible();
    expect(s.bodies()[1]).toEqual(s.bodies()[0]);
    expect(screen.queryByText(/Tahsilatın sonucu alınamadı/)).toBeNull();
    expect(amount()).toBeEnabled();
  });

  it('belirsiz taslakta yetki hatası kilidi açmaz; iş kuralı reddi açar ve kimlik korunur', async () => {
    const s = setup();
    await s.open();
    s.api.collect.mockRejectedValueOnce(lost).mockRejectedValueOnce(new ApiError(403, 'Yetki yok.', 'POS_ACCOUNT_NOT_ALLOWED')).mockRejectedValueOnce(new ApiError(409, 'Gün kapalı.', 'DAY_CLOSED'));
    await take();
    await userEvent.click(await screen.findByRole('button', { name: 'Yeniden gönder' }));
    expect(await screen.findByText('Yetki yok.')).toBeVisible();
    expect(amount()).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Yeniden gönder' }));
    await waitFor(() => expect(amount()).toBeEnabled());
    await userEvent.type(amount(), '5');
    await userEvent.click(screen.getByRole('button', { name: 'Tahsil et' }));
    await waitFor(() => expect(s.bodies()).toHaveLength(4));
    expect(s.bodies()[3]).toMatchObject({ clientRequestId: s.bodies()[0].clientRequestId });
  });

  it('kasa değişti: kendiliğinden gönderilmez; onaydan sonra aynı kimlik yeni kasayla gider', async () => {
    const s = setup();
    await s.open();
    s.api.collect.mockRejectedValueOnce(new ApiError(409, 'Kasa değişti.', 'POS_DRAWER_SESSION_CHANGED'));
    s.api.account.mockResolvedValue({ account: s.cari, entries: [], ...NEW, drawerSessionId: T2 });
    await take();
    expect(await screen.findByText(/kasa kapanıp yeniden açıldı/)).toBeVisible();
    expect(s.bodies()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Tahsil et' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Onayla ve kaydet' }));
    expect(await screen.findByText('₺100,00 tahsil edildi.')).toBeVisible();
    expect(s.bodies()[1]).toEqual({ ...s.bodies()[0], sessionId: T2 });
  });

  it('kasa değişince vazgeçilir: hiçbir şey gönderilmez, form açılır', async () => {
    const s = setup();
    await s.open();
    s.api.collect.mockRejectedValueOnce(new ApiError(409, 'Kasa kapandı.', 'POS_DRAWER_SESSION_CHANGED'));
    s.api.account.mockResolvedValue({ account: s.cari, entries: [], ...NEW, drawerSessionId: null });
    await take();
    expect(await screen.findByText(/Açık kasa olmadan kaydedilsin mi/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(amount()).toBeEnabled();
    expect(s.bodies()).toHaveLength(1);
  });

  it('kimlik başka kayıtta kullanılmış: hareketler yenilenir, yeni kimlik üretilir', async () => {
    const s = setup();
    await s.open();
    s.api.collect.mockRejectedValueOnce(new ApiError(409, 'x', 'REQUEST_ID_REUSED'));
    const before = s.api.account.mock.calls.length;
    await take();
    expect(await screen.findByText(/Bu tahsilat doğrulanamadı/)).toBeVisible();
    expect(s.api.account.mock.calls.length).toBe(before + 1);
    await userEvent.click(screen.getByRole('button', { name: 'Tahsil et' }));
    await waitFor(() => expect(s.bodies()).toHaveLength(2));
    expect(s.bodies()[1].clientRequestId).not.toBe(s.bodies()[0].clientRequestId);
  });

  it('eski sunucu: kimlik ve kasa gönderilmez; yanıt kaybolursa yinelenmez, kişi uyarılır', async () => {
    const s = setup({});
    await s.open();
    s.api.collect.mockRejectedValueOnce(lost);
    await take();
    expect(await screen.findByText(/Yeniden girmeden önce hareketleri kontrol edin/)).toBeVisible();
    expect(s.bodies()).toEqual([{ amount: 10000, method: 'CASH' }]);
    expect(s.api.collectionResult).not.toHaveBeenCalled();
  });

  it('kasa kapalıyken oturum gönderilmez', async () => {
    const s = setup({ ...NEW, drawerSessionId: null });
    await s.open();
    await take();
    await waitFor(() => expect(s.bodies()).toHaveLength(1));
    expect(s.bodies()[0]).not.toHaveProperty('sessionId');
  });
});
