/** Yan menü dilin yönüne göre içeriğin başlangıç tarafında durur; Arapçada içeriğin üstüne binmez. */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { __resetLanguageSync } from '../../components/shell/LanguageMenu';
import { setLanguage } from '../../i18n';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

beforeEach(() => {
  __resetLanguageSync();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /min-width/.test(query), media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  }));
});
afterEach(async () => { vi.unstubAllGlobals(); await setLanguage('tr'); });

describe('yan menünün tarafı', () => {
  it.each([
    ['tr', 'ltr', 'left', 'right'],
    ['ar', 'rtl', 'right', 'left'],
  ] as const)('%s: menü %s yönde başlangıç kenarına yapışır, çizgisi içeriğe bakar', async (dil, yon, taraf, karsi) => {
    renderApp('/panel/subeler', { token: 't', accountId: ACCOUNT_ID, routes: signedInRoutes({ ...ownerAccess(), language: dil }) });
    await screen.findByText('Kadıköy', undefined, { timeout: 20_000 });
    await waitFor(() => expect(document.documentElement.dir).toBe(yon));
    const kagit = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.MuiDrawer-paper');
      expect(el).not.toBeNull();
      return el!;
    });
    const css = getComputedStyle(kagit);
    expect(css.position).toBe('fixed');
    expect({ [taraf]: css[taraf], [karsi]: css[karsi] }).toEqual({ [taraf]: '0px', [karsi]: expect.stringMatching(/^(auto)?$/) });
    expect(css[karsi === 'right' ? 'borderRightWidth' : 'borderLeftWidth']).toBe('1px');
    expect(css[taraf === 'right' ? 'borderRightWidth' : 'borderLeftWidth']).not.toBe('1px');
  });
});
