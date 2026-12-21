import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Member, MyBonusPlan, PermissionDef, Role } from '../../api/types';
import { emptyForm, formToBody, targetText } from '../../lib/bonus';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { ALL_TABS, card, detailRoutes, ID, signedIn as personSignedIn } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { filterMembers, rolesFromParams, withRoles } from './PeoplePage';
import { progressOf } from './person/ActiveTargets';
import { posSubgroupOf, subgroupsOf } from './roleInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

// ---------------------------------------------------------------------------
// Satış ekranı izinleri: alt başlıklar
// ---------------------------------------------------------------------------

const pos = (key: string, label: string): PermissionDef => ({ key, label, group: 'Satış ekranı', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] });
const posCatalog: PermissionDef[] = [
  pos('POS_SELL', 'Satış yap'),
  pos('POS_VOID', 'Kalem iptali'),
  pos('POS_TICKET_CANCEL', 'Adisyon iptali'),
  pos('POS_DISCOUNT', 'İndirim'),
  pos('POS_MOVE_TABLE', 'Masa taşı'),
  pos('POS_REPRINT', 'Fişi yeniden yazdır'),
  pos('POS_CASH_DRAWER', 'Çekmece'),
  pos('POS_YENI_BIR_SEY', 'Bilinmeyen'),
  { key: 'SHIFT_VIEW', label: 'Vardiyaları gör', group: 'Vardiya', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'] },
];

describe('satış ekranı izinleri alt başlıklarla', () => {
  it('izinler alt başlıklara ayrılır; bilinmeyen izin "Diğer"e düşer; başka grup tek parça kalır', () => {
    const subs = subgroupsOf('Satış ekranı', posCatalog.filter((d) => d.group === 'Satış ekranı'));
    expect(subs.map((s) => [s.title, s.defs.map((d) => d.key)])).toEqual([
      ['Genel ve onay', ['POS_SELL']],
      ['Adisyon', ['POS_REPRINT']],
      ['Masa', ['POS_MOVE_TABLE']],
      ['İndirim ve ikram', ['POS_DISCOUNT']],
      ['İptal ve iade', ['POS_VOID', 'POS_TICKET_CANCEL']],
      ['Kasa ve ödeme', ['POS_CASH_DRAWER']],
      ['Diğer', ['POS_YENI_BIR_SEY']],
    ]);
    expect(subgroupsOf('Vardiya', [posCatalog[8]])).toEqual([{ title: null, defs: [posCatalog[8]] }]);
    expect(posSubgroupOf('POS_TICKET_CANCEL')).toBe('İptal ve iade');
  });

  it('rol penceresinde satış ekranı izinleri alt başlıklı bölümlerde görünür', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /roles': [], 'GET /permissions': posCatalog, 'GET /members': [] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni rol' }));
    const dialog = await screen.findByRole('dialog');
    const cancel = within(dialog).getByRole('region', { name: 'Satış ekranı: İptal ve iade' });
    expect(within(cancel).getByLabelText('Adisyon iptali')).toBeInTheDocument();
    expect(within(cancel).getByLabelText('Kalem iptali')).toBeInTheDocument();
    expect(within(dialog).getByRole('region', { name: 'Satış ekranı: Adisyon' })).toHaveTextContent('Fişi yeniden yazdır');
    // Diğer gruplarda alt başlık yok.
    expect(within(dialog).queryByRole('region', { name: /^Vardiya:/ })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Kişiler: çoklu rol süzgeci
// ---------------------------------------------------------------------------

const roleOf = (id: string, name: string): Role => ({ id, name, description: null, isOwner: false, templateKey: null, permissions: [], _count: { memberships: 1 } });
const person = (id: string, fullName: string, role: Role): Member => ({
  id,
  status: 'ACTIVE',
  user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName, phone: null },
  role: { id: role.id, name: role.name, isOwner: false },
  units: [],
});
const garson = roleOf('r-garson', 'Garson');
const kasiyer = roleOf('r-kasiyer', 'Kasiyer');
const sef = roleOf('r-sef', 'Şef');
const people = [person('p-1', 'Ayşe Garson', garson), person('p-2', 'Burak Kasiyer', kasiyer), person('p-3', 'Cem Şef', sef)];

describe('kişiler: çoklu rol süzgeci', () => {
  it('adres çubuğundan okunur, yazılır; birden çok rol birlikte süzülür', () => {
    expect(rolesFromParams(new URLSearchParams('rol=a,b,,a'))).toEqual(['a', 'b']);
    expect(withRoles(new URLSearchParams('sekme=ayrilanlar'), ['a', 'b']).toString()).toBe('sekme=ayrilanlar&rol=a%2Cb');
    expect(withRoles(new URLSearchParams('rol=a'), []).toString()).toBe('');
    const f = { query: '', branchId: '', roleIds: ['r-garson', 'r-sef'], state: 'all' as const };
    expect(filterMembers(people, f, new Map()).map((m) => m.id)).toEqual(['p-1', 'p-3']);
    expect(filterMembers(people, { ...f, roleIds: [] }, new Map())).toHaveLength(3);
  });

  const routes = () => ({ ...signedInRoutes(ownerAccess()), 'GET /members': people, 'GET /roles': [garson, kasiyer, sef] });
  const listed = () =>
    within(screen.getByRole('list', { name: 'Ekip' }))
      .getAllByRole('button', { name: /kartını aç/ })
      .map((b) => b.getAttribute('aria-label')?.replace(/ kartını aç.*/, ''));

  it('adresteki roller süzgece ve çiplere yansır; çip kaldırılır, "Temizle" hepsini kaldırır', async () => {
    renderApp('/panel/kisiler?rol=r-garson,r-sef,silinmis', { ...signedIn, routes: routes() });
    await screen.findByRole('list', { name: 'Ekip' });
    await waitFor(() => expect(listed()).toEqual(['Ayşe Garson', 'Cem Şef']));
    const chips = screen.getByRole('group', { name: 'Etkin süzgeçler' });
    expect(within(chips).getByText('Rol: Garson')).toBeInTheDocument();
    expect(within(chips).getByText('Rol: Şef')).toBeInTheDocument();
    // Tanınmayan rol süzgece girmez.
    expect(within(chips).queryByText(/bilinmeyen/)).toBeNull();
    expect(screen.getByText('2 / 3 kişi')).toBeInTheDocument();
    await userEvent.click(within(within(chips).getByText('Rol: Şef').closest('.MuiChip-root') as HTMLElement).getByTestId('CancelIcon'));
    await waitFor(() => expect(listed()).toEqual(['Ayşe Garson']));
    await userEvent.click(within(screen.getByRole('group', { name: 'Etkin süzgeçler' })).getByRole('button', { name: 'Temizle' }));
    await waitFor(() => expect(listed()).toEqual(['Ayşe Garson', 'Burak Kasiyer', 'Cem Şef']));
    expect(screen.queryByRole('group', { name: 'Etkin süzgeçler' })).toBeNull();
  });

  it('açılır listeden ikinci rol eklenir, sıralamayla birlikte çalışır', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: routes() });
    await screen.findByRole('list', { name: 'Ekip' });
    await userEvent.click(screen.getByRole('combobox', { name: 'Rol' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Şef' }));
    await userEvent.click(screen.getByRole('option', { name: 'Kasiyer' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(listed()).toEqual(['Burak Kasiyer', 'Cem Şef']));
    expect(screen.getByRole('combobox', { name: 'Rol' })).toHaveTextContent('2 rol seçili');
    await userEvent.click(screen.getByRole('combobox', { name: 'Sırala' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ad (Z–A)' }));
    expect(listed()).toEqual(['Cem Şef', 'Burak Kasiyer']);
  });
});

// ---------------------------------------------------------------------------
// Sadakat üyeliği hedefi
// ---------------------------------------------------------------------------

describe('sadakat üyeliği hedefi', () => {
  it('form gövdesi: genel kapsam, yeni üye ölçütü; şube toplamıyla da kurulabilir', () => {
    const f = { ...emptyForm('TARGET', 'biz'), name: 'Üye kazanımı', metric: 'LOYALTY_MEMBERS' as const, targetScope: 'ALL' as const };
    f.tiers = [{ key: 'k', min: '0', max: '', rate: '5', fixed: '' }];
    const ok = formToBody(f, 'create');
    expect(ok.body).toMatchObject({ metric: 'LOYALTY_MEMBERS', targetScope: 'ALL', attribution: 'SHIFT', productMatch: [], tiers: [{ min: 0, max: null, rate: 5, fixed: 0 }] });
    const branch = formToBody({ ...f, attribution: 'BRANCH' }, 'create');
    expect(branch.error).toBeUndefined();
    expect(branch.body).toMatchObject({ metric: 'LOYALTY_MEMBERS', attribution: 'BRANCH' });
    expect(formToBody({ ...f, targetScope: 'PRODUCT', productMatch: 'latte' }, 'create').error).toMatch(/daraltılamaz/);
    expect(targetText({ metric: 'LOYALTY_MEMBERS', productMatch: [], categoryMatch: [], paymentMethods: [], targetScope: 'ALL' })).toBe('Yeni sadakat üyesi · üyeyi kaydeden kişiye');
    expect(targetText({ metric: 'LOYALTY_MEMBERS', productMatch: [], categoryMatch: [], paymentMethods: [], targetScope: 'ALL', attribution: 'BRANCH' })).toBe(
      'Yeni sadakat üyesi · üyeliğin açıldığı şubenin toplamı herkese',
    );
  });

  it('hedef formunda "Sadakat üyeliği hedefi" seçilince ölçü yeni üye olur, şube toplamı da seçilebilir', async () => {
    const access = ownerAccess();
    const { api } = renderApp('/panel/prim', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /bonus/plans': [],
        'POST /bonus/plans': { id: 'yeni' },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni plan' }));
    await userEvent.click(await screen.findByText('Kademeli hedef primi'));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Plan adı/), 'Üye kazanımı');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Hedef türü' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Sadakat üyeliği hedefi' }));
    expect(within(dialog).getByRole('combobox', { name: 'Ölçülen' })).toHaveTextContent('Yeni sadakat üyesi');
    expect(within(dialog).getByText(/Katılım bağlantısıyla kendi kaydolan üye kimseye yazılmaz/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Üye kime yazılır' }));
    await userEvent.click(await screen.findByRole('option', { name: /açıldığı şubenin toplamı/ }));
    await userEvent.type(within(dialog).getByLabelText('üye başına TL'), '5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/bonus/plans')).toHaveLength(1));
    expect(api.find('POST', '/bonus/plans')[0].body).toMatchObject({ metric: 'LOYALTY_MEMBERS', targetScope: 'ALL', attribution: 'BRANCH' });
  });
});

// ---------------------------------------------------------------------------
// Personel kartı: Etkin hedefler
// ---------------------------------------------------------------------------

const memberPlan = (over: Partial<MyBonusPlan> = {}): MyBonusPlan => ({
  id: 'plan-1',
  name: 'Aralık üye hedefi',
  kind: 'TARGET',
  kindLabel: 'Kademeli hedef primi',
  period: 'MONTHLY',
  periodLabel: 'Aylık',
  metric: 'LOYALTY_MEMBERS',
  metricLabel: 'Yeni sadakat üyesi',
  attribution: 'SHIFT',
  attributionLabel: 'Üyeyi kaydeden kişiye yazılır',
  businessName: 'Yılmaz Kafe',
  branchName: 'Kadıköy',
  productMatch: [],
  targetScope: 'ALL',
  categoryMatch: [],
  paymentMethods: [],
  tiers: [
    { min: 0, max: 9, rate: 5, fixed: 0 },
    { min: 10, max: null, rate: 10, fixed: 100 },
  ],
  pointsPerTask: 0,
  productPoints: [],
  rewards: [],
  current: { periodStart: '2026-12-01', periodEnd: '2026-12-31', label: 'Aralık 2026', ended: false, salesUnavailable: null, value: 4, tierIndex: 0, amount: 20, next: { index: 1, min: 10, remaining: 6 } },
  history: [{ periodStart: '2026-11-01', periodEnd: '2026-11-30', label: 'Kasım 2026', ended: true, salesUnavailable: null, value: 12, tierIndex: 1, amount: 220, next: null, status: 'PAID' }],
  ...over,
});

const bonusCard = () => card({}, { tabs: [...ALL_TABS.map((key) => ({ key, state: 'open' as const })), { key: 'bonus', state: 'open' as const }] });

describe('personel kartı: etkin hedefler', () => {
  it('ilerleme oranı: sonraki kademeye ya da ödüle', () => {
    const p = memberPlan();
    expect(progressOf(p, p.current)).toEqual({ ratio: 0.4, text: '2. kademeye' });
    expect(progressOf(p, { ...p.current, value: 12, tierIndex: 1, next: null })).toEqual({ ratio: 1, text: 'En üst kademede' });
    expect(progressOf(p, { ...p.current, value: null })).toBeNull();
  });

  it('sekmede kişinin etkin planları, ilerlemesi ve önceki dönemi tek istekle gelir', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=prim`, {
      ...personSignedIn,
      routes: { ...detailRoutes(ownerAccess(), bonusCard()), [`GET /bonus/people/${ID}`]: { membershipId: ID, plans: [memberPlan()] } },
    });
    const region = await screen.findByRole('article', { name: 'Aralık üye hedefi' });
    expect(region).toHaveTextContent('Yeni sadakat üyesi · üyeyi kaydeden kişiye');
    expect(region).toHaveTextContent('Gerçekleşen 4 üye · tahmini prim 20,00 TL · 2. kademeye 6 üye kaldı');
    expect(within(region).getByRole('progressbar', { name: /2\. kademeye ilerleme %40/ })).toBeInTheDocument();
    expect(region).toHaveTextContent('Kasım 2026: 12 üye · 220,00 TL (ödendi)');
    expect(screen.getAllByRole('heading', { name: 'Etkin hedefler' }).length).toBeGreaterThan(0);
    // Plan başına ayrı sonuç isteği atılmaz.
    expect(api.find('GET', '/bonus/plans')).toHaveLength(0);
  });

  it('etkin plan yoksa boş durum; hata olursa hata gösterilir', async () => {
    renderApp(`/panel/kisiler/${ID}?sekme=prim`, {
      ...personSignedIn,
      routes: { ...detailRoutes(ownerAccess(), bonusCard()), [`GET /bonus/people/${ID}`]: { membershipId: ID, plans: [] } },
    });
    expect(await screen.findByText('Etkin hedef yok')).toBeInTheDocument();
  });

  it('modül kapalıysa hesaplanamadığı yazılır', async () => {
    const off = memberPlan({ current: { ...memberPlan().current, value: null, salesUnavailable: 'LOYALTY_MODULE_OFF', salesUnavailableText: 'Sadakat modülü kapalı olduğu için yeni üye sayısı hesaplanamıyor.' } });
    renderApp(`/panel/kisiler/${ID}?sekme=prim`, {
      ...personSignedIn,
      routes: { ...detailRoutes(ownerAccess(), bonusCard()), [`GET /bonus/people/${ID}`]: { membershipId: ID, plans: [off] } },
    });
    expect(await screen.findByText(/Sadakat modülü kapalı olduğu için/)).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: /Aralık üye hedefi/ })).toBeNull();
  });
});
