import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Plans, Quote } from '../../api/types';
import { BRAND, publicSite } from '../../config';
import { planIntentFromSearch, planIntentSearch, readPlanIntent } from '../../lib/planIntent';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, type FakeRequest, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { lira, lowestPerBranch, tierLabel } from './pricing';
import { yearlyMonthlyEquivalent } from './PricingPage';

/** Sunucudaki varsayılan fiyat ayarıyla aynı (apps/api/src/billing/pricing.ts). */
const plans: Plans = {
  currency: 'TRY',
  vatPercent: 20,
  trialDays: 14,
  trialBranchLimit: 5,
  graceDays: 3,
  yearlyFreeMonths: 2,
  maxBranches: 500,
  tiers: [
    { fromBranch: 1, toBranch: 1, monthlyPerBranchKurus: 99_000 },
    { fromBranch: 2, toBranch: 9, monthlyPerBranchKurus: 79_000 },
    { fromBranch: 10, toBranch: null, monthlyPerBranchKurus: 59_000 },
  ],
};

function quoteFor(branches: number, period: 'MONTHLY' | 'YEARLY'): Quote {
  const monthly = branches === 1 ? 99_000 : branches <= 9 ? branches * 79_000 : 9 * 79_000 + (branches - 9) * 59_000;
  const net = period === 'MONTHLY' ? monthly : monthly * 10;
  return {
    branches,
    period,
    perBranchMonthlyKurus: Math.round(monthly / branches),
    monthlyNetKurus: monthly,
    netKurus: net,
    taxKurus: net / 5,
    totalKurus: net + net / 5,
    savingKurus: period === 'YEARLY' ? monthly * 2 : 0,
    vatPercent: 20,
    currency: 'TRY',
  };
}

const publicRoutes = {
  'GET /billing/plans': plans,
  'GET /billing/quote': (req: FakeRequest) => quoteFor(Number(req.query.get('branches')), req.query.get('period') as 'MONTHLY' | 'YEARLY'),
};

afterEach(() => { publicSite.showPrices = false; });

describe('fiyat yayımlanmadan önce', () => {
  const withModules = { ...plans, modules: [
    { key: 'SALES', label: 'Satış ve kasa', description: 'Satış raporları ve günlük ciro.', requires: [], monthlyPerBranchKurus: 29_000 },
    { key: 'POS', label: 'Satış ekranı', description: 'Masalar ve mutfak ekranı.', requires: ['SALES'], monthlyPerBranchKurus: 49_000 },
  ] };
  const amounts = ['990', '790', '590', '290', '490'];

  it.each(['/', '/fiyatlar', '/ek-moduller', '/sss', '/ozellikler', '/kayit', '/kvkk', '/kullanim-kosullari'])('%s sayfasında fiyatımız ve köşeli parantez yok', async (path) => {
    const { container, api } = renderApp(path, { routes: { ...publicRoutes, 'GET /billing/plans': withModules } });
    expect((await screen.findAllByRole('heading')).length).toBeGreaterThan(0);
    if (path === '/fiyatlar' || path === '/ek-moduller') expect(await screen.findByRole('heading', { name: 'Satış ekranı' })).toBeInTheDocument();
    // Ana sayfadaki örnek kasa ve örnek menü, işletmenin ürün fiyatlarıdır.
    container.querySelectorAll('[role="group"]').forEach((g) => g.remove());
    const text = container.textContent!;
    for (const a of amounts) expect(text).not.toMatch(new RegExp(`(^|\\D)${a}(\\D|$)`));
    expect(text).not.toMatch(/ay bedava|\[[^\]]*\]|KDV \(|TASLAK/);
    if (!['/', '/ek-moduller'].includes(path)) expect(text).not.toMatch(/₺/);
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content') ?? '').not.toMatch(/açık fiyat|₺/);
    expect(api.find('GET', '/billing/quote')).toHaveLength(0);
  });

  it('fiyat yerine destek adresine yazdırır; modül adı konuya yazılır', async () => {
    renderApp('/fiyatlar', { routes: { ...publicRoutes, 'GET /billing/plans': withModules } });
    expect(await screen.findByRole('link', { name: 'Fiyat için bize yazın' })).toHaveAttribute('href', expect.stringMatching(/^mailto:destek@roofpos\.com\?subject=/));
    const pos = await screen.findByRole('link', { name: 'Bize yazın, Satış ekranı' });
    expect(decodeURIComponent(pos.getAttribute('href')!)).toBe('mailto:destek@roofpos.com?subject=Roof POS fiyatı: Satış ekranı');
    expect(screen.getByText('Satış ve kasa modülüyle birlikte alınır.')).toBeInTheDocument();
  });
});

describe('tanıtım sayfası', () => {
  it('menüden tüm özellikler ve entegrasyonlar kendi adreslerinde açılır', async () => {
    const actor = userEvent.setup();
    renderApp('/', { routes: publicRoutes });
    const open = async (name: string) => {
      const menu = within(await screen.findByRole('banner'));
      await actor.click(menu.getByRole('button', { name: /Menüyü aç|Ürünler/ }));
      await actor.click(menu.getByRole('link', { name: new RegExp('^' + name) }));
      expect(await screen.findByRole('heading', { level: 1, name })).toBeVisible();
      expect(screen.queryByRole('group', { name: 'Örnek kasa' })).not.toBeInTheDocument();
    };
    await open('Tüm özellikler');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/ozellikler$/);
    expect(screen.getAllByRole('article')).toHaveLength(24);
    await open('Entegrasyonlar');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/entegrasyonlar$/);
    expect(screen.getByText('Yemeksepeti')).toBeVisible();
    expect(screen.getByRole('main')).not.toHaveTextContent(/go\s*pos|kardo|simpra|mahalle\s*pos/i);
  });

  it('örnek adisyon yalnızca tarayıcıda değişir',async()=>{
    const actor=userEvent.setup();
    renderApp('/',{routes:publicRoutes});
    const register=within(await screen.findByRole('group',{name:'Örnek kasa'}));
    expect(register.getByRole('status')).toHaveTextContent('₺275');
    await actor.click(register.getByRole('button',{name:'Çay ekle'}));
    expect(register.getByRole('status')).toHaveTextContent('₺310');
    await actor.click(register.getByRole('button',{name:'Çay azalt'}));
    expect(register.getByRole('status')).toHaveTextContent('₺275');
  });
  it('örnek siparişi mutfağa taşır, bölüşmede kalan kuruşları korur ve sıfırlar', async () => {
    const actor = userEvent.setup();
    renderApp('/', { routes: publicRoutes });
    const demo = within(await screen.findByRole('group', { name: 'Örnek kasa' }));
    const press = (name: string) => actor.click(demo.getByRole('button', { name }));
    await press('Mutfağa gönder');
    expect(demo.getByText('1 × Latte')).toBeVisible();
    await press('Ödemeye geç');
    await press('3 kişi');
    expect(demo.getAllByText('₺91,67')).toHaveLength(2);
    expect(demo.getByText('₺91,66')).toBeVisible();
    await press('Örnek hesabı kapat');
    await press('Tekrar dene');
    expect(demo.getByRole('status')).toHaveTextContent('₺275');
  });

  it('örnek menüde geçersiz fiyatı engeller ve düzeltilen fiyatı önizler', async () => {
    const actor = userEvent.setup();
    renderApp('/', { routes: publicRoutes });
    const demo = within(await screen.findByRole('group', { name: 'Örnek menü kurulumu' }));
    await actor.click(demo.getByText('Örnek menüyü tara'));
    const input = demo.getByLabelText('Latte fiyatı (TL)');
    await actor.clear(input);
    await actor.click(demo.getByText('Taslağı onayla'));
    expect(demo.getByRole('alert')).toBeVisible();
    await actor.type(input, '112,25');
    await actor.click(demo.getByText('Taslağı onayla'));
    expect(demo.getByText('112,25')).toBeVisible();
  });

  it('işletme türüne dokunulduğunda ilgili kullanım örneği açılıp kapanır', async () => {
    const actor = userEvent.setup();
    renderApp('/', { routes: publicRoutes });
    const bakery = await screen.findByRole('button', { name: 'Pastane, fırın ve market' });
    expect(bakery).toHaveAttribute('aria-expanded', 'false');
    await actor.click(bakery);
    expect(bakery).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Açılış vardiyasını planlayın/)).toBeVisible();
    await actor.click(bakery);
    expect(bakery).toHaveAttribute('aria-expanded', 'false');
  });
  it('fiyat açıkken ziyaretçi ana sayfada ürünü, özellikleri ve API fiyatını görür', async () => {
    publicSite.showPrices = true;
    renderApp('/', { routes: publicRoutes });
    expect(await screen.findByRole('heading', { level: 1, name: /Siparişten\s*gün sonuna,\s*tek ekranda/ })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
    expect(screen.getByRole('heading', { name: 'Birden çok işletme ve şube' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Her kasadan satış' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kimler için?' })).toBeInTheDocument();
    expect(screen.getByText('Yemeksepeti')).toBeVisible();
    expect(screen.getByRole('main')).not.toHaveTextContent(/go\s*pos|kardo|simpra|mahalle\s*pos/i);
    // Deneme süresi ve en düşük fiyat API'den gelir
    expect((await screen.findAllByText('14 gün ücretsiz, kart bilgisi istemiyoruz.')).length).toBeGreaterThan(0);
    expect(screen.getByText('₺590')).toBeInTheDocument();
    expect(screen.getByText(/Tek şube aylık ₺990/)).toBeInTheDocument();
    // Kayda ve fiyata giden yollar
    const main = screen.getByRole('main');
    expect(within(main).getAllByRole('link', { name: 'Ücretsiz deneyin' })[0]).toHaveAttribute('href', '/kayit');
    expect(within(main).getByRole('link', { name: 'Fiyatları görün' })).toHaveAttribute('href', '/fiyatlar');
    // Yasal metinler alt bilgide
    const footer = screen.getByRole('navigation', { name: 'Alt menü' });
    expect(within(footer).getByRole('link', { name: 'Kullanım Koşulları' })).toHaveAttribute('href', '/kullanim-kosullari');
    expect(within(footer).getByRole('link', { name: 'KVKK Aydınlatma Metni' })).toHaveAttribute('href', '/kvkk');
    // Arama motorları için başlık ve açıklama
    await waitFor(() => expect(document.title).toContain(BRAND));
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toMatch(/şubelerinizi tek yerden yönetin/);
  });

  it('fiyatlar yüklenemezse sayfa yine açılır, sayı uydurmaz', async () => {
    publicSite.showPrices = true;
    renderApp('/', { routes: { 'GET /billing/plans': reply(500, {}) } });
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect((await screen.findAllByText('Ücretsiz deneyin, kart bilgisi istemiyoruz.')).length).toBeGreaterThan(0);
    expect(screen.getByText('Güncel fiyatlar fiyat sayfasında.')).toBeInTheDocument();
    expect(screen.queryByText(/Tek şube aylık/)).not.toBeInTheDocument();
  });

  it('oturum açmış sahip ana adreste paneline gider', async () => {
    renderApp('/', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), ...publicRoutes } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
  });
});

describe('fiyat sayfası (ayar açıkken)', () => {
  beforeEach(() => { publicSite.showPrices = true; });

  it('kademeleri API fiyatından gösterir, yıllıkta aylık eşdeğeri verir', async () => {
    renderApp('/fiyatlar', { routes: publicRoutes });
    expect(await screen.findByRole('heading', { name: 'Tek şube' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2–9 şube' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '10. şubeden itibaren her şube' })).toBeInTheDocument();
    for (const v of ['₺990', '₺790', '₺590']) expect(screen.getByText(v)).toBeInTheDocument();
    expect(screen.getByText(/Fiyatlara KDV \(%20\) dahil değildir\. Kurulum ücreti yok/)).toBeInTheDocument();

    await userEvent.click(screen.getAllByRole('button', { name: /Yıllık ödeme/ })[0]);
    // 990 × 10 / 12 = 825; 790 × 10 / 12 = 658,33
    expect(await screen.findByText('₺825')).toBeInTheDocument();
    expect(screen.getByText('₺658,33')).toBeInTheDocument();
  });

  it('ek modülleri şube başı fiyatlarıyla ayrı gösterir', async () => {
    const withModules = {
      ...plans,
      modules: [
        { key: 'SALES', label: 'Satış ve kasa', description: 'Kasa satışlarını içeri alır.', requires: [], monthlyPerBranchKurus: 29_000 },
        { key: 'POS_HUB', label: 'Kasa bağlantı merkezi', description: 'Dış kasadan satış çeker.', requires: ['SALES'], monthlyPerBranchKurus: 39_000 },
      ],
    };
    renderApp('/fiyatlar', { routes: { ...publicRoutes, 'GET /billing/plans': withModules } });
    expect(await screen.findByRole('heading', { name: 'Ek modüller' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kasa bağlantı merkezi' })).toBeInTheDocument();
    expect(screen.getByText(/Denemede hepsi açık/)).toBeVisible();
    expect(screen.getByText('+ ₺290')).toBeInTheDocument();
    expect(screen.getByText('+ ₺390')).toBeInTheDocument();
    expect(screen.getByText('Satış ve kasa modülüyle birlikte alınır.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Temel pakette' })).toBeInTheDocument();
  });

  it('şube sayısına göre KDV dahil tutarı hesaplar ve seçimi kayda taşır', async () => {
    const { api } = renderApp('/fiyatlar', { routes: publicRoutes });
    const summary = await screen.findByTestId('quote-summary');
    // 1 şube aylık: 990 + %20 KDV = 1.188
    expect(within(summary).getByText('₺1.188')).toBeInTheDocument();

    const field = screen.getByLabelText('Şube sayısı');
    await userEvent.clear(field);
    await userEvent.type(field, '3');
    await waitFor(() => expect(within(screen.getByTestId('quote-summary')).getByText('₺2.844')).toBeInTheDocument());
    expect(api.find('GET', '/billing/quote').some((c) => c.query.get('branches') === '3' && c.query.get('period') === 'MONTHLY')).toBe(true);

    await userEvent.click(screen.getAllByRole('button', { name: /Yıllık ödeme/ })[1]);
    // 3 şube yıllık: 2.370 × 10 = 23.700 + KDV 4.740 = 28.440; kazanç 4.740
    await waitFor(() => expect(within(screen.getByTestId('quote-summary')).getByText('₺28.440')).toBeInTheDocument());
    expect(screen.getByText(/yılda ₺4\.740 \+ KDV daha az/)).toBeInTheDocument();

    expect(screen.getByRole('link', { name: '14 gün ücretsiz deneyin' })).toHaveAttribute('href', '/kayit?sube=3&donem=yillik');
  });

  it('kayıtta seçilen plan gösterilir ve abonelik ekranı için saklanır', async () => {
    const access = ownerAccess();
    renderApp('/kayit?sube=3&donem=yillik', {
      routes: {
        ...signedInRoutes(access),
        'POST /auth/signup': { accessToken: 'yeni', user, account: access.account, business: { id: 'b', name: 'Yılmaz Kafe' }, branch: { id: 's', name: 'Merkez' } },
      },
    });
    expect(await screen.findByText(/Seçtiğiniz plan: 3 şube, yıllık ödeme/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Ad soyad'), 'Ayşe Yılmaz');
    await userEvent.type(screen.getByLabelText(/^E-posta/), 'ayse@ornek.com');
    await userEvent.type(screen.getByLabelText(/^Parola/), 'gizli-parola');
    await userEvent.type(screen.getByLabelText(/^Cep telefonu/), '0532 123 45 67');
    await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Kafe');
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanım koşullarını/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /KVKK aydınlatma metnini/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Hesabımı oluştur' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel'));
    expect(readPlanIntent()).toEqual({ branches: 3, period: 'YEARLY' });
  });
});

describe('fiyat yardımcıları', () => {
  it('adres satırındaki plan seçimini okur, geçersizi yok sayar', () => {
    expect(planIntentFromSearch('?sube=3&donem=yillik')).toEqual({ branches: 3, period: 'YEARLY' });
    expect(planIntentFromSearch('?sube=1')).toEqual({ branches: 1, period: 'MONTHLY' });
    expect(planIntentFromSearch('?sube=0')).toBeNull();
    expect(planIntentFromSearch('?sube=2.5')).toBeNull();
    expect(planIntentFromSearch('?sube=999', 500)).toBeNull();
    expect(planIntentFromSearch('')).toBeNull();
    expect(planIntentSearch({ branches: 4, period: 'MONTHLY' })).toBe('?sube=4&donem=aylik');
  });

  it('tutarları ve kademe adlarını Türkçe yazar', () => {
    expect(lira(99_000)).toBe('₺990');
    expect(lira(65_833)).toBe('₺658,33');
    expect(lira(2_844_00)).toBe('₺2.844');
    expect(lowestPerBranch(plans)).toBe(59_000);
    expect(tierLabel(plans.tiers[1])).toBe('2–9 şube');
    expect(yearlyMonthlyEquivalent(plans, 79_000)).toBe(65_833);
  });
});

it.each(['/', '/fiyatlar'])('deneme ortamı kayıt çağrısı yapmaz %s', async path => {
  publicSite.showPrices = true;
  const env = window as Window & { __APP_ENV__?: string };
  const initial = env.__APP_ENV__;
  env.__APP_ENV__ = path === '/' ? 'demo' : 'Demo';
  try {
    renderApp(path, { routes: { ...publicRoutes, 'GET /billing/plans': { ...plans, modules: [
      { key: 'SALES', label: 'Satış ve kasa', description: 'Kasa satışlarını içeri alır.', requires: [], monthlyPerBranchKurus: 29_000 },
    ] } } });
    expect(await screen.findByRole('heading', path === '/' ? { level: 1 } : { name: 'Tek şube' })).toBeVisible();
    expect(document.querySelector('a[href*="/kayit"]')).toBeNull();
    expect(screen.queryByText(/ücretsiz deneyin/i)).toBeNull();
    expect(document.body.textContent).not.toMatch(/Birkaç dakikada kayıt olun|Ücretsiz deneme nasıl|Deneme bitince|Denemede en fazla|denemede hepsi açık/i);
    if (path === '/') expect(screen.getByText('Örnek hesaba girin')).toBeVisible();
    expect(document.querySelector('a[href*="/giris"]')).toBeTruthy();
  } finally {
    if (initial === undefined) delete env.__APP_ENV__;
    else env.__APP_ENV__ = initial;
    localStorage.removeItem('ik.demo.last');
  }
});
