import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { NoteKeyboard } from '../pages/pos/NoteKeyboard';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { currentLanguage, LanguageDirection, setLanguage } from './index';

it('İngilizce panelde onay talepleri sayfasının başlığı Türkçe kalmaz', async () => {
  const access = { ...ownerAccess(), language: 'en' };
  access.permissions = { ...access.permissions, POS_APPROVE: 'ACCOUNT' };
  renderApp('/panel/satis-ekrani/onaylar', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /pos/approvals': { rows: [], branches: [] } } });
  const title = await screen.findByRole('heading', { level: 1 });
  await waitFor(() => expect(currentLanguage()).toBe('en'));
  expect(await screen.findByRole('button', { name: 'Open menu' })).toBeInTheDocument();
  expect(title).not.toHaveTextContent('Onay talepleri');
});

it('satış terminaliyle ortak bileşen panelde panelin dilinde, terminalde terminalin dilinde kalır', async () => {
  const note = <NoteKeyboard label="Mutfak" value="" onChange={() => undefined}><input aria-label="Mutfak" /></NoteKeyboard>;
  await act(() => setLanguage('fr', { remember: false }));
  render(<LanguageDirection>{note}</LanguageDirection>);
  expect(screen.getByRole('button', { name: 'Mutfak · Clavier à l’écran' })).toBeInTheDocument();
  cleanup();
  render(note);
  expect(screen.getByRole('button', { name: 'Mutfak · Ekran klavyesi' })).toBeInTheDocument();
});
