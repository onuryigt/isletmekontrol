import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { notificationTarget } from '../../components/NotificationBell';
import { daysLeftText, formFromProfile, profileFormError, profilePatch, profileValueText } from '../../lib/personnel';
import { BRANCH_ID, BUSINESS_ID, branch, ownerAccess, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { BRANCH2, card, change, ID, member, profile, signedIn } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { filterMembers, matchesSearch, memberBranchIds, memberState } from './PeoplePage';
import type { PersonTabDef } from './person/tabRegistry';
import { sensitiveOf } from './roleInsights';
import { PERSON_TABS, visibleTabs } from './person/tabRegistry';

describe('personel dosyası: yardımcılar', () => {
  it('kişinin durumunu, şubelerini ve aramayı hesaplar', () => {
    expect(memberState({ status: 'ACTIVE', leftOn: null })).toBe('ACTIVE');
    expect(memberState({ status: 'DISABLED', leftOn: null })).toBe('PASSIVE');
    expect(memberState({ status: 'DISABLED', leftOn: '2026-11-30' })).toBe('DEPARTED');

    const branches = [branch, { ...branch, id: BRANCH2, name: 'Moda' }];
    expect(memberBranchIds({ units: [] }, branches)).toBeNull();
    expect(memberBranchIds({ units: [{ branchId: BRANCH2 }] }, branches)).toEqual([BRANCH2]);
    expect(memberBranchIds({ units: [{ businessId: BUSINESS_ID }] }, branches)).toEqual([BRANCH_ID, BRANCH2]);

    const m = { user: { id: 'u', fullName: 'Işıl Çağlar', email: 'isil@ornek.com', phone: '+90 555 123 45 67' } };
    expect(matchesSearch(m, '')).toBe(true);
    expect(matchesSearch(m, 'ISIL')).toBe(true);
    expect(matchesSearch(m, 'çağ')).toBe(true);
    expect(matchesSearch(m, 'caglar')).toBe(true);
    expect(matchesSearch(m, 'ornek.com')).toBe(true);
    expect(matchesSearch(m, '123 45')).toBe(true);
    expect(matchesSearch(m, 'mehmet')).toBe(false);

    // Durum çipleri: mesaisi kapalı olanlar ve belge uyarısı olanlar personel dosyasından süzülür.
    const team = [member('a', 'Ali Demir'), member('b', 'Bora Can', { shiftEnabled: false }), member('c', 'Işıl Çağlar', { status: 'DISABLED', shiftEnabled: false })];
    const f = { query: '', branchId: '', roleIds: [] as string[], state: 'all' as const };
    const extra = new Map([['a', { ...card().person, id: 'a', documents: { total: 1, expired: 0, expiring: 1, missing: 0 } }]]);
    expect(filterMembers(team, { ...f, state: 'shiftOff' }, new Map()).map((x) => x.id)).toEqual(['b']);
    expect(filterMembers(team, { ...f, state: 'docs' }, new Map(), [], extra).map((x) => x.id)).toEqual(['a']);
    expect(filterMembers(team, { ...f, query: 'CAGLAR' }, new Map()).map((x) => x.id)).toEqual(['c']);
  });

  it('özlük formu yalnızca değişen alanları gönderir; hassas alan yalnızca yazılınca ya da silinince gider', () => {
    const initial = formFromProfile(profile());
    expect(initial.city).toBe('İstanbul');
    expect(initial.iban).toBe('');
    expect(profilePatch(initial, initial)).toEqual({});
    expect(profilePatch({ ...initial, city: 'İzmir', lastSchool: ' Moda Lisesi ', childCount: '2', district: '' }, initial)).toEqual({
      city: 'İzmir',
      lastSchool: 'Moda Lisesi',
      childCount: 2,
      district: null,
    });
    expect(profilePatch({ ...initial, iban: 'TR33 0006 1005 1978 6457 8413 26' }, initial)).toEqual({ iban: 'TR33 0006 1005 1978 6457 8413 26' });
    expect(profilePatch(initial, initial, ['nationalId'])).toEqual({ nationalId: null });
    expect(profileFormError({ ...initial, salaryDay: '45' })).toMatch(/Maaş ödeme günü/);
    expect(profileFormError(initial)).toBeNull();
  });

  it('alan değerlerini ve belge sürelerini okunur yazar', () => {
    expect(profileValueText('maritalStatus', 'MARRIED')).toBe('Evli');
    expect(profileValueText('nationality', 'TR')).toBe('Türkiye');
    expect(profileValueText('birthDate', '1995-04-12')).toBe('12.04.1995');
    expect(profileValueText('city', null)).toBe('');
    expect(daysLeftText(11)).toBe('11 gün kaldı');
    expect(daysLeftText(0)).toBe('Bugün doluyor');
    expect(daysLeftText(-5)).toBe('5 gün önce doldu');
  });

  it('sekme kaydı: sırayı kayıt, görünürlüğü sunucu belirler; yeni sekme kendi görünürlüğünü verebilir', () => {
    const c = card({}, { tabs: [{ key: 'account', state: 'open' }, { key: 'overview', state: 'open' }, { key: 'bonus', state: 'locked', module: 'BONUS' }] });
    expect(visibleTabs(c, ownerAccess()).map((t) => `${t.def.key}:${t.state}`)).toEqual(['overview:open', 'workConditions:open', 'bonus:locked', 'account:open', 'hrScore:open', 'permissionOverrides:open']);
    const payments: PersonTabDef = { key: 'payments', slug: 'odemeler', label: 'Ödemeler', Component: () => null, visible: (_card, access) => (access?.role.isOwner ? 'open' : false) };
    expect(visibleTabs(c, ownerAccess(), [...PERSON_TABS, payments]).map((t) => t.def.key)).toContain('payments');
    expect(visibleTabs(c, staffAccess(), [...PERSON_TABS, payments]).map((t) => t.def.key)).not.toContain('payments');
    expect(new Set(PERSON_TABS.map((t) => t.slug)).size).toBe(PERSON_TABS.length);
  });

  it('personel dosyası bildirimleri ilgili ekrana götürür', () => {
    const link = `/panel/kisiler/${ID}?sekme=belgeler`;
    expect(notificationTarget({ kind: 'PERSONNEL_DOCUMENT_EXPIRING', entityType: 'MEMBER', link }, 'panel')).toBe(link);
    expect(notificationTarget({ kind: 'PERSONNEL_DOCUMENT_EXPIRING', entityType: 'MEMBER', link }, 'staff')).toBeNull();
    expect(notificationTarget({ kind: 'PERSONNEL_CHANGE_APPROVED', entityType: 'MEMBER', link: '/m/dosyam' }, 'staff')).toBe('/m/dosyam');
    expect(notificationTarget({ kind: 'PERSONNEL_RECORD_ADDED', entityType: 'MEMBER', link: 'https://kotu.example/panel' }, 'panel')).toBe('/m/dosyam');
  });
});

describe('roller sayfası uyarısı', () => {
  it('hassas özlük izni dikkat isteyen izinler arasında sayılır', () => {
    const role = { isOwner: false, permissions: [{ permission: 'PERSONNEL_VIEW', scope: 'BRANCH' as const }, { permission: 'PERSONNEL_SENSITIVE', scope: 'ACCOUNT' as const }] };
    expect(sensitiveOf(role)).toEqual(['kimlik numarası ve IBAN görür']);
  });
});

describe('kişiler listesi', () => {
  const members = [
    member('m-owner', 'Ayşe Yılmaz', { role: { id: 'r-owner', name: 'Hesap Sahibi', isOwner: true }, units: [] }),
    member(ID, 'Ali Demir'),
    member('m-2', 'Bora Can', { shiftEnabled: false, role: { id: 'r-mgr', name: 'Şube Müdürü', isOwner: false } }),
    member('m-3', 'Işıl Çağlar', { status: 'DISABLED' }),
    member('m-4', 'Deniz Ak', { status: 'DISABLED', leftOn: '2026-11-30', leaveReason: 'RESIGNED' }),
  ];
  const people = {
    counts: { active: 3, passive: 1, departed: 1, total: 5 },
    people: [{ ...card().person, documents: { total: 1, expired: 1, expiring: 0, missing: 1 }, pendingChange: true }],
  };

  it('ekip listesi: sekmeler, durum çipleri, arama ve rol süzgeci; dosya bilgisiyle zenginleşir', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /members': members, 'GET /personnel/people': people } });
    // Ekip: çalışanlar ve pasifler. Ayrılanlar ayrı sekmede.
    expect(await screen.findByRole('tab', { name: 'Ekip (4)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ayrılanlar (1)' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Ekip' });
    const ali = within(list).getByRole('button', { name: /Ali Demir kartını aç/ });
    expect(within(list).queryByText('Deniz Ak')).not.toBeInTheDocument();
    expect(within(list).getByText('Mesai kapalı')).toBeInTheDocument();
    // Zenginleştirme: belge uyarısı, bekleyen düzeltme ve kıdem.
    expect(await within(ali).findByText('2 belge eksik ya da süresi dolmuş')).toBeInTheDocument();
    expect(within(ali).getByText('Düzeltme onay bekliyor')).toBeInTheDocument();
    expect(ali).toHaveTextContent('İşe giriş 1 Mar 2024 · kıdem 2 yıl 9 ay');
    expect(screen.getByText('4 kişi')).toBeInTheDocument();

    // Durum çipleri: pasif, mesaisi kapalı ve belge uyarısı olanlar.
    expect(screen.getByRole('button', { name: 'Pasif 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mesai kapalı 1' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Belge uyarısı 1' }));
    expect(within(screen.getByRole('list', { name: 'Ekip' })).getAllByRole('button', { name: /kartını aç/ })).toHaveLength(1);
    expect(screen.getByText('1 / 4 kişi')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Belge uyarısı 1' }));

    await userEvent.type(screen.getByLabelText('Ara'), 'bora');
    expect(within(screen.getByRole('list', { name: 'Ekip' })).queryByText('Ali Demir')).not.toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Ekip' })).getByText('Bora Can')).toBeInTheDocument();
    expect(screen.getByText('1 / 4 kişi')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Ara'));
    await userEvent.type(screen.getByLabelText('Ara'), 'yok-böyle-biri');
    expect(screen.getByText('Bu süzgece uyan kişi yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }));

    await userEvent.click(screen.getByLabelText('Rol'));
    await userEvent.click(await screen.findByRole('option', { name: 'Şube Müdürü' }));
    // Çoklu seçim: liste açık kalır, Esc ile kapanır.
    await userEvent.keyboard('{Escape}');
    const filtered = screen.getByRole('list', { name: 'Ekip' });
    expect(within(filtered).getByText('Bora Can')).toBeInTheDocument();
    expect(within(filtered).queryByText('Ali Demir')).not.toBeInTheDocument();
  });

  it('ayrılanlar arşivi ayrılış tarihi ve nedeniyle listelenir', async () => {
    renderApp('/panel/kisiler?sekme=ayrilanlar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /members': members } });
    const table = await screen.findByRole('table', { name: 'Ayrılanlar' });
    expect(within(table).getByText('Deniz Ak')).toBeInTheDocument();
    expect(within(table).getByText('30 Kas 2026')).toBeInTheDocument();
    expect(within(table).getByText('İstifa')).toBeInTheDocument();
    expect(within(table).queryByText('Ali Demir')).not.toBeInTheDocument();
  });

  it('onay bekleyen düzeltmeler ayrı sekmede; özlük yetkisi olmayana sekme gösterilmez', async () => {
    const routes = { ...signedInRoutes(ownerAccess()), 'GET /members': members, 'GET /personnel/change-requests': { changes: [change()] } };
    const { unmount } = renderApp('/panel/kisiler?sekme=onay', { ...signedIn, routes });
    const table = await screen.findByRole('table', { name: 'Onay bekleyen düzeltmeler' });
    expect(within(table).getByText('Şehir, IBAN')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'İncele' })).toHaveAttribute('href', `/panel/kisiler/${ID}?sekme=ozluk`);
    unmount();

    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.PERSONNEL_MANAGE;
    const second = renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /members': members } });
    await screen.findByRole('tab', { name: 'Ekip (4)' });
    expect(screen.queryByRole('tab', { name: /Onay bekleyenler/ })).not.toBeInTheDocument();
    expect(second.api.find('GET', '/personnel/change-requests')).toHaveLength(0);
  });
});
