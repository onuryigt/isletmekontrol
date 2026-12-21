import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { categoryChain, notesForItem, scopeText } from '../../../lib/noteScope';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { WifiCards } from '../../pos/delivery/MobileMenu';
import { MenuSettings } from '../../pos/delivery/Settings';
import type { Panel } from '../../pos/delivery/types';

describe('hazır not kapsamı (9)', () => {
  const categories = [{ id: 'yemek' }, { id: 'izgara', parentId: 'yemek' }, { id: 'dongu', parentId: 'dongu2' }, { id: 'dongu2', parentId: 'dongu' }];
  const notes = [
    { id: 'a', text: 'Acısız' },
    { id: 'b', text: 'Az pişmiş', categoryIds: ['yemek'] },
    { id: 'c', text: 'Bol buz', itemIds: ['su'] },
  ];
  it('kapsamsız not her üründe, kategori notu alt kategorilerde, ürün notu yalnız o üründe çıkar', () => {
    expect(notesForItem(notes, { id: 'kofte', categoryId: 'izgara' }, categories).map((n) => n.id)).toEqual(['a', 'b']);
    expect(notesForItem(notes, { id: 'su', categoryId: null }, categories).map((n) => n.id)).toEqual(['a', 'c']);
    // Adisyon geneli notu: yalnız kapsamsız.
    expect(notesForItem(notes, null, categories).map((n) => n.id)).toEqual(['a']);
    expect([...categoryChain('dongu', categories)]).toEqual(['dongu', 'dongu2']);
  });
  it('panelde kapsam kısaca anlatılır', () => {
    const names = { items: new Map([['su', 'Su']]), categories: new Map([['yemek', 'Yemekler']]) };
    expect(scopeText(notes[0], names)).toBe('Her üründe');
    expect(scopeText({ id: 'x', text: 'x', categoryIds: ['yemek', 'yok'], itemIds: ['su', 'su'] }, names)).toBe('Yalnız: Yemekler, Silinmiş kategori, Su +1');
  });
});

describe('masa SVG ve Wi-Fi karekodu (22, 53)', () => {
  it('tek masa SVG, toplu zip ve Wi-Fi seçeneği', () => {
    const save = vi.fn(), download = vi.fn();
    const p = { items: [], receivers: [], links: [{ id: 'm', name: 'Masa 1', url: '#masa' }],
      qr: { products: [], start: '00:00', end: '00:00', theme: 'LIGHT', logo: '', cover: '' } } as unknown as Panel;
    render(<MenuSettings p={p} save={save} download={download} upload={async (file) => '/' + file.name} />);
    fireEvent.click(screen.getByLabelText('Masa 1 QR SVG indir'));
    expect(download).toHaveBeenLastCalledWith('m', 'svg');
    fireEvent.click(screen.getByText('Toplu SVG indir (zip)'));
    expect(download).toHaveBeenLastCalledWith(undefined, 'zip');
    fireEvent.click(screen.getByText('Toplu QR PDF indir'));
    expect(download).toHaveBeenLastCalledWith();
    fireEvent.click(screen.getByLabelText('Wi-Fi karekodunu menüde göster'));
    fireEvent.click(screen.getByText('Menüyü kaydet'));
    expect(save).toHaveBeenCalledWith('/menu', expect.objectContaining({ wifiQr: true }));
  });

  it('misafir Wi-Fi kartı karekodu ve şifre kopyalamayı gösterir', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<WifiCards networks={[
      { ssid: 'Kafe', label: 'Bahçe', password: 'gizli', qr: 'data:image/svg+xml;base64,AA==' },
      { ssid: 'Açık ağ', label: null, password: null, qr: 'data:image/svg+xml;base64,AA==' },
    ]} />);
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.getByText(/Bahçe/)).toBeVisible();
    fireEvent.click(screen.getByText('Şifreyi kopyala'));
    expect(writeText).toHaveBeenCalledWith('gizli');
    expect(await screen.findByText('Şifre kopyalandı')).toBeVisible();
    expect(screen.queryByText('Şifreyi kopyala')).toBeNull();
    expect(screen.getByText('Şifresiz ağ.')).toBeVisible();
  });
});

describe('kasada sadakat: puansız adisyon, üyeye geçiş, düzeltme talebi (17, 18)', () => {
  const owner = ownerAccess();
  const access = { ...owner, modules: { POS: true, LOYALTY: true }, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT', LOYALTY_MANAGE: 'ACCOUNT' } } as MyAccess;
  const ticket = { id: 't1', number: 12, createdAt: '2026-12-01T10:00:00Z', name: 'Ayşe', memberId: 'm1', total: 1000, status: 'PAID', refundedTotal: 0, mode: null, points: null, amount: 0, missingPoints: true };
  const move = { id: 'h1', memberId: 'm1', name: 'Ayşe', kind: 'EARN', amount: 60000, points: 30, createdAt: '2026-12-01T10:00:00Z', status: 'SUCCESS', correction: null };
  const routes = {
    ...signedInRoutes(access),
    'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId: BUSINESS_ID, businessName: 'Deneme' }],
    'GET /loyalty/scope': { businesses: [{ id: BUSINESS_ID, name: 'Deneme' }], items: [] },
    'GET /loyalty/program': { businessId: BUSINESS_ID, type: 'POINTS', name: 'Üyelik', active: true, stampThreshold: 10, earnRateBp: 500, discountRateBp: 1000, codeFormat: 'QR' },
    'GET /pos-admin/loyalty': { items: [], canEdit: true, qr: 'data:image/png;base64,AA==', methods: [], count: 1, balance: 30, qrTopUp: false },
    'GET /pos-admin/loyalty/records': (r: FakeRequest) => ({ items: r.query.get('view') === 'tickets' ? [ticket] : r.query.get('view') === 'history' ? [move] : [] }),
    'POST /pos-admin/loyalty/control/transactions/h1/correction': { id: 'r1', status: 'PENDING', points: -30 },
  };

  it('puansız adisyon işaretlenir, süzülür; Hareketleri üyeye süzülmüş hareketlere geçer', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes });
    await user.click(await screen.findByRole('tab', { name: 'Sadakat adisyonları' }));
    const table = await screen.findByRole('table', { name: 'Sadakat adisyonları' });
    expect(await within(table).findByText('Puan yazılmadı')).toBeVisible();
    expect(screen.getByText(/kapanışta kazanım yazılmamış/)).toBeVisible();
    await user.click(screen.getByLabelText('Yalnız puanı yazılmamış üyeli adisyonlar'));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('missing') === 'yes')).toBe(true));
    // Süzgeç değişince tablo yeniden çizilir; düğme yeniden bulunur.
    await user.click(await screen.findByRole('button', { name: 'Ayşe hareketleri' }));
    expect(await screen.findByRole('tab', { name: 'Hareketler', selected: true })).toBeVisible();
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records').some((r) => r.query.get('view') === 'history' && r.query.get('memberId') === 'm1')).toBe(true));
    expect(screen.getByText('Yalnız Ayşe gösteriliyor.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Süzgeci kaldır' }));
    await waitFor(() => expect(screen.queryByText('Yalnız Ayşe gösteriliyor.')).toBeNull());
  });

  it('hareket satırı düzeltme talebine çevrilir; tutar sınırı denetlenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/sadakat/kasa', { token: 'oturum', accountId: ACCOUNT_ID, routes });
    await user.click(await screen.findByRole('tab', { name: 'Hareketler' }));
    await user.click(await screen.findByRole('button', { name: 'Ayşe hareketi için düzeltme talebi' }));
    const dialog = await screen.findByRole('dialog');
    const size = within(dialog).getByLabelText('Düşülecek miktar');
    expect(size).toHaveValue(30);
    const send = within(dialog).getByRole('button', { name: 'Talep aç' });
    expect(send).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Neden'), 'Yanlış üyeye yazıldı');
    await user.clear(size); await user.type(size, '31');
    expect(send).toBeDisabled();
    await user.clear(size); await user.type(size, '10');
    await user.click(send);
    await waitFor(() => expect(api.find('POST', '/pos-admin/loyalty/control/transactions/h1/correction')).toHaveLength(1));
    expect(api.find('POST', '/pos-admin/loyalty/control/transactions/h1/correction')[0].body).toEqual({ businessId: BUSINESS_ID, points: -10, note: 'Yanlış üyeye yazıldı' });
    expect(await screen.findByText(/Düzeltme talebi açıldı/)).toBeVisible();
  });
});
