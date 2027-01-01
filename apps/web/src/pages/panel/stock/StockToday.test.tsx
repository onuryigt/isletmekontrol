import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, overview, signedIn, stockAccess } from './fixtures';

const keeper = (over: Record<string, string> = {}): MyAccess => {
  const a = staffAccess();
  return { ...a, permissions: { BUSINESS_VIEW: 'BRANCH', BRANCH_VIEW: 'BRANCH', STOCK_VIEW: 'BRANCH', STOCK_ENTRY: 'BRANCH', STOCK_TRANSFER: 'BRANCH', STOCK_COUNT: 'BRANCH', ...over }, modules: { STOCK: true } } as MyAccess;
};
const tasks = {
  items: [
    { key: 'INCOMING', count: 2, late: 1, first: { no: 'TR-0007', who: 'Ana depo' }, since: '2026-10-01' },
    { key: 'REQUESTS', count: 3, late: 0, first: { no: 'TL-0002', who: 'Ece' }, since: '2026-11-01' },
  ],
};
const home = (access: MyAccess, body: object) => renderApp('/panel', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /stock/today': body } });

describe('Bugün depoda', () => {
  it('depo çalışanının ana sayfasında bekleyen iş ve kayıt düğmeleri durur; deneme süresi ve yönetemediği sayaçlar yazmaz', async () => {
    home(keeper(), tasks);
    const card = await screen.findByRole('region', { name: 'Bugün depoda' });
    const row = await within(card).findByRole('link', { name: /Teslim alınacak transfer/ });
    expect(row).toHaveTextContent('Geciken 1');
    expect(row).toHaveTextContent('Ana depo');
    // En eski kaydın günü bağlantıda: eski iş varsayılan 30 günün dışında kalmaz.
    expect(row).toHaveAttribute('href', '/panel/stok/transfer?sube=hepsi&durum=IN_TRANSIT&yon=IN&bas=2026-10-01');
    expect(within(card).getByRole('link', { name: /Karşılanacak ürün talebi/ })).toHaveAttribute('href', '/panel/stok/urun-talepleri?sube=hepsi&yon=OUT&durum=WAITING&bas=2026-11-01');
    expect(within(card).getByRole('link', { name: 'Stok girişi' })).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: 'Zayi' })).toBeNull();
    expect(screen.queryByText(/Denemenin bitmesine/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Yönet' })).toBeNull();
  });

  it('bekleyen iş yoksa ana sayfada söylenir, Stok sayfasında yer kaplamaz', async () => {
    const view = home(keeper(), { items: [] });
    expect(await screen.findByText('Bekleyen iş yok.')).toBeInTheDocument();
    view.unmount();
    const { api } = renderApp('/panel/stok/genel', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/overview': overview(), 'GET /stock/today': { items: [] } } });
    await screen.findByText('Stok değeri');
    expect(api.find('GET', '/stock/today')).not.toHaveLength(0);
    expect(screen.queryByText('Bugün depoda')).toBeNull();
  });

  it('stok işi yapamayanda istek gitmez', async () => {
    const { api } = home(keeper({ STOCK_ENTRY: '', STOCK_TRANSFER: '', STOCK_COUNT: '' }), tasks);
    await screen.findByText(/Merhaba/);
    expect(api.find('GET', '/stock/today')).toHaveLength(0);
  });
});
