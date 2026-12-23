import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { DocumentList } from '../pages/pos/FiscalTools';
import { NoteKeyboard } from '../pages/pos/NoteKeyboard';
import { RequesterTable } from '../pages/pos/RequesterTable';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { currentLanguage, LanguageDirection, setLanguage } from './index';

it('İngilizce panelde onay talepleri sayfasının başlığı Türkçe kalmaz', async () => {
  const access = { ...ownerAccess(), language: 'en' };
  access.permissions = { ...access.permissions, POS_APPROVE: 'ACCOUNT' };
  renderApp('/panel/satis-ekrani/onaylar', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /pos/approvals': { rows: [], branches: [] } } });
  await waitFor(() => expect(currentLanguage()).toBe('en'));
  expect(await screen.findByRole('button', { name: 'Open menu' })).toBeInTheDocument();
  // Dil gelince sayfa yeniden kurulabilir: başlık baştan bulunur, eski öğeye bakılmaz.
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Approval requests');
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

it('eş yazılan sözcükler panelde bulundukları yerin anlamıyla çevrilir; terminalde bağlam etiketi görünmez', async () => {
  const docs = <DocumentList rows={[{ id: 'k', kind: 'BYPASS', status: 'VOID', number: 'B-1', amount: 100 } as never]} />;
  await act(() => setLanguage('en', { remember: false }));
  render(<LanguageDirection>{docs}<RequesterTable rows={[]} onSelect={() => undefined} /></LanguageDirection>);
  expect(screen.getByText(/^Outage · B-1 .* Cancelled$/)).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Expired' })).toBeInTheDocument();
  cleanup();
  render(docs);
  expect(screen.getByText(/^Kesinti · B-1 .* İptal$/)).toBeInTheDocument();
});
