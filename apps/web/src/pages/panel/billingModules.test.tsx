import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AccountModule, BillingOverview, BillingProfile, MyAccess, Quote } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { initialModules, moduleList, toggleModule } from './BillingPage';
import { moduleStatus } from './ModulesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PRICES: Record<string, number> = { SALES: 29_000, BONUS: 19_000, POS_HUB: 39_000 };

function mod(key: 'SALES' | 'BONUS' | 'POS_HUB', over: Partial<AccountModule> = {}): AccountModule {
  const meta = {
    SALES: { label: 'Satış ve kasa', description: 'Kasa satışlarını içeri alır.', requires: [] as string[] },
    BONUS: { label: 'Prim ve hedef', description: 'Kademeli prim ve hedefler.', requires: [] as string[] },
    POS_HUB: { label: 'Kasa bağlantı merkezi', description: 'Dış kasadan satış çeker.', requires: ['SALES'] },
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
        modules: ['SALES', 'BONUS'],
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

const LIST = [mod('SALES'), mod('BONUS'), mod('POS_HUB')];

describe('modül seçimi yardımcıları', () => {
  it('eklenen modül gereken modülü de ekler, çıkarılan modül ona bağlıları da çıkarır', () => {
    expect(toggleModule([], 'POS_HUB', true, LIST)).toEqual(['SALES', 'POS_HUB']);
    expect(toggleModule(['SALES', 'BONUS', 'POS_HUB'], 'SALES', false, LIST)).toEqual(['BONUS']);
    expect(toggleModule(['SALES', 'POS_HUB'], 'POS_HUB', false, LIST)).toEqual(['SALES']);
  });

  it('başlangıçta denemede açık olanlar ve menüden istenen modül seçilir', () => {
    const list = [mod('SALES', { switchedOn: true, enabled: true }), mod('BONUS'), mod('POS_HUB')];
    expect(initialModules(list, null)).toEqual(['SALES']);
    expect(initialModules(list, 'POS_HUB')).toEqual(['SALES', 'POS_HUB']);
    expect(initialModules(list, 'YOK')).toEqual(['SALES']);
    expect(moduleList([])).toBe('Yalnızca temel paket');
    expect(moduleList(['SALES', 'BONUS'])).toBe('Satış ve kasa, Prim ve hedef');
  });

  it('modül durumu: abonelikte, denemede, paket dışı', () => {
    expect(moduleStatus(mod('SALES', { basis: 'SUBSCRIPTION', purchased: true, enabled: true })).label).toBe('Aboneliğinizde');
    expect(moduleStatus(mod('SALES')).label).toBe('Denemede açık');
    expect(moduleStatus(mod('SALES', { available: false, basis: 'SUBSCRIPTION' })).label).toBe('Paketinizde yok');
  });
});

describe('Ayarlar > Modüller: ücretli modüller', () => {
  it('abonelikte olmayan modülün anahtarı yok; sahip aboneliğe ekleme bağlantısını görür', async () => {
    const list = [
      mod('SALES', { basis: 'SUBSCRIPTION', purchased: true, enabled: true, switchedOn: true }),
      mod('BONUS', { basis: 'SUBSCRIPTION', available: false, switchedOn: true }),
      mod('POS_HUB', { basis: 'SUBSCRIPTION', available: false }),
    ];
    const a = ownerAccess();
    a.modules = { SALES: true, BONUS: false, POS_HUB: false };
    renderApp('/panel/ayarlar/moduller', { ...signedIn, routes: { ...signedInRoutes(a), 'GET /modules': list } });
    const bonus = (await screen.findByRole('heading', { name: 'Prim ve hedef' })).closest('.MuiCard-root') as HTMLElement;
    expect(within(bonus).getByText('Paketinizde yok')).toBeInTheDocument();
    expect(within(bonus).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(bonus).getByText(/Ayarlarınız saklı/)).toBeInTheDocument();
    expect(within(bonus).getByText(/Şube başına aylık ₺190 \+ KDV/)).toBeInTheDocument();
    expect(within(bonus).getByRole('link', { name: 'Aboneliğe ekle' })).toHaveAttribute('href', '/panel/abonelik?modul=BONUS');
    const sales = screen.getByRole('heading', { name: 'Satış ve kasa' }).closest('.MuiCard-root') as HTMLElement;
    expect(within(sales).getByText('Aboneliğinizde')).toBeInTheDocument();
    expect(within(sales).getByRole('switch', { name: 'Satış ve kasa modülü' })).toBeChecked();
    expect(screen.getByText(/Kasa bağlantı merkezi/, { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText(/Satış ve kasa modülüyle birlikte çalışır/)).toBeInTheDocument();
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
    const list = [mod('SALES'), mod('BONUS', { switchedOn: true, enabled: true }), mod('POS_HUB')];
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
    // BONUS denemede açık, POS_HUB istendi, SALES ona gerektiği için eklendi.
    expect(await screen.findByRole('checkbox', { name: /Kasa bağlantı merkezi/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Satış ve kasa/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Prim ve hedef/ })).toBeChecked();
    // 990 + 290 + 190 + 390 = 1.860 + KDV = 2.232
    expect(await screen.findByText(/2\.232,00/)).toBeInTheDocument();
    expect(screen.getByText(/Satış ve kasa \(1 × ₺290,00\)/)).toBeInTheDocument();

    // Satış çıkınca ona bağlı kasa merkezi de çıkar; seçilmeyenlerin kilitleneceği söylenir.
    await userEvent.click(screen.getByRole('checkbox', { name: /^Satış ve kasa/ }));
    expect(screen.getByRole('checkbox', { name: /Kasa bağlantı merkezi/ })).not.toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: /Prim ve hedef/ }));
    expect(await screen.findByText(/Seçmediğiniz modüller \(Prim ve hedef\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Prim ve hedef/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Satış ve kasa/ }));
    // 990 + 290 + 190 = 1.470 + KDV = 1.764
    expect(await screen.findByText(/1\.764,00/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Test ödemesiyle abone ol' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Modüller: Satış ve kasa, Prim ve hedef/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Öde ve başlat' }));
    await waitFor(() => expect(api.find('POST', '/billing/checkout')).toHaveLength(1));
    expect(api.find('POST', '/billing/checkout')[0].body).toEqual({ branches: 1, period: 'MONTHLY', modules: ['SALES', 'BONUS'], expectedTotalKurus: 176_400 });
  }, 20_000);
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
        'GET /billing': activeOverview(['SALES']),
        'GET /modules': owned(['SALES']),
        'GET /billing/quote': quoteRoute,
        'POST /billing/modules/preview': { maximumChargeKurus: 22_800, subscriptionRevision: 321, marketRevision: 8 },
        'POST /billing/modules': { status: 'UPDATED', chargedKurus: 22_800, added: ['BONUS'], removedAtRenewal: [] },
      },
    });
    expect(await screen.findByText('Satış ve kasa', { selector: 'p' })).toBeInTheDocument();
    const payments = screen.getByRole('table', { name: 'Ödemeler' });
    expect(within(payments).getByText(/Abonelik farkı, 1 şube \+ Satış ve kasa, Prim ve hedef/)).toBeInTheDocument();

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
    expect(api.find('POST', '/billing/modules')[0].body).toEqual({ modules: ['SALES', 'BONUS'], marketRevision: 8, maximumChargeKurus: 22_800, subscriptionRevision: 321 });
  });

  it('modül çıkarma dönem sonuna planlanır; planlanan liste durumda görünür', async () => {
    const { api } = renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(['SALES', 'BONUS']),
        'GET /modules': owned(['SALES', 'BONUS']),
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
    expect(api.find('POST', '/billing/modules')[0].body).toEqual({ modules: ['SALES'], maximumChargeKurus: 0 });
  });

  it('planlanmış çıkarma durum kartında ve seçimde görünür', async () => {
    renderApp('/panel/abonelik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /billing': activeOverview(['SALES', 'BONUS'], ['SALES']),
        'GET /modules': owned(['SALES', 'BONUS']),
        'GET /billing/quote': quoteRoute,
      },
    });
    expect(await screen.findByText(/sonrası modüller/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Prim ve hedef/ })).not.toBeChecked());
    expect(screen.getByRole('checkbox', { name: /^Satış ve kasa/ })).toBeChecked();
  });
});

it('kapalı modülü denemedeki durumdan veya bağlantıdan seçmez, bağımlı yeni satışı da durdurur', () => {
  const items = [mod('SALES', { open: false, switchedOn: true }), mod('POS_HUB')];
  expect(initialModules(items, 'POS_HUB')).toEqual([]);
  expect(toggleModule([], 'SALES', true, items)).toEqual([]);
  expect(toggleModule(['SALES'], 'POS_HUB', true, items)).toEqual(['SALES', 'POS_HUB']);
});
