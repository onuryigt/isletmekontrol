/** Bizim ekibin ana sayfaya koyduğu duyurular: metniyle görünür, süresi bitene kadar durur (bildirim-mobil-14). */
import { screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const note = { id: 'n1', slug: 'destek', title: 'Destek saatleri', summary: 'Yılbaşında değişiyor.', body: 'Merhaba.\n\n- Telefon 13.00\n- Yazışma 10.00', tryPath: '/panel/destek', publishedAt: '2026-12-30T08:00:00Z', coverUrl: '/api/release-notes/covers/k.webp' }; // i18n-ignore: test verisi

it('duyurunun başlığı, metni ve bağlantıları ana sayfada; kapatma düğmesi yok', async () => {
  renderApp('/panel', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /release-notes/home': { items: [note] } } });
  const box = await screen.findByRole('region', { name: 'Duyurular' });
  expect(within(box).getByRole('heading', { name: note.title })).toBeInTheDocument();
  expect(within(box).getByText('Merhaba.')).toBeInTheDocument();
  expect(within(box).getByRole('presentation')).toHaveAttribute('src', '/api/release-notes/covers/k.webp');
  expect(within(box).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Telefon 13.00', 'Yazışma 10.00']);
  expect(within(box).getByRole('link', { name: 'Dene' })).toHaveAttribute('href', '/panel/destek');
  expect(within(box).queryByRole('button')).not.toBeInTheDocument();
});

it('duyuru yoksa ya da sunucu eskiyse bölüm hiç çizilmez', async () => {
  const { api } = renderApp('/panel', { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(ownerAccess()) });
  expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
  await expect.poll(() => api.find('GET', '/release-notes/home').length).toBeGreaterThan(0);
  expect(screen.queryByRole('region', { name: 'Duyurular' })).not.toBeInTheDocument();
});
