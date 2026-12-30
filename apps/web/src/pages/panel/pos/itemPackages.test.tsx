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
