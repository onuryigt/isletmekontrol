import { useTheme } from '@mui/material/styles';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, POS_LANGUAGES, type PosLanguage, type TerminalSettings } from '../../lib/posFloor';
import { LanguagePicker } from './LanguagePicker';
import { TerminalDirection } from './TerminalDirection';
import { languageNames, LanguageScope, openLanguages, terminalLanguage, useLanguage } from './terminalLanguage';

function Till() {
  const { t } = useLanguage();
  const [n, add] = useState(0);
  return <><button onClick={() => add(n + 1)}>{t('Sepet', 'Basket')} {n}</button><i data-testid="yon">{useTheme().direction}</i></>;
}
const show = (languages: PosLanguage[]) => render(<LanguageScope.Provider value={{ id: 'k1', languages }}><TerminalDirection><LanguagePicker /><Till /></TerminalDirection></LanguageScope.Provider>);

afterEach(() => { localStorage.clear(); document.documentElement.removeAttribute('dir'); });

describe('kasa dilleri', () => {
  it('Almanca, Fransızca, Arapça ve İspanyolca kendi adıyla seçilir; ayar yapılmamış işletmenin listesi değişmez', () => {
    expect(POS_LANGUAGES).toEqual(['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr', 'de', 'fr', 'ar', 'es']);
    expect(['de', 'fr', 'ar', 'es'].map((l) => languageNames[l as PosLanguage])).toEqual(['Deutsch', 'Français', 'العربية', 'Español']);
    expect(DEFAULT_SETTINGS.languages).toEqual(['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr']);
    expect(terminalLanguage('yeni', undefined)).toBe('tr');
  });

  it('tam dil listesi terminal ayarının kökünden okunur; eski sunucuda ayardaki liste geçer', () => {
    const settings = { ...DEFAULT_SETTINGS, languages: ['tr'] } as TerminalSettings['settings'];
    expect(openLanguages({ settings, languages: ['de', 'tr', 'ar'] })).toEqual(['de', 'tr', 'ar']);
    expect(openLanguages({ settings })).toEqual(['tr']);
    expect(openLanguages(undefined)).toBeUndefined();
    // Bu sürümün tanımadığı dil listeye girmez.
    expect(openLanguages({ settings, languages: ['xx' as PosLanguage, 'fr'] })).toEqual(['fr']);
  });

  it('Arapçada kasa sağdan sola döner; dil değişince ekrandaki iş kaybolmaz, kapanınca belge eskiye döner', async () => {
    document.documentElement.lang = 'tr';
    const { unmount } = show(['tr', 'ar']);
    await userEvent.click(screen.getByRole('button', { name: 'Sepet 0' }));
    expect(document.documentElement.dir || 'ltr').toBe('ltr');
    await userEvent.click(screen.getByRole('button', { name: 'العربية' }));
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
    expect(screen.getByTestId('yon')).toHaveTextContent('rtl');
    expect(screen.getByRole('button', { name: /1$/ })).not.toHaveTextContent('Sepet');
    await userEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('button', { name: 'Sepet 1' })).toBeInTheDocument();
    act(() => unmount());
    expect(document.documentElement).toHaveAttribute('lang', 'tr');
  });
});
