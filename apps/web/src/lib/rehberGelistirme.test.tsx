/**
 * Rehberler: sayfada arama, ön koşulu eksik rehberin kilidi, bitince
 * sıradaki rehber, bir sayfanın bütün rehberleri ve birkaç sayfada süren tur.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, type FakeRequest, ownerAccess, signedInRoutes } from '../test/fakeApi';
import { renderApp } from '../test/render';
import { GUIDE_NEED_KEYS, needOf } from './guideNeeds';
import { type GuideProgressList, nextTour, suggestedTour, TOURS, toursForPath } from './guides';

/** Kasa ve stok yetkisi de olan hesap sahibi. */
const owner = () => {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', STOCK_VIEW: 'ACCOUNT', FINANCE_VIEW: 'ACCOUNT', LEDGER_VIEW: 'ACCOUNT' } } as typeof a;
};
const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const progress = (over: Partial<GuideProgressList> = {}): GuideProgressList => ({ suggestionsOff: true, items: [], done: 0, missing: [], ...over });
const item = (guideKey: string, status: 'DONE' | 'STARTED' | 'SKIPPED' | 'DISMISSED', step = 0) => ({ guideKey, status, step, remindAt: null, completedAt: null, updatedAt: '', suggest: false });
const open = (path: string, p: GuideProgressList, puts: FakeRequest[] = []) => {
  const put = Object.fromEntries(TOURS.map((t) => [`PUT /guides/progress/${t.key}`, (req: FakeRequest) => { puts.push(req); return p; }]));
  return renderApp(path, { ...signedIn, routes: { ...signedInRoutes(owner()), 'GET /guides/progress': p, ...put } });
};
const SALON = '/panel/satis-ekrani/salon';

describe('rehberlerde arama', () => {
  it('yalnız uyan rehberler ve bölümleri kalır; uyan yoksa söylenir, temizlenince hepsi döner', async () => {
    const user = userEvent.setup();
    open('/panel/rehberler', progress());
    const box = await screen.findByRole('searchbox', { name: 'Rehberlerde ara' }, { timeout: 20_000 });
    expect(await screen.findByRole('table', { name: 'Personel turları' })).toBeInTheDocument();
    await user.type(box, 'rolller ve izinler');
    await waitFor(() => expect(screen.queryByRole('table', { name: 'Personel turları' })).not.toBeInTheDocument());
    expect(within(screen.getByRole('table', { name: 'Yönetim turları' })).getByText('Roller ve izinler')).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'zzzzqqq');
    expect(await screen.findByText('Bu aramaya uyan rehber yok.')).toBeInTheDocument();
    await user.clear(box);
    expect(await screen.findByRole('table', { name: 'Personel turları' })).toBeInTheDocument();
  }, 40_000); // Dosyanın ilk sayfası: kabuk ve sayfa parçaları da burada yüklenir.
});

describe('ön koşulu eksik rehber', () => {
  it('başlatılamaz; gereken kaydı ve açılacağı sayfayı gösterir', async () => {
    open('/panel/rehberler', progress({ missing: ['PRODUCT'] }));
    const table = await screen.findByRole('table', { name: 'POS ayarları turları' });
    const row = within(table).getByText('Promosyonlar').closest('tr')!;
    expect(within(row).getByText('Önce ürün ekleyin')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /turunu başlat/ })).not.toBeInTheDocument();
    expect(within(row).getByRole('link', { name: /Ürün ekle/ })).toHaveAttribute('href', '/panel/satis-ekrani/katalog');
  });

  it('koşul tamamsa kilit yok; kilitli rehber kendiliğinden önerilmez', async () => {
    const access = owner();
    const promo = TOURS.find((t) => t.key === 'pos-promosyonlar')!;
    expect(suggestedTour(access, promo.path, progress({ suggestionsOff: false }))?.key).toBe('pos-promosyonlar');
    expect(suggestedTour(access, promo.path, progress({ suggestionsOff: false, missing: ['PRODUCT'] }))).toBeUndefined();
    // Eski sunucu alanı göndermezse kilit sayılmaz.
    expect(suggestedTour(access, promo.path, { suggestionsOff: false, items: [], done: 0 })?.key).toBe('pos-promosyonlar');
  });
});

describe('ön koşul listesi', () => {
  it('her anahtar gerçek bir tura ait; gereken sayfanın kendi turu kilitli değil', () => {
    for (const key of GUIDE_NEED_KEYS) {
      expect(TOURS.some((t) => t.key === key), key).toBe(true);
      expect(TOURS.filter((t) => t.path === needOf(key)!.to).some((t) => !needOf(t.key)), key).toBe(true);
    }
  });
});

describe('sıradaki rehber', () => {
  const access = owner();
  const at = (key: string) => TOURS.find((t) => t.key === key)!;

  it('aynı bölümde bitmemiş ilk rehber; bölüm bitince sonraki bölüm', () => {
    const next = nextTour(access, at('kisiler'), progress())!;
    expect(next.section).toBe('Personel');
    expect(nextTour(access, at('kisiler'), progress({ items: [item(next.key, 'DONE')] }))?.key).not.toBe(next.key);
    const rest = TOURS.filter((t) => t.section === 'Personel').map((t) => item(t.key, 'DONE'));
    expect(nextTour(access, at('kisiler'), progress({ items: rest }))?.section).not.toBe('Personel');
  });

  it('atlanan, gösterilmesin denen ve kilitli rehber önerilmez; hepsi bittiyse yok', () => {
    const all = TOURS.filter((t) => t.key !== 'pos-promosyonlar').map((t) => item(t.key, 'SKIPPED'));
    expect(nextTour(access, at('kisiler'), progress({ items: all }))?.key).toBe('pos-promosyonlar');
    expect(nextTour(access, at('kisiler'), progress({ items: all, missing: ['PRODUCT'] }))).toBeUndefined();
  });

  it('tur bitince önerilir; başlatınca o sayfaya gider, kapatınca kaybolur', async () => {
    const user = userEvent.setup();
    const p = progress({ suggestionsOff: false, items: [item('kisiler', 'STARTED', 2)] });
    open('/panel/kisiler', p);
    await user.click(await screen.findByTestId('page-guide'));
    await user.click(await screen.findByRole('button', { name: 'Devam et' }));
    await user.click(await screen.findByRole('button', { name: 'Bitir' }));
    const box = await screen.findByRole('region', { name: 'Sıradaki rehber' });
    const want = nextTour(owner(), at('kisiler'), p)!;
    expect(box).toHaveTextContent(want.title);
    await user.click(within(box).getByRole('button', { name: 'Başlat' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(want.path.split('?')[0]!));
    expect(screen.queryByRole('region', { name: 'Sıradaki rehber' })).not.toBeInTheDocument();
  });

  it('atlanan turdan sonra çıkmaz', async () => {
    const user = userEvent.setup();
    open('/panel/kisiler', progress({ suggestionsOff: false, items: [item('kisiler', 'STARTED', 2)] }));
    await user.click(await screen.findByTestId('page-guide'));
    await user.click(await screen.findByRole('button', { name: 'Devam et' }));
    await screen.findByRole('button', { name: 'Bitir' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Bitir' })).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Sıradaki rehber' })).not.toBeInTheDocument();
  });
});

describe('sayfanın bütün rehberleri', () => {
  it('ilk sırada sayfanın kendi turu; aynı sayfanın öbür turları ardından', () => {
    expect(toursForPath(owner(), SALON).map((t) => t.key)).toEqual(expect.arrayContaining(['salon', 'salon-bolum']));
    expect(toursForPath(owner(), SALON)[0]!.key).toBe('salon');
    expect(toursForPath(owner(), '/panel/kisiler').map((t) => t.key)).toEqual(['kisiler']);
  });

  it('başlıktaki düğmede öbür rehber de listelenir ve başlar', async () => {
    const user = userEvent.setup();
    open(SALON, progress());
    await user.click(await screen.findByTestId('page-guide'));
    const card = await screen.findByRole('dialog', { name: 'Salon ve masalar' });
    await user.click(within(card).getByRole('button', { name: /Bölümün yerleşimi/ }));
    expect(await screen.findByRole('dialog', { name: 'Bölümün masaları' })).toBeInTheDocument();
  });

  it('kart açıkken başka sayfaya geçilirse kart kapanır', async () => {
    const user = userEvent.setup();
    open(SALON, progress());
    await user.click(await screen.findByTestId('page-guide'));
    await screen.findByRole('dialog', { name: 'Salon ve masalar' });
    await user.keyboard('{Control>}k{/Control}');
    await user.type(await screen.findByRole('combobox', { name: 'Komut paletinde ara' }), 'rehberler{Enter}');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/rehberler'));
    await waitFor(() => expect(screen.queryByText('Tüm rehberler')).not.toBeInTheDocument());
  });

  it('yardım balonunda da listelenir', async () => {
    const user = userEvent.setup();
    open('/panel/finans/faturalar', progress());
    await user.click(await screen.findByTestId('help-bubble'));
    expect(await screen.findByRole('button', { name: /^Bu sayfayı göster/ })).toHaveTextContent('Faturalar');
    expect(screen.getByRole('button', { name: /^Alış faturaları/ })).toBeInTheDocument();
  });
});

describe('birkaç sayfada süren tur', () => {
  it('adım başka sayfadaysa oraya gider ve tur sürer; geri dönünce önceki sayfa açılır', async () => {
    const user = userEvent.setup();
    const puts: FakeRequest[] = [];
    open('/panel/rehberler', progress(), puts);
    await user.click(await screen.findByRole('button', { name: 'İlk satışa hazırlık turunu başlat' }));
    const loc = () => screen.getByTestId('location');
    await waitFor(() => expect(loc()).toHaveTextContent('/panel/satis-ekrani/katalog'));
    await user.click(await screen.findByRole('button', { name: 'İleri' }));
    await waitFor(() => expect(loc()).toHaveTextContent(SALON));
    expect(await screen.findByText(/Adım 2 \/ 4/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Geri' }));
    await waitFor(() => expect(loc()).toHaveTextContent('/panel/satis-ekrani/katalog'));
    expect(await screen.findByText(/Adım 1 \/ 4/)).toBeInTheDocument();
    expect(puts.map((r) => r.body.step)).toEqual([0, 1, 0]);
  });

  it('uğradığı sayfanın kendi turunun yerine geçmez', () => {
    const journey = TOURS.find((t) => t.key === 'ilk-satis')!;
    expect(toursForPath(owner(), journey.path)[0]!.key).toBe('menu-satis-katalogu');
    expect(suggestedTour(owner(), journey.path, progress({ suggestionsOff: false }))?.key).toBe('menu-satis-katalogu');
  });
});
