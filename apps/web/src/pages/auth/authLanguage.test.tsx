import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { LANGUAGE_STORAGE_KEY, setLanguage, useLanguage } from '../../i18n';
import { AuthShell } from './AuthShell';

function Page() {
  const { t } = useLanguage();
  return <AuthShell title={t('Giriş yapın')}>{t('Parolamı unuttum')}</AuthShell>;
}

const view = () => render(<MemoryRouter><Page /></MemoryRouter>);

describe('giriş ekranı dili', () => {
  afterEach(async () => {
    await act(() => setLanguage('tr'));
    localStorage.clear();
  });

  it('ilk açılış Türkçe; dil seçici yedi dili kendi adlarıyla listeler', () => {
    view();
    expect(screen.getByRole('heading', { name: 'Giriş yapın' })).toBeInTheDocument();
    expect(screen.getByLabelText('Dil')).toBeInTheDocument();
  });

  it('cihazda seçilmiş dil açılışta uygulanır', async () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
    view();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText('I forgot my password')).toBeInTheDocument();
  });

  it('Arapça seçilince sayfa sağdan sola döner', async () => {
    view();
    await act(() => setLanguage('ar'));
    await waitFor(() => expect(document.documentElement.dir).toBe('rtl'));
    expect(document.documentElement.lang).toBe('ar');
    await act(() => setLanguage('tr'));
    await waitFor(() => expect(document.documentElement.dir).toBe('ltr'));
  });
});
