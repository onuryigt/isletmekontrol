import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
function access(model: 'SINGLE' | 'MULTI_BRANCH', permissions: MyAccess['permissions'] = { STOCK_VIEW: 'ACCOUNT' }): MyAccess {
  const a = ownerAccess();
  return { ...a, account: { ...a.account, businessModel: model }, permissions: { ...a.permissions, ...permissions } };
}
const open = (a: MyAccess, progress: unknown = reply(404, { statusCode: 404, message: 'yok' })) =>
  renderApp('/panel/stok/raporlar', { ...signedIn, routes: { ...signedInRoutes(a), 'GET /guides/progress': progress } });

describe('stok raporları listesi', () => {
  it('raporlar başlıklarıyla gelir, kart sayfayı doğru görünümde açar; şube raporu yalnız şubeli işletmede', async () => {
    open(access('MULTI_BRANCH'));
    const buy = await screen.findByRole('region', { name: 'Satın alma' });
    expect(within(buy).getByRole('link', { name: /Yıllık alış özeti/ })).toHaveAttribute('href', '/panel/stok/satin-alma?sekme=yillik');
    expect(screen.getByRole('link', { name: /Parçalama verimi/ })).toHaveAttribute('href', '/panel/stok/uretim?sekme=parcalama&gorunum=verim');
    expect(screen.getByRole('link', { name: /Şube matrisi/ })).toHaveAttribute('href', '/panel/stok/durum?gorunum=matris');
  });

  it('arama Türkçe harfe bakmaz; tek şubede şube raporları yoktur', async () => {
    open(access('SINGLE'));
    const search = await screen.findByRole('searchbox', { name: 'Rapor ara' });
    expect(screen.queryByRole('link', { name: /Şube matrisi/ })).toBeNull();
    fireEvent.change(search, { target: { value: 'yillik alis' } });
    expect(within(screen.getByRole('main')).getAllByRole('link', { name: /alış/ })).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'olmayan rapor' } });
    expect(screen.getByText('Bu aramaya uyan rapor yok')).toBeVisible();
  });
});

describe('panele ilk giriş karşılaması', () => {
  const none = { suggestionsOff: false, items: [], done: 0 };
  const row = { guideKey: 'kisiler', status: 'DONE', step: 0, remindAt: null, completedAt: null, updatedAt: '', suggest: false };
  const show = (over: Partial<MyAccess>, progress: unknown) =>
    renderApp('/panel/stok/genel', { ...signedIn, routes: { ...signedInRoutes({ ...access('SINGLE'), ...over }), 'GET /guides/progress': progress } });

  it('sahibi ile sonradan eklenen kişi ayrı söz görür; rehber kaydı olan kişi görmez', async () => {
    const a = access('SINGLE');
    const first = show({}, none);
    let box = await screen.findByRole('region', { name: 'Rehber önerisi' });
    expect(box).toHaveTextContent(`Hoş geldiniz${a.account.name} hazır.`);
    expect(within(box).getByRole('button', { name: 'Turu başlat' })).toBeEnabled();
    first.unmount();

    const second = show({ role: { id: 'r', name: 'Depo', isOwner: false } }, none);
    box = await screen.findByRole('region', { name: 'Rehber önerisi' });
    expect(box).toHaveTextContent(`${a.account.name} ekibine eklendiniz. Menüde rolünüzün (Depo) izin verdiği sayfalar görünür`);
    second.unmount();

    show({}, { ...none, items: [row] });
    box = await screen.findByRole('region', { name: 'Rehber önerisi' });
    expect(box).toHaveTextContent('Kısa bir tur ister misiniz?');
    expect(box).not.toHaveTextContent('Hoş geldiniz');
  });
});
