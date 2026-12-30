/**
 * Rehber kapsamı (Kardo üstünlük, rehber): menüdeki sayfaların turları,
 * menüden türeyen sayfa tanıtımı, isteğe bağlı adımın atlanması, bölüm
 * bölüm tamamlanma ve Rehberler sayfasındaki yarıda kalanlar ile ekip durumu.
 */
import { APP_TAB_SLUG } from '../pages/panel/loyalty/MobileAppPage';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../api/types';
import { NAV_GROUPS, navFor } from '../pages/panel/PanelLayout';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { canSeeTour, findTour, introTourFor, pageTourFor, pathSlug, sectionProgress, suggestedTour, TOUR_SECTIONS, tourForPath, tourIsHere, TOURS, toursFor } from './guides';

const KEY_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

/** Bütün izinleri olan hesap sahibi (izin anahtarı listesinden bağımsız). */
function fullOwner(businessModel: 'FRANCHISE' | 'SINGLE'): MyAccess {
  const base = ownerAccess();
  return { ...base, account: { ...base.account, businessModel }, permissions: new Proxy({}, { get: () => 'ACCOUNT' }) as MyAccess['permissions'] };
}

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

  it('masasız işletmede masa rehberi ve masa adımı çıkmaz; bilgi gelmezse kalır', () => {
    const access = fullOwner('SINGLE');
    const keys = (a: MyAccess) => toursFor(a).map((t) => t.key);
    const without = { ...access, tableSales: false };
    expect(keys(access).filter((k) => !keys(without).includes(k)).sort()).toEqual([...TOURS.filter((t) => t.needsTables).map((t) => t.key)].sort());
    expect(keys(access)).toContain('salon-bolum');
    const salon = (a: MyAccess) => toursFor(a).find((t) => t.key === 'ilk-satis')!.steps.some((s) => s.path === '/panel/satis-ekrani/salon');
    expect([salon(access), salon(without)]).toEqual([true, false]);
  });

  it('istenen bütün bölümlerde tur var', () => {
    const want = ['Başlangıç', 'Anasayfa', 'Menü', 'Stok', 'Salon', 'POS ayarları', 'Sadakat', 'Abonelik', 'Muhasebe', 'Personel', 'Raporlar'] as const;
    for (const sec of want) expect(TOURS.some((t) => t.section === sec), sec).toBe(true);
  });

  it('her turun yolu menüdeki bir sayfaya gider (yazım hatası yok)', () => {
    const paths = new Set(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to)));
    paths.add('/panel/satis-raporlari/price-changes');
    paths.add('/panel/satis-raporlari/items');
    for (const slug of ['sell-counts', 'register', 'payments', 'ledger-receipts', 'open-checks', 'channels', 'menu-engineering', 'category-compare', 'day-compare', 'tables', 'covers', 'removed', 'discounts', 'treats']) paths.add(`/panel/satis-raporlari/${slug}`);
    for (const k of Object.values(APP_TAB_SLUG)) paths.add(`/panel/sadakat/mobil-uygulama?sekme=${k}`);
    for (const t of TOURS) expect(paths.has(t.path), `${t.key}: ${t.path}`).toBe(true);
  });

  it('sahibin menüsündeki her sayfanın elle yazılmış turu var; alt sayfada tanıtım çıkar', () => {
    // Gerçek hesap sahibi bütün izinlere sahiptir (deneme verisindeki izin listesi eksik kalabiliyor);
    // şubeli ve tek şubeli işletmenin menüsü birlikte denetlenir.
    for (const businessModel of ['FRANCHISE', 'SINGLE'] as const) {
      const access = fullOwner(businessModel);
      const groups = navFor(access).groups;
      // `/satis` satış ekranını yeni sekmede açar; sayfası panelde değil.
      const items = groups.flatMap((g) => g.items).filter((i) => !i.to.startsWith('/pos') && i.to !== '/satis');
      const missing = items.filter((i) => !TOURS.some((t) => t.path === i.to && canSeeTour(access, t)));
      expect(missing.map((i) => i.to), businessModel).toEqual([]);
      for (const i of items) expect(pageTourFor(access, i.to, groups), i.to).toBeTruthy();
    }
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

describe('sekmesi menüde ayrı satır olan sayfa', () => {
  const PR = '/panel/satis-ekrani/odeme-raporlari';

  it('sekme turu yalnız o sekmede açılır; sekmesiz adreste genel tur', () => {
    const access = ownerAccess();
    expect(tourForPath(access, `${PR}?sekme=gunluk-hesap`)?.key).toBe('e-odeme-gunluk-hesap');
    // Süzgeçler adrese eklense de sekme turu bulunur.
    expect(tourForPath(access, `${PR}?baslangic=2026-12-01&sekme=tutar-hatali&sayfa=2`)?.key).toBe('e-odeme-tutar-hatali');
    expect(tourForPath(access, PR)?.key).toBe('c-odeme-raporlari');
    expect(tourForPath(access, `${PR}/?sekme=iadeler`)?.key).toBe('c-odeme-raporlari');
    const daily = TOURS.find((t) => t.key === 'e-odeme-gunluk-hesap')!;
    expect(tourIsHere(daily, `${PR}?sekme=gunluk-hesap`)).toBe(true);
    expect(tourIsHere(daily, PR)).toBe(false);
    expect(tourIsHere(TOURS.find((t) => t.key === 'c-odeme-raporlari')!, `${PR}?sekme=gunluk-hesap`)).toBe(true);
  });

  it('öneri kutusu sekme turunu yalnız kendi sekmesinde önerir', () => {
    const access = ownerAccess();
    const progress = { suggestionsOff: false, done: 0, items: [] };
    expect(suggestedTour(access, `${PR}?sekme=cari`, progress)?.key).toBe('e-odeme-cari');
    expect(suggestedTour(access, PR, progress)?.key).toBe('c-odeme-raporlari');
  });

  it('çip sekmenin turunu gösterir', async () => {
    renderApp(`${PR}?sekme=gunluk-hesap`, { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /guides/progress': { suggestionsOff: true, items: [], done: 0 } } });
    expect(await screen.findByTestId('page-guide')).toHaveAccessibleName(/Sayfa rehberi: Günlük hesap,/);
  });
});

describe('diğer ekiplerin ekleyeceği sayfalar', () => {
  const access = ownerAccess();
  const base = navFor(access).groups;
  // Bu turda başka ekiplerin menüye ekleyebileceği türden satırlar: düz, sekmeli ve Türkçe harfli.
  const added = [
    { to: '/panel/uretim/rotalar', label: 'Üretim rotaları', section: 'Üretim' },
    { to: '/panel/asistan/konular?sekme=arsiv', label: 'Arşivlenen konular' },
    { to: '/panel/finans/döviz-hesapları', label: 'Döviz hesapları' },
  ];
  const groups = base.map((g, i) => (i === 0 ? { ...g, items: [...g.items, ...added] } : g));

  it('menüye eklendiği anda tanıtım turu türer; alt sayfada ve sekmesinde de çıkar', () => {
    for (const item of added) {
      const t = pageTourFor(access, item.to, groups);
      expect(t, item.to).toBeTruthy();
      expect(t!.intro, item.to).toBe(true);
      expect(t!.title).toBe(item.label);
      expect(t!.key, item.to).toMatch(KEY_RE);
      expect(t!.key.length).toBeLessThanOrEqual(60);
      // Tur başlatma olayı aynı anahtarla aynı tanıtımı bulur.
      expect(findTour(access, t!.key, item.to, groups)?.title).toBe(item.label);
    }
    expect(pageTourFor(access, '/panel/uretim/rotalar/r-1', groups)?.title).toBe('Üretim rotaları');
    expect(pageTourFor(access, '/panel/finans/döviz-hesapları', groups)?.key).toBe('sayfa-finans-doviz-hesaplari');
    // Sekmeli satırın tanıtımı yalnız o sekmede; sekmesiz adres menüde yoksa çip çıkmaz.
    expect(pageTourFor(access, '/panel/asistan/konular?sekme=arsiv', groups)?.key).toBe('sayfa-asistan-konular-sekme-arsiv');
    expect(pageTourFor(access, '/panel/asistan/konular', groups)).toBeUndefined();
  });

  it('menüdeki her satırın tanıtım anahtarı geçerli ve benzersiz (elle yazılmış tur olmasa da)', () => {
    const items = groups.flatMap((g) => g.items).filter((i) => !i.to.startsWith('/pos') && !/^https?:/.test(i.to));
    const keys = items.map((i) => introTourFor(groups, i.to)?.key);
    for (const [n, k] of keys.entries()) {
      expect(k, items[n]!.to).toMatch(KEY_RE);
      expect(k!.length).toBeLessThanOrEqual(60);
    }
    expect(new Set(keys).size).toBe(keys.length);
    // Tanıtım anahtarı elle yazılmış bir turun anahtarıyla çakışmaz.
    for (const k of keys) expect(TOURS.some((t) => t.key === k), k).toBe(false);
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
