/** Bütün müşterilere duyuru bandı: panelin üstünde, kişi kapatana ya da süresi bitene kadar (kurulum-rapor-27). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const band = { id: 'n1', slug: 'bakim', title: 'Bu gece bakım var', summary: '03.00 ile 03.10 arasında açılmayabilir.', tone: 'WARNING' };

it('duyuru her sayfada görünür, ayrıntıya götürür; kapatınca okundu sayılır ve kalkar', async () => {
  let open = true;
  const count = () => ({ unread: open ? 1 : 0, unreadRelevant: open ? 1 : 0, banners: open ? [band] : [] });
  const { api } = renderApp('/panel/isletmeler', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: { ...signedInRoutes(ownerAccess()), 'GET /release-notes/unread-count': count, 'POST /release-notes/n1/read': () => { open = false; return count(); } },
  });
  const box = (await screen.findByText(band.title)).closest('[role="alert"]') as HTMLElement;
  expect(box).toHaveTextContent(band.summary);
  expect(within(box).getByRole('link', { name: 'Ayrıntı' })).toHaveAttribute('href', '/panel/yenilikler/bakim');
  await userEvent.click(within(box).getByRole('button', { name: 'Duyuruyu kapat' }));
  await waitFor(() => expect(screen.queryByText(band.title)).not.toBeInTheDocument());
  expect(api.find('POST', '/release-notes/n1/read')).toHaveLength(1);
});

it('bant bilgisi göndermeyen eski sunucuda panel açılır', async () => {
  renderApp('/panel/isletmeler', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /release-notes/unread-count': { unread: 0, unreadRelevant: 0 } } });
  expect(await screen.findByRole('button', { name: 'Yardım menüsü' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Duyuruyu kapat' })).not.toBeInTheDocument();
});
