import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AccountModule, BillingOverview, BillingProfile, MyAccess, Quote } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { initialModules, moduleList, toggleModule } from './BillingPage';
import { moduleStatus } from './ModulesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PRICES: Record<string, number> = { STOCK: 29_000, BONUS: 19_000, POS_HUB: 39_000 };

function mod(key: 'STOCK' | 'BONUS' | 'POS_HUB', over: Partial<AccountModule> = {}): AccountModule {
  const meta = {
    STOCK: { label: 'Stok', description: 'Depo ve reçete.', requires: [] as string[] },
    BONUS: { label: 'Prim ve hedef', description: 'Kademeli prim ve hedefler.', requires: [] as string[] },
    POS_HUB: { label: 'Kasa bağlantı merkezi', description: 'Dış kasadan satış çeker.', requires: ['STOCK'] },
  }[key];
  return {
    key,
    ...meta,
    enabled: false,
    switchedOn: false,
    available: true,
    basis: 'TRIAL',
    purchased: false,
    monthlyPerBranchKurus: PRICES[key],
    defaultEnabled: false,
    updatedAt: null,
    ...over,
  };
}

/** Sunucunun hesabı: temel 990/şube (1 şube) + modüller şube başına. */
function quoteRoute(req: FakeRequest): Quote {
  const branches = Number(req.query.get('branches'));
  const period = req.query.get('period') as 'MONTHLY' | 'YEARLY';
  const modules = (req.query.get('modules') ?? '').split(',').filter(Boolean);
  const base = branches * 99_000;
  const lines = modules.map((key) => ({ key, perBranchMonthlyKurus: PRICES[key], monthlyNetKurus: PRICES[key] * branches }));
  const monthly = base + lines.reduce((t, l) => t + l.monthlyNetKurus, 0);
  const net = period === 'MONTHLY' ? monthly : monthly * 10;
  return {
    branches,
    period,
    marketRevision: 8,
    modules,
    perBranchMonthlyKurus: Math.round(monthly / branches),
    baseMonthlyNetKurus: base,
    moduleLines: lines,
    monthlyNetKurus: monthly,
    netKurus: net,
    taxKurus: net / 5,
    totalKurus: net + net / 5,
    savingKurus: period === 'YEARLY' ? monthly * 2 : 0,
    vatPercent: 20,
    currency: 'TRY',
  };
}

const profile: BillingProfile = {
  partyType: 'CORPORATE',
  name: 'Yılmaz Gıda Ltd. Şti.',
  taxId: '1234567890',
  taxOffice: 'Kadıköy',
  address: 'Moda Cad. No: 1',
  district: null,
  city: 'İstanbul',
  postalCode: null,
  email: 'fatura@ornek.com',
  phone: null,
};

function trialOverview(): BillingOverview {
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
    profile,
    payments: [],
    provider: { key: 'fake', enabled: true, testMode: true },
  };
}

function activeOverview(modules: string[], nextModules: string[] | null = null): BillingOverview {
  return {
    ...trialOverview(),
    account: { id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'ACTIVE', reason: null, storedStatus: 'ACTIVE', trialEndsAt: null, accessEndsAt: null },
    trialDaysLeft: null,
    subscription: {
      status: 'ACTIVE',
      period: 'MONTHLY',
      branchLimit: 1,
      nextBranchLimit: null,
      nextPeriod: null,
      modules,
      nextModules,
      currentPeriodStart: '2026-12-01T00:00:00Z',
      currentPeriodEnd: '2027-01-01T00:00:00Z',
      cancelAtPeriodEnd: false,
      paymentMethodLabel: 'Test kartı •••• 0000',
    },
    payments: [
      {
        id: 'p1',
        kind: 'UPGRADE',
        status: 'SUCCEEDED',
        period: 'MONTHLY',
        branchCount: 1,
        modules: ['STOCK', 'BONUS'],
        netKurus: 19_000,
        taxKurus: 3_800,
        totalKurus: 22_800,
        currency: 'TRY',
        periodStart: '2026-12-10T00:00:00Z',
        periodEnd: '2027-01-01T00:00:00Z',
        failureReason: null,
        createdAt: '2026-12-10T00:00:00Z',
        invoice: null,
      },
    ],
  };
}

const LIST = [mod('STOCK'), mod('BONUS'), mod('POS_HUB')];

/** Standart abonelikte gelen modül: ayrıca satılmaz. */
const standard = (over: Partial<AccountModule> = {}): AccountModule =>
  ({ ...mod('STOCK', { switchedOn: true, enabled: true, ...over }), key: 'SALES', label: 'Satış ve kasa', standard: true, monthlyPerBranchKurus: 0 });

describe('modül seçimi yardımcıları', () => {
  it('eklenen modül gereken modülü de ekler, çıkarılan modül ona bağlıları da çıkarır', () => {
    expect(toggleModule([], 'POS_HUB', true, LIST)).toEqual(['STOCK', 'POS_HUB']);
    expect(toggleModule(['STOCK', 'BONUS', 'POS_HUB'], 'STOCK', false, LIST)).toEqual(['BONUS']);
    expect(toggleModule(['STOCK', 'POS_HUB'], 'POS_HUB', false, LIST)).toEqual(['STOCK']);
  });

  it('başlangıçta denemede açık olanlar ve menüden istenen modül seçilir', () => {
    const list = [mod('STOCK', { switchedOn: true, enabled: true }), mod('BONUS'), mod('POS_HUB')];
    expect(initialModules(list, null)).toEqual(['STOCK']);
    expect(initialModules(list, 'POS_HUB')).toEqual(['STOCK', 'POS_HUB']);
    expect(initialModules(list, 'YOK')).toEqual(['STOCK']);
    expect(moduleList([])).toBe('Yalnızca standart abonelik');
    expect(moduleList(['STOCK', 'BONUS'])).toBe('Stok, Prim ve hedef');
  });

  it('modül durumu: abonelikte, denemede, paket dışı', () => {
    expect(moduleStatus(mod('STOCK', { basis: 'SUBSCRIPTION', purchased: true, enabled: true })).label).toBe('Aboneliğinizde');
    expect(moduleStatus(mod('STOCK')).label).toBe('Denemede açık');
    expect(moduleStatus(mod('STOCK', { available: false, basis: 'SUBSCRIPTION' })).label).toBe('Paketinizde yok');
  });
});

describe('Ayarlar > Modüller: ücretli modüller', () => {
  it('abonelikte olmayan modülün anahtarı yok; sahip aboneliğe ekleme bağlantısını görür', async () => {
    const list = [
      mod('STOCK', { basis: 'SUBSCRIPTION', purchased: true, enabled: true, switchedOn: true }),
      mod('BONUS', { basis: 'SUBSCRIPTION', available: false, switchedOn: true }),
      mod('POS_HUB', { basis: 'SUBSCRIPTION', available: false }),
    ];
    const a = ownerAccess();
    a.modules = { STOCK: true, BONUS: false, POS_HUB: false };
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(a), 'GET /modules': list } });
    const bonus = (await screen.findByRole('heading', { name: 'Prim ve hedef' })).closest('.MuiCard-root') as HTMLElement;
    expect(within(bonus).getByText('Paketinizde yok')).toBeInTheDocument();
    expect(within(bonus).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(bonus).getByText(/Ayarlarınız saklı/)).toBeInTheDocument();
    expect(within(bonus).getByText(/Şube başına aylık ₺190 \+ KDV/)).toBeInTheDocument();
    expect(within(bonus).getByRole('link', { name: 'Aboneliğe ekle' })).toHaveAttribute('href', '/panel/abonelik?modul=BONUS');
    const sales = screen.getByRole('heading', { name: 'Stok' }).closest('.MuiCard-root') as HTMLElement;
    expect(within(sales).getByText('Aboneliğinizde')).toBeInTheDocument();
    expect(within(sales).getByRole('switch', { name: 'Stok modülü' })).toBeChecked();
    expect(screen.getByText(/Kasa bağlantı merkezi/, { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText(/Stok modülüyle birlikte çalışır/)).toBeInTheDocument();
  });

  it('hesap sahibi olmayan yönetici ekleme bağlantısı görmez', async () => {
    const a: MyAccess = ownerAccess();
    a.role = { ...a.role, name: 'Müdür', isOwner: false };
    renderApp('/panel/ayarlar/moduller', {
      ...signedIn,
      routes: { ...signedInRoutes(a), 'GET /modules': [mod('BONUS', { basis: 'SUBSCRIPTION', available: false })] },
    });
    expect(await screen.findByText('Hesap sahibi abonelikten ekleyebilir.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Aboneliğe ekle' })).not.toBeInTheDocument();
  });

  it('denemede bütün modüllerin ücretsiz denenebildiği anlatılır', async () => {
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /modules': LIST } });
    expect(await screen.findByText(/Deneme süresince bütün modülleri ücretsiz deneyebilirsiniz/)).toBeInTheDocument();
    expect(screen.getAllByText('Denemede açık')).toHaveLength(3);
  });
});

describe('abonelik: modül seçerek abone olma', () => {
  it('menüden istenen modül seçili gelir, bağımlılığı eklenir, fiyat ve ödeme modüllerle gider', async () => {
    const list = [mod('STOCK'), mod('BONUS', { switchedOn: true, enabled: true }), mod('POS_HUB')];
    const { api } = renderApp('/panel/abonelik?modul=POS_HUB', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': trialOverview(),
        'GET /modules': list,
        'GET /billing/quote': quoteRoute,
        'POST /billing/checkout': { status: 'ACTIVE' },
      },
    });
    // BONUS denemede açık, POS_HUB istendi, STOCK ona gerektiği için eklendi.
    expect(await screen.findByRole('checkbox', { name: /Kasa bağlantı merkezi/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Stok/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Prim ve hedef/ })).toBeChecked();
    // 990 + 290 + 190 + 390 = 1.860 + KDV = 2.232
    expect(await screen.findByText(/2\.232,00/)).toBeInTheDocument();
    expect(screen.getByText(/Stok \(1 × ₺290,00\)/)).toBeInTheDocument();

    // Stok çıkınca ona bağlı kasa merkezi de çıkar; seçilmeyenlerin kilitleneceği söylenir.
    await userEvent.click(screen.getByRole('checkbox', { name: /^Stok/ }));
    expect(screen.getByRole('checkbox', { name: /Kasa bağlantı merkezi/ })).not.toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: /Prim ve hedef/ }));
    expect(await screen.findByText(/Seçmediğiniz modüller \(Prim ve hedef\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Prim ve hedef/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Stok/ }));
    // 990 + 290 + 190 = 1.470 + KDV = 1.764
    expect(await screen.findByText(/1\.764,00/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Test ödemesiyle abone ol' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Modüller: Stok, Prim ve hedef/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Öde ve başlat' }));
    await waitFor(() => expect(api.find('POST', '/billing/checkout')).toHaveLength(1));
    expect(api.find('POST', '/billing/checkout')[0].body).toEqual({ branches: 1, period: 'MONTHLY', modules: ['STOCK', 'BONUS'], expectedTotalKurus: 176_400 });
  }, 20_000);
});

describe('abonelik: standart modüller ve ücretsiz süre', () => {
  const routes = (o: BillingOverview) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /billing': o,
    'GET /modules': [standard(), mod('POS_HUB', { requires: ['SALES'] })],
    'GET /billing/quote': quoteRoute,
  });
  const grant = { id: 'g1', module: null, startsAt: '2026-01-01T00:00:00Z', endsAt: '2099-03-05T09:00:00Z', branchName: null };

  it('satış ve kasa ek modül olarak seçtirilmez, eksik modül gibi de gösterilmez', async () => {
    renderApp('/panel/abonelik', { ...signedIn, routes: routes(trialOverview()) });
    const hub = await screen.findByRole('checkbox', { name: /Kasa bağlantı merkezi/ });
    expect(screen.queryByRole('checkbox', { name: /Satış ve kasa/ })).toBeNull();
    expect(screen.queryByText(/de eklenir/)).toBeNull();
    expect(screen.queryByText(/Seçmediğiniz modüller/)).toBeNull();
    expect(screen.getByText(/Satış ekranı, kasa, satış raporları, personel ve vardiya standart abonelikte/)).toBeVisible();
    await userEvent.click(hub);
    // 990 + 390 = 1.380 + KDV = 1.656
    expect(await screen.findByText(/1\.656,00/)).toBeInTheDocument();
  });

  it('modül sayfasında standart modül fiyatsız ve “Standart abonelikte” görünür', async () => {
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: routes(trialOverview()) });
    const card = within((await screen.findByRole('heading', { name: 'Satış ve kasa' })).closest('.MuiCard-root') as HTMLElement);
    expect(card.getByText('Standart abonelikte')).toBeVisible();
    expect(card.queryByText(/Şube başına aylık/)).toBeNull();
  });

  it('yalnız ücretsiz süreyle açık hesap bitişi görür ve abone olabilir', async () => {
    const o: BillingOverview = { ...activeOverview([]), freeGrants: [grant] };
    o.subscription = { ...o.subscription!, status: 'CANCELED', ended: true };
    renderApp('/panel/abonelik', { ...signedIn, routes: routes(o) });
    expect(await screen.findByText('Hesabınız 5 Mart 2099 tarihine kadar ücretsiz açık.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Test ödemesiyle abone ol' })).toBeInTheDocument();
    expect(screen.getByText('Şimdi abone olursanız ücretli dönem ücretsiz süre bitince başlar.')).toBeVisible();
    expect(screen.queryByText('Aboneliği yönet')).toBeNull();
  });

  it('ödeyen hesap tek şubeye verilen modül süresini durum kartında görür', async () => {
    const o: BillingOverview = { ...activeOverview([]), freeGrants: [{ ...grant, module: 'POS_HUB', branchName: 'Sahil' }] };
    renderApp('/panel/abonelik', { ...signedIn, routes: routes(o) });
    expect(await screen.findByText('Ücretsiz süre · Kasa bağlantı merkezi · Sahil')).toBeVisible();
    expect(screen.getByText('Aboneliği yönet')).toBeVisible();
  });
});

describe('abonelik: modül ekleme ve çıkarma', () => {
  const owned = (keys: string[]) =>
    LIST.map((m) =>
      keys.includes(m.key) ? { ...m, basis: 'SUBSCRIPTION' as const, purchased: true, enabled: true } : { ...m, basis: 'SUBSCRIPTION' as const, available: false },
    );

  it('modül ekler: fark çekilir ve bildirilir; ödemeler listesinde modüller görünür', async () => {
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(['STOCK']),
        'GET /modules': owned(['STOCK']),
        'GET /billing/quote': quoteRoute,
        'POST /billing/modules/preview': { maximumChargeKurus: 22_800, subscriptionRevision: 321, marketRevision: 8 },
        'POST /billing/modules': { status: 'UPDATED', chargedKurus: 22_800, added: ['BONUS'], removedAtRenewal: [] },
      },
    });
    expect(await screen.findByText('Stok', { selector: 'p' })).toBeInTheDocument();
    const payments = screen.getByRole('table', { name: 'Ödemeler' });
    expect(within(payments).getByText(/Abonelik farkı, 1 şube \+ Stok, Prim ve hedef/)).toBeInTheDocument();

    const update = await screen.findByRole('button', { name: 'Modülleri güncelle' });
    expect(update).toBeDisabled();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Prim ve hedef/ }));
    expect(screen.getByText(/Eklenecek: Prim ve hedef\. Hemen açılır/)).toBeInTheDocument();
    await userEvent.click(update);
    const dialog = await screen.findByRole('dialog', { name: 'Modülleri güncelle' });
    expect(await within(dialog).findByText(/en fazla ₺228,00/)).toBeInTheDocument();
    expect(api.find('POST','/billing/modules')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Öde ve ekle' }));
    expect(await screen.findByText(/Prim ve hedef açıldı\. ₺228,00 çekildi\./)).toBeInTheDocument();
    expect(api.find('POST', '/billing/modules')[0].body).toEqual({ modules: ['STOCK', 'BONUS'], marketRevision: 8, maximumChargeKurus: 22_800, subscriptionRevision: 321 });
  });

  it('modül çıkarma dönem sonuna planlanır; planlanan liste durumda görünür', async () => {
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(['STOCK', 'BONUS']),
        'GET /modules': owned(['STOCK', 'BONUS']),
        'GET /billing/quote': quoteRoute,
        'POST /billing/modules': { status: 'SCHEDULED', added: [], removedAtRenewal: ['BONUS'] },
      },
    });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Prim ve hedef/ }));
    expect(screen.getByText(/Çıkarılacak: Prim ve hedef\. .* tarihine kadar çalışır, sonra kilitlenir\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Modülleri güncelle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Modülleri güncelle' });
    expect(within(dialog).getByText(/sonraki dönemde ücretlendirilmez/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText(/Prim ve hedef .* sonrasında kapanacak\./)).toBeInTheDocument();
    expect(api.find('POST', '/billing/modules')[0].body).toEqual({ modules: ['STOCK'], maximumChargeKurus: 0 });
  });

  it('planlanmış çıkarma durum kartında ve seçimde görünür', async () => {
    renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(['STOCK', 'BONUS'], ['STOCK']),
        'GET /modules': owned(['STOCK', 'BONUS']),
        'GET /billing/quote': quoteRoute,
      },
    });
    expect(await screen.findByText(/sonrası modüller/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Prim ve hedef/ })).not.toBeChecked());
    expect(screen.getByRole('checkbox', { name: /^Stok/ })).toBeChecked();
  });
});

it('kapalı modülü denemedeki durumdan veya bağlantıdan seçmez, bağımlı yeni satışı da durdurur', () => {
  const items = [mod('STOCK', { open: false, switchedOn: true }), mod('POS_HUB')];
  expect(initialModules(items, 'POS_HUB')).toEqual([]);
  expect(toggleModule([], 'STOCK', true, items)).toEqual([]);
  expect(toggleModule(['STOCK'], 'POS_HUB', true, items)).toEqual(['STOCK', 'POS_HUB']);
});
