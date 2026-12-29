import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const access = (on: boolean) => {
  const a = ownerAccess();
  return { ...a, modules: { ...a.modules, POS: true, LOYALTY: on } } as MyAccess;
};
const URL = '/panel/sadakat/tanitim';

describe('sadakat tanıtımı', () => {
  it('menüden açılır, üç tür kart örneğiyle görünür, modül sayfasına götürür', async () => {
    renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(access(false)), 'GET /modules': [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    await userEvent.click(within(nav).getByRole('link', { name: /^Sadakat.*paketinizde yok/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(URL));
    const card = () => screen.getByRole('region', { name: 'Telefonda ön izleme' });
    expect(await screen.findByText('6 / 10 damga')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Para puan' }));
    expect(within(card()).getByText('120 puan')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Yüzde indirim' }));
    expect(within(card()).getByText('%10 indirim')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sadakat modülünü incele' })).toHaveAttribute('href', '/panel/ayarlar/moduller?modul=LOYALTY');
  });

  it('modülü açık hesap programa gider; yetkisiz kişi tanıtımı görmez', async () => {
    const first = renderApp(URL, { ...signedIn, routes: signedInRoutes(access(true)) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/sadakat/program'));
    first.unmount();
    renderApp(URL, { ...signedIn, routes: signedInRoutes(staffAccess()) });
    await waitFor(() => expect(screen.queryByText('Her alışverişte bir damga')).toBeNull());
  });
});
