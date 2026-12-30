/** Personel ekranı ve yazdırma sayfası doğrudan açılınca kişinin dilinde görünür; tek dilde seçici çizilmez. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { currentLanguage, setLanguage } from '../../i18n';
import { baseRoutes, completedDetail, INSPECTION_ID, managerAccess, signedIn } from '../../pages/panel/inspections/fixtures';
import { type FakeRequest, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { __resetLanguageSync } from './LanguageMenu';

const access = (language: string, languages = ['tr', 'en', 'ar'], over = {}) => {
  const base = ownerAccess();
  return { ...base, ...over, language, myLanguage: language, account: { ...base.account, defaultLanguage: 'tr', languages } };
};

afterEach(async () => {
  __resetLanguageSync();
  await setLanguage('tr', { remember: false });
});

describe('personel ekranının dili', () => {
  it('ana ekran kişinin dilinde ve yönünde açılır; dil buradan değişir', async () => {
    const user = userEvent.setup();
    let mine = 'ar';
    const { api } = renderApp('/m', { token: 'tok-1', accountId: 'acc-1', routes: { ...signedInRoutes, 'GET /me/access': () => access(mine), 'PUT /account/languages/me': (r: FakeRequest) => { mine = (r.body as { language: string }).language; return {}; } } });
    await waitFor(() => expect(document.documentElement).toHaveAttribute('dir', 'rtl'), { timeout: 10_000 });
    expect(screen.queryByText('Görevlerim')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /العربية/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'English' }));
    expect(await screen.findByText('My tasks', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(api.find('PUT', '/account/languages/me')[0].body).toEqual({ language: 'en' });
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  }, 25_000);

  it('denetim çıktısı seçili dilde açılır ve veriyi o dilde ister', async () => {
    const m = managerAccess();
    renderApp(`/denetim-raporu/${INSPECTION_ID}`, { ...signedIn, routes: { ...baseRoutes({ ...m, language: 'en' }), [`GET /inspections/${INSPECTION_ID}`]: () => ({ ...completedDetail(), summary: currentLanguage() }) } });
    expect(await screen.findByRole('article', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.queryByText('Denetim günü')).not.toBeInTheDocument();
    expect(screen.getByText('en')).toBeInTheDocument();
  }, 15_000);
});
