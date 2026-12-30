/** Üyenin ziyaret değerlendirmesi: genel puan zorunlu, ürün ve servis puanı isteğe bağlı. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { SessionProvider } from '../../lib/session';
import { fakeApi } from '../../test/fakeApi';
import { RateBox } from './MemberAppExtras';

const open = (parts: boolean) => {
  const api = fakeApi({ 'POST /mobile-app/ratings': { id: 'r1' } });
  return { ...render(<QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={api.fetchImpl}><RateBox session="s" kind="VISIT" refId="f1" parts={parts} /></SessionProvider></QueryClientProvider>), api };
};

it('ürün ve servis puanı seçilirse gider; eski sunucuda sorulmaz', async () => {
  const { api, unmount } = open(true);
  expect(screen.queryByText('Servis')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: /^4 / }));
  const service = await screen.findByRole('radiogroup', { name: 'Servis' });
  fireEvent.click(service.querySelector('input[value="2"]')!);
  fireEvent.click(screen.getByRole('button', { name: 'Değerlendir' }));
  await waitFor(() => expect(api.find('POST', '/mobile-app/ratings')[0].body).toEqual({ kind: 'VISIT', refId: 'f1', stars: 4, comment: null, serviceStars: 2 }));
  unmount();
  open(false);
  fireEvent.click(screen.getByRole('radio', { name: /^4 / }));
  expect(screen.queryByRole('radiogroup', { name: 'Servis' })).not.toBeInTheDocument();
});
