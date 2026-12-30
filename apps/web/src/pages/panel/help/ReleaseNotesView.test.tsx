import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { ReleaseNoteItem, ReleaseNoteList } from '../../../lib/releaseNotes';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { RELEASE_VIEW_KEY, readReleaseView } from './ReleaseNotesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const note = (over: Partial<ReleaseNoteItem> = {}): ReleaseNoteItem => ({
  id: 'n1', slug: 'stok-sayimi', title: 'Stok sayımı', summary: 'Sayım daha hızlı.', kind: 'NEW', kindLabel: 'Yeni', scope: 'PANEL', scopeLabel: 'Panel',
  moduleKey: 'STOCK', moduleLabel: 'Stok', permission: null, breaking: false, effectiveAt: null, publishedAt: '2026-12-10T09:00:00Z', relevant: true, tryPath: null, read: false, ...over,
});
const list = (items: ReleaseNoteItem[]): ReleaseNoteList => ({ items, totals: { all: items.length, unread: 1, api: 0 }, modules: [] });
const routes = () => ({
  ...signedInRoutes(ownerAccess()),
  'GET /release-notes': list([note(), note({ id: 'n2', slug: 'genel', title: 'Genel düzeltme', kind: 'FIX', kindLabel: 'Düzeltme', moduleKey: null, moduleLabel: null, read: true })]),
  'GET /release-notes/unread-count': { unread: 1, unreadRelevant: 1 },
});

const originalMatchMedia = window.matchMedia;
afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe('yenilikler görünümü', () => {
  it('kapağı olan not listede görseliyle çıkar, olmayan görselsiz kalır', async () => {
    renderApp('/panel/yenilikler', { ...signedIn, routes: { ...routes(), 'GET /release-notes': list([note({ coverUrl: '/api/release-notes/covers/k.webp' }), note({ id: 'n2', slug: 'genel', title: 'Kapaksız' })]) } });
    const [first, second] = await screen.findAllByRole('article');
    expect(within(first).getByRole('presentation')).toHaveAttribute('src', '/api/release-notes/covers/k.webp');
    expect(within(second).queryByRole('presentation')).toBeNull();
  });

  it('tablo görünümüne geçer, sütunlar doğru ve seçim tarayıcıda kalır', async () => {
    const user = userEvent.setup();
    renderApp('/panel/yenilikler', { ...signedIn, routes: routes() });
    expect(await screen.findByText('Stok sayımı')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('button', { name: 'Kart görünümü' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Tablo görünümü' }));
    const table = await screen.findByRole('table', { name: 'Yenilikler tablosu' });
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Yenilik', 'Tür', 'Modüller', 'Tarih']);
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]).getByRole('link', { name: /Stok sayımı/ })).toHaveAttribute('href', '/panel/yenilikler/stok-sayimi');
    expect(within(rows[1]).getByText('Stok')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Genel')).toBeInTheDocument();
    expect(localStorage.getItem(RELEASE_VIEW_KEY)).toBe('tablo');
    expect(readReleaseView()).toBe('tablo');
  });

  it('hatırlanan tablo seçimiyle açılır', async () => {
    localStorage.setItem(RELEASE_VIEW_KEY, 'tablo');
    renderApp('/panel/yenilikler', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('table', { name: 'Yenilikler tablosu' })).toBeInTheDocument();
  });

  it('dar ekranda tablo yerine kart gösterilir ve değiştirici gizlenir', async () => {
    localStorage.setItem(RELEASE_VIEW_KEY, 'tablo');
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    renderApp('/panel/yenilikler', { ...signedIn, routes: routes() });
    expect(await screen.findByText('Stok sayımı')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('table')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Tablo görünümü' })).toBeNull();
  });

  it('liste sayfalanır; süzgeç ilk sayfaya döner, nottan aynı sayfaya dönülür', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 25 }, (_, i) => note({ id: `n${i + 1}`, slug: `not-${i + 1}`, title: `Not ${i + 1}`, read: true }));
    renderApp('/panel/yenilikler?sayfa=9', { ...signedIn, routes: { ...routes(), 'GET /release-notes': list(many), 'GET /release-notes/not-21': { ...many[20]!, body: 'Metin', older: null, newer: null } } });
    // Olmayan sayfa son sayfaya iner; sayfa numarası süzgeç sayılmaz.
    expect(await screen.findByText('21–25 / 25')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Süzgeçleri temizle' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Not 21' }));
    await user.click(await screen.findByRole('link', { name: '‹ Yenilikler' }));
    expect(await screen.findByText('21–25 / 25')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Düzeltme' }));
    expect(await screen.findByText('1–20 / 25')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(20);
    await user.click(screen.getByRole('combobox', { name: 'Sayfa başına' }));
    await user.click(await screen.findByRole('option', { name: '10' }));
    expect(await screen.findByText('1–10 / 25')).toBeInTheDocument();
  });
});
