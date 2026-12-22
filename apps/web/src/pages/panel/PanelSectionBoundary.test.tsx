import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { PanelSectionBoundary } from './PanelSectionBoundary';
import { renderApp } from '../../test/render';

const save = vi.fn();
vi.mock('./RolesPage', () => ({
  RolesPage: () => {
    const [saved, setSaved] = useState(false);
    if (saved) throw new Error('Özel kayıt ayrıntısı');
    return <button onClick={() => { save(); setSaved(true); }}>Rolü kaydet</button>;
  },
}));
vi.mock('./PeoplePage', () => ({ PeoplePage: () => <h1>Kişi listesi</h1> }));

afterEach(() => {
  vi.restoreAllMocks();
  save.mockClear();
});

async function failSection() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  renderApp('/panel/roller', { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(ownerAccess()) });
  await userEvent.click(await screen.findByRole('button', { name: 'Rolü kaydet' }));
  expect(await screen.findByText('Bu bölüm açılamadı.')).toBeVisible();
  expect(screen.queryByText(/Özel kayıt ayrıntısı/)).toBeNull();
}

it('tekrar deneme yalnızca bölümü açar, kayıt işlemini yinelemez', async () => {
  await failSection();
  await userEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
  expect(await screen.findByRole('button', { name: 'Rolü kaydet' })).toBeVisible();
  expect(save).toHaveBeenCalledTimes(1);
});

it('bölüm hatasından sonra menüden diğer sayfaya geçilir', async () => {
  await failSection();
  await userEvent.click(screen.getByRole('button', { name: 'Menüyü aç' }));
  const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
  await userEvent.click(within(nav).getByText('Kişiler'));
  expect(await screen.findByText('Kişi listesi')).toBeVisible();
  expect(screen.queryByText('Bu bölüm açılamadı.')).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
});

it('aynı sayfada filtre değişince sağlam formu korur, hatalı görünümden çıkar', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  function View({ broken }: { broken: boolean }) {
    if (broken) throw new Error('Geçersiz filtre');
    return <input aria-label="Not" />;
  }
  const page = (route: string, broken = false) => (
    <PanelSectionBoundary route={route}><View broken={broken} /></PanelSectionBoundary>
  );
  const { rerender } = render(page('a'));
  await userEvent.type(screen.getByLabelText('Not'), 'Salon');
  rerender(page('b'));
  expect(screen.getByLabelText('Not')).toHaveValue('Salon');
  rerender(page('c', true));
  expect(screen.getByText('Bu bölüm açılamadı.')).toBeVisible();
  rerender(page('d'));
  expect(screen.getByLabelText('Not')).toBeVisible();
});
