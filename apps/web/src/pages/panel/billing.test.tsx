import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { BillingOverview, BillingProfile, MyAccess, Quote } from '../../api/types';
import { ACCOUNT_ID, branch, BRANCH_ID, ownerAccess, reply, signedInRoutes, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { isValidTckn, profileBody, returnMessage, statusLine, validateProfile } from './BillingPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function quoteFor(branches: number, period: 'MONTHLY' | 'YEARLY'): Quote {
  // Sunucudaki fiyat kuralının aynısı: 1 şube 990; 2-9 şubede şube başı 790; 10. şubeden sonrası 590.
  const monthly = branches === 1 ? 99_000 : branches <= 9 ? branches * 79_000 : 9 * 79_000 + (branches - 9) * 59_000;
  const perBranch = Math.round(monthly / branches);
  const net = period === 'MONTHLY' ? monthly : monthly * 10;
  return {
    branches,
    period,
    yearlyFreeMonths: 2,
    marketRevision: 7,
    perBranchMonthlyKurus: perBranch,
    monthlyNetKurus: monthly,
    netKurus: net,
    taxKurus: net / 5,
    totalKurus: net + net / 5,
    savingKurus: period === 'YEARLY' ? monthly * 2 : 0,
    vatPercent: 20,
    currency: 'TRY',
  };
}

const quoteRoute = (req: FakeRequest) => quoteFor(Number(req.query.get('branches')), req.query.get('period') as 'MONTHLY' | 'YEARLY');

const profile: BillingProfile = {
  partyType: 'CORPORATE',
  name: 'Yılmaz Gıda Ltd. Şti.',
  taxId: '1234567890',
  taxOffice: 'Kadıköy',
  address: 'Moda Cad. No: 1',
  district: 'Kadıköy',
  city: 'İstanbul',
  postalCode: null,
  email: 'fatura@ornek.com',
  phone: null,
};

function trialOverview(over: Partial<BillingOverview> = {}): BillingOverview {
  return {
    account: {
      id: ACCOUNT_ID,
      name: 'Yılmaz Gıda',
      status: 'TRIAL',
      reason: null,
      storedStatus: 'TRIAL',
      trialEndsAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      accessEndsAt: null,
    },
    trialDaysLeft: 10,
    subscription: null,
    renewal: null,
    branches: { active: 1, limit: 5 },
    profile: null,
    payments: [],
    provider: { key: 'fake', enabled: true, testMode: true },
    ...over,
  };
}

function activeOverview(): BillingOverview {
  const start = '2026-12-01T00:00:00Z';
  const end = '2027-01-01T00:00:00Z';
  return trialOverview({
    account: { id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'ACTIVE', reason: null, storedStatus: 'ACTIVE', trialEndsAt: null, accessEndsAt: '2027-01-04T00:00:00Z' },
    trialDaysLeft: null,
    subscription: {
      status: 'ACTIVE',
      period: 'MONTHLY',
      branchLimit: 2,
      nextBranchLimit: null,
      nextPeriod: null,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      cancelAtPeriodEnd: false,
      paymentMethodLabel: 'Test kartı •••• 0000',
    },
    renewal: quoteFor(2, 'MONTHLY'),
    branches: { active: 2, limit: 2 },
    profile,
    payments: [
      {
        id: 'p1',
        kind: 'NEW',
        status: 'SUCCEEDED',
        period: 'MONTHLY',
        branchCount: 2,
        netKurus: 158_000,
        taxKurus: 31_600,
        totalKurus: 189_600,
        currency: 'TRY',
        periodStart: start,
        periodEnd: end,
        failureReason: null,
        createdAt: start,
        invoice: { status: 'ISSUED', number: 'TST2026000000001', documentType: 'E_ARSIV', issuedAt: start },
      },
    ],
  });
}

function managerNotOwner(): MyAccess {
  const a = ownerAccess();
  a.role = { ...a.role, name: 'Müdür', isOwner: false };
  return a;
}

describe('abonelik: erişim', () => {
  it('Abonelik menüsü yalnızca hesap sahibine görünür', async () => {
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(managerNotOwner()) });
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Kişiler')).toBeInTheDocument();
    expect(within(nav).queryByText('Abonelik')).not.toBeInTheDocument();
  });

  it('hesap sahibi olmayan yönetici abonelik adresini açınca panele döner', async () => {
    const { api } = renderApp('/panel/abonelik', { ...signedIn, routes: signedInRoutes(managerNotOwner()) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel$/));
    expect(api.find('GET', '/billing')).toHaveLength(0);
  });

  it('salt okunur hesapta sahibe nedeni ve abonelik bağlantısını gösterir', async () => {
    const access = ownerAccess();
    access.account = { ...access.account, status: 'READ_ONLY', statusReason: 'TRIAL_ENDED' };
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(access) });
    expect(await screen.findByText(/Deneme süresi bitti\. Bilgileri görebilirsiniz ama değişiklik yapamazsınız\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Aboneliğe git' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/abonelik'));
  });
});

describe('abonelik ekranı', () => {
  it('fiyat sayfasında seçilen plan abone ol kartında hazır gelir', async () => {
    localStorage.setItem('ik.planIntent', JSON.stringify({ branches: 3, period: 'YEARLY' }));
    renderApp('/panel/abonelik', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': () => trialOverview(), 'GET /billing/quote': quoteRoute },
    });
    expect(await screen.findByLabelText('Şube sayısı')).toHaveValue(3);
    expect(screen.getByRole('button', { name: /Yıllık/ })).toHaveAttribute('aria-pressed', 'true');
    // 3 şube yıllık: 23.700 + KDV 4.740 = 28.440
    expect(await screen.findByText(/28\.440,00/)).toBeInTheDocument();
  });

  it('kayıtlı fatura bilgisindeki eksik alanlar adıyla sayılır; tam bilgide uyarı yoktur', async () => {
    const routes = (p: BillingProfile) => ({ ...signedInRoutes(ownerAccess()), 'GET /billing': trialOverview({ profile: p }), 'GET /billing/quote': quoteRoute });
    const first = renderApp('/panel/abonelik', { ...signedIn, routes: routes({ ...profile, partyType: 'CORPORATE', taxId: '1234567890', taxOffice: null, city: '' }) });
    expect(await screen.findByText('Eksik ya da hatalı fatura bilgisi: Vergi dairesi, İl. Tamamlayıp kaydedin.')).toBeInTheDocument();
    first.unmount();
    renderApp('/panel/abonelik', { ...signedIn, routes: routes({ ...profile, partyType: 'CORPORATE', taxId: '1234567890', taxOffice: 'Kadıköy' }) });
    await screen.findByRole('heading', { name: 'Fatura bilgileri' });
    expect(screen.queryByText(/Eksik ya da hatalı fatura bilgisi/)).not.toBeInTheDocument();
  });

  it('denemedeki sahip fatura bilgisini kaydedip test ödemesiyle abone olur', async () => {
    let saved: BillingProfile | null = null;
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': () => trialOverview({ profile: saved }),
        'GET /billing/quote': quoteRoute,
        'PUT /billing/profile': (req: FakeRequest) => {
          saved = { ...profile, ...req.body };
          return saved;
        },
        'POST /billing/checkout': { status: 'ACTIVE' },
      },
    });
    expect(await screen.findByText(/gerçek kart istenmez ve para çekilmez/)).toBeInTheDocument();
    expect(screen.getByText(/Denemenin bitmesine 10 gün var \(/)).toBeInTheDocument();
    // 1 şube aylık: 990 + %20 KDV = 1.188 TL
    expect(await screen.findByText(/1\.188,00/)).toBeInTheDocument();
    const pay = screen.getByRole('button', { name: 'Test ödemesiyle abone ol' });
    expect(pay).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Şirket unvanını yazın.')).toBeInTheDocument();
    expect(api.find('PUT', '/billing/profile')).toHaveLength(0);

    await userEvent.type(screen.getByLabelText('Şirket unvanı'), 'Yılmaz Gıda Ltd. Şti.');
    await userEvent.type(screen.getByLabelText('Vergi kimlik numarası'), '1234567890');
    await userEvent.type(screen.getByLabelText('Vergi dairesi'), 'Kadıköy');
    await userEvent.type(screen.getByLabelText('Adres'), 'Moda Cad. No: 1');
    await userEvent.type(screen.getByLabelText('İl'), 'İstanbul');
    await userEvent.type(screen.getByLabelText('Fatura e-postası'), 'fatura@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Fatura bilgileri kaydedildi.')).toBeInTheDocument();
    expect(api.find('PUT', '/billing/profile')[0].body).toMatchObject({ partyType: 'CORPORATE', taxId: '1234567890', taxOffice: 'Kadıköy', city: 'İstanbul' });

    // 3 şube, yıllık: 3 × 790 × 10 ay = 23.700 + KDV = 28.440 TL
    const count = screen.getByLabelText('Şube sayısı');
    await userEvent.clear(count);
    await userEvent.type(count, '3');
    await userEvent.click(screen.getByRole('button', { name: 'Yıllık (2 ay bedava)' }));
    expect(await screen.findByText(/28\.440,00/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Test ödemesiyle abone ol' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Test ödemesiyle abone ol' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Test ödemesi: para çekilmez/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Öde ve başlat' }));
    await waitFor(() => expect(api.find('POST', '/billing/checkout')).toHaveLength(1));
    expect(api.find('POST', '/billing/checkout')[0].body).toEqual({ branches: 3, period: 'YEARLY', modules: [], expectedTotalKurus: 2_844_000 });
  }, 20_000);

  it('ödeme altyapısı bağlı değilse abone olma düğmesi kapalıdır', async () => {
    renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': trialOverview({ profile, provider: { key: 'none', enabled: false, testMode: false } }),
        'GET /billing/quote': quoteRoute,
      },
    });
    expect(await screen.findByText(/Ödeme altyapısı henüz bağlanmadı/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abone ol' })).toBeDisabled();
  });

  it('ödeme alınamazsa sunucunun mesajını gösterir', async () => {
    renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': trialOverview({ profile }),
        'GET /billing/quote': quoteRoute,
        'POST /billing/checkout': reply(402, { code: 'PAYMENT_FAILED', message: 'Ödeme alınamadı: kart reddedildi.' }),
      },
    });
    await screen.findByText(/1\.188,00/);
    await userEvent.click(screen.getByRole('button', { name: 'Test ödemesiyle abone ol' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Öde ve başlat' }));
    expect(await screen.findByText('Ödeme alınamadı: kart reddedildi.')).toBeInTheDocument();
  });

  it('şube farkı doğrulanamazsa karttan çekim tuşunu açmaz', async () => {
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(),
        'GET /billing/quote': quoteRoute,
        'POST /billing/branches/preview': reply(409, { message: 'Tarife değişti.' }),
      },
    });
    const count = await screen.findByLabelText('Şube sayısı');
    await userEvent.clear(count);
    await userEvent.type(count, '3');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Değiştir' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Değiştir' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Tarife değişti.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Öde ve artır' })).toBeDisabled();
    expect(api.find('POST', '/billing/branches')).toHaveLength(0);
  });

  it('etkin abonelikte ödemeleri gösterir, şube artırır ve iptal eder', async () => {
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(),
        'GET /billing/quote': quoteRoute,
        'POST /billing/branches/preview': { maximumChargeKurus: 94_800, subscriptionRevision: 123, marketRevision: 7 },
        'POST /billing/branches': { status: 'UPDATED', chargedKurus: 94_800 },
        'POST /billing/cancel': {},
      },
    });
    expect(await screen.findByText(/Aylık abonelik\. Sonraki yenileme/)).toBeInTheDocument();
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(screen.getByText('Test kartı •••• 0000')).toBeInTheDocument();
    const payments = screen.getByRole('table', { name: 'Ödemeler' });
    expect(within(payments).getByText(/1\.896,00/)).toBeInTheDocument();
    expect(within(payments).getByText('Ödendi')).toBeInTheDocument();
    expect(within(payments).getByText('e-Arşiv TST2026000000001')).toBeInTheDocument();

    const count = screen.getByLabelText('Şube sayısı');
    await userEvent.clear(count);
    await userEvent.type(count, '3');
    await userEvent.click(screen.getByRole('button', { name: 'Değiştir' }));
    let dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/en fazla ₺948,00/)).toBeInTheDocument();
    expect(api.find('POST','/billing/branches')).toHaveLength(0);
    expect(within(dialog).getByText(/fark kayıtlı karttan hemen çekilir/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Öde ve artır' }));
    expect(await screen.findByText(/Şube sayısı 3 oldu\./)).toBeInTheDocument();
    expect(api.find('POST', '/billing/branches')[0].body).toEqual({ branches: 3, marketRevision: 7, maximumChargeKurus: 94_800, subscriptionRevision: 123 });

    await userEvent.click(await screen.findByRole('button', { name: 'Aboneliği iptal et' }));
    dialog = await screen.findByRole('dialog', { name: 'Aboneliği iptal et' });
    expect(within(dialog).getByText(/Verileriniz silinmez/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('POST', '/billing/cancel')).toHaveLength(1));
  });

  it('yenileme sınırı aşılınca geçmiş ödemeler erişilebilir kalır', async () => {
    const o = { ...activeOverview(), renewal:null, renewalError:'Yenileme tutarı işlem sınırını aşıyor.' };
    renderApp('/panel/abonelik', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': o, 'GET /billing/quote': quoteRoute } });
    expect(await screen.findByText(o.renewalError)).toBeVisible();
    expect(screen.getByRole('table', { name: 'Ödemeler' })).toBeVisible();
  });

  it('sonraki faturayı satır satır, KDV, değişiklik ve tek seferlik ödemelerle gösterir', async () => {
    const o = activeOverview();
    o.nextInvoice = {
      dueAt: o.subscription!.currentPeriodEnd,
      lines: [
        { key: 'BASE', label: 'Temel ücret (3 şube)', netKurus: 300000 },
        { key: 'BONUS', label: 'Prim ve hedef', netKurus: 59700 },
      ],
      netKurus: 359700,
      taxKurus: 71940,
      totalKurus: 431640,
      vatPercent: 20,
      changes: ['Şube sayısı 2 → 3', 'Eklenecek paket: Prim ve hedef'],
      previousTotalKurus: 300000,
      oneOff: { aiCreditsKurus: 25000, upgradesKurus: 0 },
    };
    renderApp('/panel/abonelik', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': o, 'GET /billing/quote': quoteRoute } });
    const table = within(await screen.findByRole('table', { name: 'Sonraki fatura dökümü' }));
    expect(table.getByText('Temel ücret (3 şube)')).toBeInTheDocument();
    expect(table.getByText('Prim ve hedef')).toBeInTheDocument();
    expect(table.getByText('KDV (%20)')).toBeInTheDocument();
    expect(table.getByText(/4\.316,40/)).toBeInTheDocument();
    expect(screen.getByText('Şube sayısı 2 → 3')).toBeInTheDocument();
    expect(screen.getByText(/göre .*1\.316,40.* fazla/)).toBeInTheDocument();
    expect(screen.getByText(/250,00.* yapay zekâ kredisi ödendi; bunlar tek seferliktir/)).toBeInTheDocument();
  });

  it('iptal planlanmışsa ya da sunucu göndermezse sonraki fatura kutusu çıkmaz', async () => {
    const o = activeOverview();
    renderApp('/panel/abonelik', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': o, 'GET /billing/quote': quoteRoute } });
    await screen.findByRole('table', { name: 'Ödemeler' });
    expect(screen.queryByRole('table', { name: 'Sonraki fatura dökümü' })).toBeNull();
  });

  it('kartın son kullanma tarihini gösterir, yaklaşınca uyarır; fatura kesilmemişse hazırlanıyor der', async () => {
    const o = activeOverview();
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString();
    o.subscription = { ...o.subscription!, paymentMethodExpiresAt: soon };
    o.payments = [{ ...o.payments[0], invoice: { status: 'PENDING', number: null, documentType: null, issuedAt: null } }];
    renderApp('/panel/abonelik', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': o, 'GET /billing/quote': quoteRoute } });
    expect(await screen.findByText(/Test kartı •••• 0000 \(son kullanma \d{2}\/\d{4}\)/)).toBeInTheDocument();
    expect(screen.getByText(/Kayıtlı kartın süresi .* sonunda doluyor/)).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Ödemeler' })).getByText('Hazırlanıyor')).toBeInTheDocument();
  });

  it('ödeme sayfasından dönünce sonucu bildirir ve adresi temizler', async () => {
    renderApp('/panel/abonelik?odeme=basarili&islem=kart', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': activeOverview(), 'GET /billing/quote': quoteRoute },
    });
    expect(await screen.findByText('Kartınız değişti. Doğrulama için çekilen tutar iade edildi.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/panel\/abonelik$/));
    expect(returnMessage('basarili', null)?.text).toMatch(/Aboneliğiniz başladı/);
    expect(returnMessage('basarisiz', null)?.severity).toBe('error');
    expect(returnMessage('bekliyor', null)?.severity).toBe('info');
    expect(returnMessage('baska', null)).toBeNull();
  });

  it('kartı değiştirmek için ödeme sayfasına yönlendirir', async () => {
    const o = activeOverview();
    o.provider = { key: 'iyzico', enabled: true, testMode: false, cardUpdate: true, cardCheckKurus: 100 };
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      const { api } = renderApp('/panel/abonelik', {
        ...signedIn,
        routes: {
          ...signedInRoutes(ownerAccess()),
          'GET /billing': o,
          'GET /billing/quote': quoteRoute,
          'POST /billing/card': { status: 'REDIRECT', redirectUrl: 'https://odeme.ornek/sayfa' },
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Kartı değiştir' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/1,00 çekilir ve hemen iade edilir/)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Devam et' }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://odeme.ornek/sayfa'));
      expect(api.find('POST', '/billing/card')).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('saklanan kartlar', () => {
    const withCards = () => {
      const o = activeOverview();
      o.provider = { key: 'iyzico', enabled: true, testMode: false, cardUpdate: true, cardCheckKurus: 100, maxCards: 5 };
      o.cards = [
        { id: 'k1', label: 'Visa •••• 1111', expiresAt: null },
        { id: 'k2', label: 'Troy •••• 2222', expiresAt: '2020-01-31T20:59:59.999Z' },
      ];
      return o;
    };
    const open = (o: BillingOverview, routes = {}) =>
      renderApp('/panel/abonelik', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /billing': o, 'GET /billing/quote': quoteRoute, ...routes } });

    it('seçilen kart kullanılır; süresi dolan kart seçilemez', async () => {
      const { api } = open(withCards(), { 'POST /billing/cards/k1/default': { renewal: null } });
      const list = await screen.findByRole('list', { name: 'Saklanan öteki kartlar' });
      expect(within(list).getByText('Süresi doldu')).toBeInTheDocument();
      expect(within(list).queryByRole('button', { name: 'Troy •••• 2222: bu kartı kullan' })).not.toBeInTheDocument();
      await userEvent.click(within(list).getByRole('button', { name: 'Visa •••• 1111: bu kartı kullan' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Sonraki ödemeler Visa •••• 1111 kartından alınır.')).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Bu kartı kullan' }));
      expect(await screen.findByText('Sonraki ödemeler bu karttan alınacak.')).toBeInTheDocument();
      expect(api.find('POST', '/billing/cards/k1/default')).toHaveLength(1);
    });

    it('bekleyen ödeme varken seçim çekim yapacağını söyler ve sonucunu bildirir', async () => {
      const o = withCards();
      o.subscription!.status = 'PAST_DUE';
      open(o, { 'POST /billing/cards/k1/default': { renewal: 'FAILED' } });
      await userEvent.click(await screen.findByRole('button', { name: 'Visa •••• 1111: bu kartı kullan' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Bekleyen yenileme ödemesi bu karttan hemen denenir/)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Bu kartı kullan' }));
      expect(await screen.findByText('Kart seçildi ama bekleyen ödeme bu karttan da alınamadı.')).toBeInTheDocument();
    });

    it('sonucu belirsiz çekimde yeniden denemeyi önermez', async () => {
      const o = withCards();
      o.subscription!.status = 'PAST_DUE';
      open(o, { 'POST /billing/cards/k1/default': { renewal: 'ERROR' } });
      await userEvent.click(await screen.findByRole('button', { name: 'Visa •••• 1111: bu kartı kullan' }));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Bu kartı kullan' }));
      expect(await screen.findByText('Kart seçildi. Bekleyen ödemenin sonucu henüz belli değil; yeniden ödemeyin. Sonuç gelince burada görünür.')).toBeInTheDocument();
      expect(screen.queryByText(/yeniden deneyin/)).not.toBeInTheDocument();
    });

    it('abonelik bitince saklanan kartlar yalnız silinebilir', async () => {
      const o = withCards();
      o.account.status = 'READ_ONLY';
      o.account.reason = 'SUBSCRIPTION_ENDED';
      o.subscription!.ended = true;
      open(o);
      expect(await screen.findByRole('button', { name: 'Visa •••• 1111: sil' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Visa •••• 1111: bu kartı kullan' })).not.toBeInTheDocument();
    });

    it('kullanılmayan kart silinir', async () => {
      const o = withCards();
      o.cards = o.cards!.slice(1);
      let gone = false;
      const { api } = open(o, { 'GET /billing': () => (gone ? { ...o, cards: [] } : o), 'DELETE /billing/cards/k2': () => { gone = true; return null; } });
      await userEvent.click(await screen.findByRole('button', { name: 'Troy •••• 2222: sil' }));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sil' }));
      await waitFor(() => expect(screen.queryByText('Troy •••• 2222')).not.toBeInTheDocument());
      expect(screen.getByText('Kart silindi.')).toBeInTheDocument();
      expect(api.find('DELETE', '/billing/cards/k2')).toHaveLength(1);
    });

    it('sınıra gelince yeni kart eklenmez, nedeni yazar', async () => {
      const o = withCards();
      o.subscription!.paymentMethodLabel = 'Visa •••• 9999';
      o.provider.maxCards = 3;
      open(o);
      expect(await screen.findByRole('button', { name: 'Kart ekle' })).toBeDisabled();
      expect(screen.getByText('En fazla 3 kart saklanır. Yeni kart için kullanmadığınız birini silin.')).toBeInTheDocument();
    });
  });

  it('ödeme alınamayınca hemen tekrar denetir; kart değiştirilemeyen sağlayıcıda düğme yok', async () => {
    const o = activeOverview();
    o.subscription!.status = 'PAST_DUE';
    o.payments = [
      { ...o.payments[0], id: 'p2', kind: 'RENEWAL', status: 'FAILED', failureReason: 'Kart limiti yetersiz' },
      { ...o.payments[0], id: 'p3', kind: 'CARD_UPDATE', status: 'SUCCEEDED', totalKurus: 100, refundedAt: '2026-12-02T00:00:00Z' },
      ...o.payments,
    ];
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': o,
        'GET /billing/quote': quoteRoute,
        'POST /billing/retry': reply(402, { code: 'PAYMENT_FAILED', message: 'Kart limiti yetersiz' }),
      },
    });
    expect(await screen.findByText(/kartı değiştirebilir ya da hemen tekrar deneyebilirsiniz/)).toBeInTheDocument();
    expect(screen.getByText('Kart doğrulama (iade edildi)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kartı değiştir' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Şimdi tekrar dene' }));
    await waitFor(() => expect(api.find('POST', '/billing/retry')).toHaveLength(1));
    expect(await screen.findAllByText('Kart limiti yetersiz')).toHaveLength(2);
  });

  it('hesap durumunu sade bir cümleyle anlatır', () => {
    expect(statusLine(trialOverview()).text).toMatch(/Denemenin bitmesine 10 gün var/);
    const ended = trialOverview({ account: { ...trialOverview().account, status: 'READ_ONLY', reason: 'SUBSCRIPTION_ENDED' } });
    expect(statusLine(ended)).toMatchObject({ label: 'Salt okunur', color: 'warning' });
    const noTrial = trialOverview({ account: { ...trialOverview().account, status: 'READ_ONLY', reason: 'TRIAL_NOT_AVAILABLE' } });
    expect(statusLine(noTrial).text).toMatch(/daha önce ücretsiz deneme kullanıldı/);
    const pastDue = activeOverview();
    pastDue.subscription!.status = 'PAST_DUE';
    expect(statusLine(pastDue).label).toBe('Ödeme alınamadı');
    const canceled = activeOverview();
    canceled.subscription!.cancelAtPeriodEnd = true;
    expect(statusLine(canceled).text).toMatch(/yenilenmeyecek/);
  });

  it('fatura bilgilerini doğrular', () => {
    expect(isValidTckn('10000000146')).toBe(true);
    expect(isValidTckn('10000000145')).toBe(false);
    expect(isValidTckn('01234567890')).toBe(false);
    const f = { partyType: 'INDIVIDUAL' as const, name: 'Ayşe Yılmaz', taxId: '10000000146', taxOffice: 'x', address: 'Moda Cad. 1', district: '', city: 'İstanbul', postalCode: '', email: 'a@b.co', phone: '' };
    expect(validateProfile(f)).toEqual({});
    expect(validateProfile({ ...f, taxId: '12345678901' }).taxId).toBeDefined();
    expect(validateProfile({ ...f, postalCode: '123' }).postalCode).toBeDefined();
    expect(validateProfile({ ...f, partyType: 'CORPORATE', taxId: '123' }).taxId).toBeDefined();
    expect(profileBody(f)).toMatchObject({ taxOffice: undefined, district: undefined, postalCode: undefined, phone: undefined });
  });
});

describe('şube arşivi ve şube sınırı', () => {
  it('şubeyi arşivler, arşivdekini geri açar', async () => {
    const archived = { ...branch, id: 'arsiv', name: 'Moda', archivedAt: '2026-12-05T00:00:00Z' };
    const { api } = renderApp('/panel/subeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /branches': (req: FakeRequest) => (req.query.get('archived') === 'true' ? [archived] : [branch]),
        [`POST /branches/${BRANCH_ID}/archive`]: { ...branch, archivedAt: '2026-12-11T00:00:00Z' },
        'POST /branches/arsiv/restore': { ...archived, archivedAt: null },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kadıköy arşivle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Kayıtları silinmez/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', `/branches/${BRANCH_ID}/archive`)).toHaveLength(1));

    await userEvent.click(await screen.findByRole('button', { name: 'Arşivdeki şubeler' }));
    expect(await screen.findByText(/^Moda/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Geri aç' }));
    await waitFor(() => expect(api.find('POST', '/branches/arsiv/restore')).toHaveLength(1));
  });

  it('şube sınırına takılınca sahibe abonelik bağlantısı gösterir', async () => {
    renderApp('/panel/subeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'POST /branches': reply(402, {
          code: 'BRANCH_LIMIT',
          message: 'Aboneliğiniz en fazla 5 etkin şubeye izin veriyor.',
          limit: 5,
          active: 5,
        }),
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Şube ekle' }));
    await userEvent.type(screen.getByLabelText('Şube adı'), 'Moda');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Aboneliğiniz en fazla 5 etkin şubeye izin veriyor.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Aboneliğe git' })).toHaveAttribute('href', '/panel/abonelik');
  });
});

describe('ilk abonelik kuponu', () => {
  it('indirimi yeniden hesaplar ve yalnızca son onaylanan toplamı ödeme isteğine ekler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': trialOverview({ profile }),
        'GET /modules': [],
        'GET /billing/quote': quoteRoute,
        'POST /billing/discount-quote': ({ body }: FakeRequest) => {
          const q = quoteFor(body.branches, body.period);
          const netKurus = q.netKurus - 10000;
          return { ...q, discountKurus: 10000, netKurus, taxKurus: netKurus / 5, totalKurus: netKurus * 1.2 };
        },
        'POST /billing/checkout': { status: 'ACTIVE' },
      },
    });
    await user.type(await screen.findByLabelText('Kupon kodu'), 'KA-12');
    const buy = screen.getByRole('button', { name: 'Test ödemesiyle abone ol' });
    expect(buy).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Uygula' }));
    expect(await screen.findByText('İlk ödeme indirimi')).toBeInTheDocument();
    expect(screen.getByText(/Kupon yalnızca ilk ödemede/)).toBeInTheDocument();
    expect(screen.getByText(/1\.068,00/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Yıllık/ }));
    expect(await screen.findByText(/11\.760,00/)).toBeInTheDocument();
    const plan = { couponCode: 'KA-12', branches: 1, period: 'YEARLY', modules: [] };
    expect(api.find('POST', '/billing/discount-quote').at(-1)?.body).toEqual(plan);
    await user.click(buy);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/11\.760,00.*ilk ödemeye/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Öde ve başlat' }));
    await waitFor(() => expect(api.find('POST', '/billing/checkout')).toHaveLength(1));
    expect(api.find('POST', '/billing/checkout')[0].body).toEqual({ ...plan, expectedTotalKurus: 1176000 });
  });

  it('reddedilen kupondan sonra tam ücreti sessizce tahsil etmez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': trialOverview({ profile }),
        'GET /modules': [],
        'GET /billing/quote': quoteRoute,
        'POST /billing/discount-quote': reply(400, { message: 'Kupon bu hesaba ait değil.' }),
      },
    });
    const field = await screen.findByLabelText('Kupon kodu');
    await user.type(field, 'ABC');
    const apply = screen.getByRole('button', { name: 'Uygula' });
    expect(apply).toBeDisabled();
    await user.type(field, '_123');
    await user.click(apply);
    expect(await screen.findByText('Kupon bu hesaba ait değil.')).toBeInTheDocument();
    const buy = screen.getByRole('button', { name: 'Test ödemesiyle abone ol' });
    expect(buy).toBeDisabled();
    expect(api.find('POST', '/billing/checkout')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(buy).toBeEnabled());
    expect(field).toHaveValue('');
    expect(screen.getByText(/1\.188,00/)).toBeInTheDocument();
  });
});
