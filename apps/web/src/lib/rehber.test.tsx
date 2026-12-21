/**
 * Rehber kapsamı (Kardo üstünlük, rehber): menüdeki sayfaların turları,
 * menüden türeyen sayfa tanıtımı, isteğe bağlı adımın atlanması, bölüm
 * bölüm tamamlanma ve Rehberler sayfasındaki yarıda kalanlar ile ekip durumu.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { NAV_GROUPS, navFor } from '../pages/panel/PanelLayout';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { findTour, introTourFor, pageTourFor, pathSlug, sectionProgress, TOUR_SECTIONS, TOURS } from './guides';

const KEY_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

describe('tur listesi', () => {
  it('anahtarlar sunucunun kabul ettiği biçimde, benzersiz; her tur en az iki adım', () => {
    expect(new Set(TOURS.map((t) => t.key)).size).toBe(TOURS.length);
    for (const t of TOURS) {
      expect(t.key, t.key).toMatch(KEY_RE);
      expect(t.key.length).toBeLessThanOrEqual(60);
      expect(t.steps.length, t.key).toBeGreaterThanOrEqual(2);
      expect(TOUR_SECTIONS).toContain(t.section);
      for (const s of t.steps) expect(s.optional && !s.target, `${t.key}: hedefsiz isteğe bağlı adım`).toBeFalsy();
    }
  });

  it('istenen bütün bölümlerde tur var', () => {
    const want = ['Başlangıç', 'Anasayfa', 'Menü', 'Stok', 'Salon', 'POS ayarları', 'Sadakat', 'Abonelik', 'Muhasebe', 'Personel', 'Raporlar'] as const;
    for (const sec of want) expect(TOURS.some((t) => t.section === sec), sec).toBe(true);
  });

  it('her turun yolu menüdeki bir sayfaya gider (yazım hatası yok)', () => {
    const paths = new Set(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to)));
    paths.add('/panel/satis-raporlari/price-changes');
    paths.add('/panel/satis-raporlari/items');
    for (const t of TOURS) expect(paths.has(t.path), `${t.key}: ${t.path}`).toBe(true);
  });

  it('sahibin menüsündeki her sayfanın elle yazılmış turu var; alt sayfada tanıtım çıkar', () => {
    const access = ownerAccess();
    const groups = navFor(access).groups;
    const items = groups.flatMap((g) => g.items).filter((i) => !i.to.startsWith('/pos'));
    const withTour = items.filter((i) => TOURS.some((t) => t.path === i.to));
    expect(items.filter((i) => !withTour.includes(i)).map((i) => i.to)).toEqual([]);
    for (const i of items) expect(pageTourFor(access, i.to, groups), i.to).toBeTruthy();
  });
});

describe('sayfa tanıtımı', () => {
  const groups = [{ id: 'genel', label: 'Genel', items: [{ to: '/panel/akis', label: 'Durum akışı', section: 'Kayıtlar' }] }];

  it('menü kaydından türer, anahtarı ASCII, adımlar isteğe bağlı', () => {
    const t = introTourFor(groups, '/panel/akis/')!;
    expect(t).toMatchObject({ key: 'sayfa-akis', title: 'Durum akışı', path: '/panel/akis', intro: true });
    expect(t.steps[0]!.text).toContain('Genel › Kayıtlar');
    expect(t.steps.filter((s) => s.optional).length).toBe(3);
    expect(pathSlug('/panel/şikâyet/çağrı')).toBe('sikayet-cagri');
    expect(introTourFor(groups, '/panel/yok')).toBeUndefined();
  });

  it('olayla gelen anahtar elle yazılmış turu ya da bulunulan sayfanın tanıtımını bulur', () => {
    const access = ownerAccess();
    expect(findTour(access, 'kisiler', '/panel/akis', groups)?.path).toBe('/panel/kisiler');
    expect(findTour(access, 'sayfa-akis', '/panel/akis', groups)?.intro).toBe(true);
    expect(findTour(access, 'sayfa-akis', '/panel/kisiler', groups)).toBeUndefined();
    expect(pageTourFor(undefined, '/panel/akis', groups)).toBeUndefined();
  });
});

describe('tamamlanma', () => {
  it('bölüm bölüm biten ve yarıda kalan sayısı', () => {
    const tours = TOURS.filter((t) => t.section === 'Stok');
    const row = (guideKey: string, status: 'DONE' | 'STARTED') => ({ guideKey, status, step: 1, remindAt: null, completedAt: null, updatedAt: '2026-12-21T00:00:00Z', suggest: false });
    const p = sectionProgress(tours, { suggestionsOff: false, done: 1, items: [row(tours[0]!.key, 'DONE'), row(tours[1]!.key, 'STARTED')] });
    expect(p).toEqual([{ section: 'Stok', total: tours.length, done: 1, started: 1 }]);
  });
});

describe('Rehberler sayfası', () => {
  it('yarıda kalanları kaldığı adımla, bölüm sayaçlarını ve sahibe ekip durumunu gösterir', async () => {
    const started = { guideKey: 'kisiler', status: 'STARTED', step: 2, remindAt: null, completedAt: null, updatedAt: '2026-12-21T09:00:00Z', suggest: false };
    renderApp('/panel/rehberler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /guides/progress': { suggestionsOff: true, items: [started], done: 0 },
        'GET /guides/team': [{ membershipId: 'm1', name: 'Deneme Kişi', role: 'Personel', done: ['kabuk'], started: [], skipped: 2, lastActivityAt: null }],
      },
    });
    const list = await screen.findByRole('list', { name: 'Yarıda kalan rehberler' });
    expect(within(list).getByText(/3\. adımda kaldı/)).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /turuna devam et/ })).toBeInTheDocument();
    const team = await screen.findByRole('table', { name: 'Ekibin rehber durumu' });
    expect(within(team).getByText('Deneme Kişi')).toBeInTheDocument();
    expect(within(team).getByText(`1 / ${TOURS.length}`)).toBeInTheDocument();
    expect(screen.getAllByText(/\d+ \/ \d+ tamamlandı/).length).toBeGreaterThan(5);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Personel' })).toBeInTheDocument());
  });
});
