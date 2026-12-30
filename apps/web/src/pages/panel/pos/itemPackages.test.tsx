/** Ürün paketleri: tanım, satışı kapatma, satılan paketlerde kalan hak, süre uzatma ve müşteri atama. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { ItemPackage, PackageGrant } from '../../../lib/itemPackages';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const pack = (over: Partial<ItemPackage> = {}): ItemPackage => ({ id: 'p1', menuItemId: 'm-paket', name: '10 kahve', price: 90000, itemArchived: false, items: [{ id: 'm-kahve', name: 'Kahve' }], categories: [], quantity: 10, dailyLimit: 2, validDays: 60, archived: false, sold: 4, activeCount: 3, leftTotal: 21, ...over });
const grant = (over: Partial<PackageGrant> = {}): PackageGrant => ({ id: 'g1', packageId: 'p1', name: '10 kahve', member: { id: 'u1', name: 'Ayşe', code: 'A1' }, state: 'ACTIVE', total: 10, used: 3, left: 7, dailyLimit: 2, usedToday: 0, leftToday: 2, expiresOn: '2027-03-01', daysLeft: 12, soldAt: '2026-12-01T09:00:00.000Z', ticketId: 't1', ticketNumber: 41, branch: { id: BRANCH_ID, name: 'Kadıköy' }, note: null, ...over });
const counts = { ALL: 1, ACTIVE: 1, SOON: 0, USED: 0, EXPIRED: 0, SUSPENDED: 0, UNASSIGNED: 0 };
const grants = (rows: PackageGrant[], over = {}) => ({ soonDays: 5, counts: { ...counts, ...over }, page: 0, pageSize: 50, count: rows.length, grants: rows });
const units = [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }];
const menu = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' }, categories: [{ id: 'k1', name: 'Sıcaklar', parentId: null }],
  items: [{ id: 'm-paket', name: '10 kahve' }, { id: 'm-cay', name: '10 çay' }, { id: 'm-kahve', name: 'Kahve' }, { id: 'm-eski', name: 'Eski', archived: true }],
};
const access = () => { const a = ownerAccess(); return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true, LOYALTY: true } } as MyAccess; };
const open = (extra: Record<string, unknown> = {}, tab = '') => renderApp(`/panel/satis-ekrani/urun-paketleri${tab && `?sekme=${tab}`}`, {
  token: 'tok', accountId: ACCOUNT_ID,
  routes: {
    ...signedInRoutes(access()),
    'GET /me/branches': units, 'GET /pos/menu': menu,
    'GET /pos/packages': { packages: [pack()] }, 'GET /pos/packages/grants': grants([grant()]),
    ...extra,
  } as never,
});
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }, { timeout: 5000 }));
const choose = async (label: string | RegExp, option: string) => { await userEvent.click(screen.getByRole('combobox', { name: label })); await userEvent.click(await screen.findByRole('option', { name: option })); };

const sums = { sold: 3, revenue: 24000, used: 1, usedValue: 4000, left: 8, leftValue: 20000, expired: 2, expiredValue: 8000 };
const other = { sold: 1, revenue: 5000, used: 0, usedValue: 0, left: 5, leftValue: 5000, expired: 0, expiredValue: 0 };
const report = (over = {}) => ({
  from: '2026-12-01', to: '2026-12-31', currency: 'TRY', total: { sold: 4, revenue: 29000, used: 1, usedValue: 4000, left: 13, leftValue: 25000, expired: 2, expiredValue: 8000 },
  packages: [{ id: 'p1', name: '10 kahve', ...sums }, { id: 'p2', name: '5 çay', ...other }],
  branches: [{ id: 'b1', name: 'Kadıköy', sold: 4, revenue: 29000, used: 0, usedValue: 0 }, { id: 'b2', name: 'Moda', sold: 0, revenue: 0, used: 1, usedValue: 4000 }], ...over,
});

describe('ürün paketi raporu', () => {
  const withReport = (extra = {}) => ({ 'GET /pos/packages': { packages: [pack()], report: true }, 'GET /pos/packages/report': report(), 'GET /pos/packages/report/export': 'dosya', ...extra });

  it('satılan, kullanılan, kalan ve yanan hakkın parasını paket ve şube kırılımıyla gösterir, Excel iner', async () => {
    const { api } = open(withReport());
    await userEvent.click(await screen.findByRole('tab', { name: 'Rapor' }, { timeout: 5000 }));
    const table = await screen.findByRole('table', { name: 'Paketlere göre' });
    expect(within(table).getAllByRole('row').map((r) => within(r).getAllByRole(r === within(table).getAllByRole('row')[0] ? 'columnheader' : 'cell').map((c) => c.textContent))).toEqual([
      ['Paket', 'Satılan', 'Alınan para', 'Kullanılan hak', 'Kullanılanın parası', 'Kalan hak', 'Kalanın parası', 'Yanan hak', 'Yananın parası'],
      ['10 kahve', '3', '₺240,00', '1', '₺40,00', '8', '₺200,00', '2', '₺80,00'],
      ['5 çay', '1', '₺50,00', '0', '₺0,00', '5', '₺50,00', '0', '₺0,00'],
      ['Toplam', '4', '₺290,00', '1', '₺40,00', '13', '₺250,00', '2', '₺80,00'],
    ]);
    // Bir şubede satılıp ötekinde kullanılan hak şube tablosunda ayrışır.
    expect(within(screen.getByRole('table', { name: 'Şubelere göre' })).getByRole('row', { name: /Moda/ })).toHaveTextContent('Moda0₺0,001₺40,00');
    expect(screen.getByText('13 hak · Şu an')).toBeInTheDocument();
    await click('Excel');
    await waitFor(() => expect(api.find('GET', '/pos/packages/report/export')).toHaveLength(1));
    const asked = api.find('GET', '/pos/packages/report').at(-1)!.query;
    const file = api.find('GET', '/pos/packages/report/export')[0].query;
    expect(asked.get('businessId')).toBe(BUSINESS_ID);
    expect([file.get('from'), file.get('to'), file.get('format')]).toEqual([asked.get('from'), asked.get('to'), 'xlsx']);
  });

  it('hareket yoksa söyler; bir yıldan uzun dönem istenmez; eski sunucuda sekme çıkmaz', async () => {
    const empty = open(withReport({ 'GET /pos/packages/report': report({ packages: [], branches: [] }) }), 'rapor');
    expect(await screen.findByText('Bu dönemde paket satılmadı ve kullanılmadı', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
    empty.unmount();
    const long = open(withReport(), 'rapor&bas=2025-01-01&bit=2026-01-02');
    expect(await screen.findByText('En fazla 366 gün seçin.', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(long.api.find('GET', '/pos/packages/report')).toHaveLength(0);
    long.unmount();
    open({}, 'rapor');
    expect(await screen.findByRole('article', { name: '10 kahve' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Rapor' })).toBeNull();
  });
});

describe('ürün paketleri', () => {
  it('paket tek tek alımdan ucuzsa aradaki tutarı gösterir', async () => {
    open({ 'GET /pos/packages': { packages: [pack({ separately: 120000 }), pack({ id: 'p2', name: '10 çay', separately: null })] } });
    expect(await screen.findByRole('article', { name: '10 kahve' })).toHaveTextContent(/Tek tek alınsa.*1\.200,00/);
    expect(screen.getByRole('article', { name: '10 çay' })).not.toHaveTextContent('Tek tek alınsa');
  });

  it('paketi kaydeder; paket ürünü paketle alınanlar arasında çıkmaz', async () => {
    const sent: unknown[] = [];
    open({ 'POST /pos/packages': (r: FakeRequest) => { sent.push(r.body); return sent.length === 1 ? reply(409, { code: 'PACKAGE_ITEM_TAKEN', message: 'Bu ürüne bağlı paket var.' }) : pack({ id: 'p2' }); } });
    expect(await screen.findByText('10 hak · 60 gün geçerli · Günde en çok 2', undefined, { timeout: 5000 })).toBeInTheDocument();
    await click('Ürün paketi ekle');
    await choose(/Satılan ürün/, '10 çay');
    await userEvent.click(screen.getByRole('combobox', { name: /Paketle alınanlar/ }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Sıcaklar', 'Kahve']);
    await userEvent.click(screen.getByRole('option', { name: 'Sıcaklar' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Hak sayısı/ }), '0');
    expect(screen.getByText('Hak sayısı 1 ile 1000 arasında olmalı.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.clear(screen.getByRole('textbox', { name: /Hak sayısı/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /Hak sayısı/ }), '10');
    await click('Kaydet');
    expect(await screen.findByText('Bu ürüne bağlı paket var.')).toBeInTheDocument();
    await click('Kaydet');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent[1]).toEqual({ businessId: BUSINESS_ID, menuItemId: 'm-cay', itemIds: [], categoryIds: ['k1'], quantity: 10, dailyLimit: null, validDays: null });
  }, 20_000);

  it('satışı kapatırken satılmış hakların süreceğini söyler', async () => {
    let sent: unknown;
    open({ 'POST /pos/packages/p1/archive': (r: FakeRequest) => { sent = r.body; return pack({ archived: true }); } });
    await click('Satışı kapat');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Satılmış paketler süresine kadar kullanılır/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Satışı kapat' }));
    await waitFor(() => expect(sent).toEqual({ archived: true }));
  });

  it('kalan hakkı gösterir, süreyi nedeniyle uzatır; kullanılmış pakette müşteri değişmez', async () => {
    let sent: unknown;
    open({ 'PATCH /pos/packages/grants/g1': (r: FakeRequest) => { sent = r.body; return grant(); } }, 'satilan');
    expect(await screen.findByText('7 / 10', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\|ürün/);
    expect(screen.getByRole('tab', { name: 'Paketler' })).toBeInTheDocument();
    expect(screen.getByText(/12 gün kaldı/)).toBeInTheDocument();
    await click('Ayşe 10 kahve paketini düzenle');
    expect(screen.getByText('Hakkı kullanılmış paket başka müşteriye geçirilemez.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Süresiz yap' }));
    expect(screen.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: /Neden/ }), 'Tatil');
    await click('Kaydet');
    await waitFor(() => expect(sent).toEqual({ expiresOn: null, note: 'Tatil' }));
  });

  it('müşterisi olmayan paketi üste yazar ve seçilen üyeye verir', async () => {
    let sent: unknown;
    const asked: (string | null)[] = [];
    const lost = grant({ member: null, used: 0, left: 10 });
    open({
      'GET /pos/packages/grants': (r: FakeRequest) => { asked.push(r.query.get('state')); return grants([lost], { UNASSIGNED: 1 }); },
      'GET /loyalty/members': { items: [{ id: 'u2', name: 'Mehmet', code: 'M2' }], total: 1 },
      'PATCH /pos/packages/grants/g1': (r: FakeRequest) => { sent = r.body; return grant(); },
    }, 'satilan');
    await click('Göster');
    await waitFor(() => expect(asked).toContain('UNASSIGNED'));
    await click('10 kahve paketini düzenle');
    await choose(/Müşteriyi seç/, 'Mehmet · M2');
    await userEvent.type(screen.getByRole('textbox', { name: /Neden/ }), 'Fişinden');
    await click('Kaydet');
    await waitFor(() => expect(sent).toEqual({ memberId: 'u2', note: 'Fişinden' }));
  });
});
