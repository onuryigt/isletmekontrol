/** Ödemesi alınamayan abonelik: panelin her sayfasında, yalnız hesap sahibine (kurulum-rapor-27). */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TEXT = /Abonelik ödemeniz alınamadı/;
const late = (path: string, isOwner = true) => {
  const a = ownerAccess();
  a.account = { ...a.account, status: 'ACTIVE', trialEndsAt: null, paymentDue: { until: '2027-01-05T09:00:00Z' } };
  a.role = { ...a.role, isOwner };
  return renderApp(path, { ...signedIn, routes: signedInRoutes(a) });
};

describe('geciken abonelik ödemesi', () => {
  it('panelde son tarihiyle görünür ve aboneliğe götürür', async () => {
    late('/panel/isletmeler');
    const box = (await screen.findByText(TEXT)).closest('[role="alert"]') as HTMLElement;
    expect(box).toHaveTextContent('5 Ocak 2027');
    expect(within(box).getByRole('link', { name: 'Ödemeyi tamamla' })).toHaveAttribute('href', '/panel/abonelik');
  });

  it('abonelik sayfasında ve sahibi olmayana çıkmaz', async () => {
    const own = late('/panel/abonelik');
    await screen.findByRole('button', { name: 'Yardım menüsü' });
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    own.unmount();
    late('/panel/isletmeler', false);
    await screen.findByRole('button', { name: 'Yardım menüsü' });
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
  });
});

describe('eksik fatura bilgisi', () => {
  const missing = (path: string, isOwner = true) => {
    const a = ownerAccess();
    a.account = { ...a.account, status: 'ACTIVE', trialEndsAt: null, billingMissing: ['taxOffice', 'address'] };
    a.role = { ...a.role, isOwner };
    return renderApp(path, { ...signedIn, routes: signedInRoutes(a) });
  };

  it('hangi alanların eksik olduğunu yazar ve aboneliğe götürür; sahibi olmayana çıkmaz', async () => {
    const own = missing('/panel/isletmeler');
    const box = (await screen.findByText(/Fatura bilgileriniz eksik/)).closest('[role="alert"]') as HTMLElement;
    expect(box).toHaveTextContent('Vergi dairesi, Adres');
    expect(within(box).getByRole('link', { name: 'Bilgileri tamamla' })).toHaveAttribute('href', '/panel/abonelik');
    own.unmount();
    missing('/panel/isletmeler', false);
    await screen.findByRole('button', { name: 'Yardım menüsü' });
    expect(screen.queryByText(/Fatura bilgileriniz eksik/)).not.toBeInTheDocument();
  });
});
