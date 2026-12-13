import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BranchWorkingHours, SettingsOverview } from '../../../api/phase54';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, business, ownerAccess, reply, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { businessBody, businessContactLine } from '../BusinessesPage';
import { logoProblem } from './BusinessLogo';
import { levelText, normalizeTr, SETTINGS_INDEX, searchSettings, visibleSettings } from './settingsIndex';
import { daysFromRows, rowsFromDays } from './WorkingHoursDialog';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function overview(over: Partial<SettingsOverview> = {}): SettingsOverview {
  return {
    counts: { businesses: 1, branches: 1, roles: 3, shiftTemplates: 4 },
    modules: null,
    recentChanges: [{ id: 'a1', action: 'ROLE_UPDATE', label: 'Rol güncellendi', actorName: 'Ayşe Yılmaz', entityType: 'ROLE', entityId: null, createdAt: '2026-12-13T08:00:00Z' }],
    branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: business.id, dayCutoffHour: null, workingHoursConfigured: false }],
    ...over,
  };
}

const week = Array.from({ length: 7 }, (_, weekday) => ({ weekday, closed: weekday === 6, openMinute: 540, closeMinute: 1380 }));

function hours(over: Partial<BranchWorkingHours> = {}): BranchWorkingHours {
  return {
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    businessName: 'Yılmaz Kafe',
    configured: false,
    days: week,
    updatedAt: null,
    salesTarget: { openHour: 9, closeHour: 23 },
    dayCutoffHour: null,
    suggestedCutoffHour: 5,
    canEdit: true,
    ...over,
  };
}

function managerAccess(): MyAccess {
  return {
    ...staffAccess(),
    role: { id: 'r-mgr', name: 'Şube Müdürü', isOwner: false },
    permissions: { BRANCH_VIEW: 'BRANCH', BRANCH_UPDATE: 'BRANCH', SHIFT_MANAGE: 'BRANCH', MEMBER_VIEW: 'BRANCH', SUPPORT_CREATE: 'ACCOUNT' },
  };
}

describe('ayar dizini', () => {
  it('Türkçe harflerden bağımsız arar; başlıkta geçen öne gelir', () => {
    expect(normalizeTr('  ŞİFRE Çalışma ')).toBe('sifre calisma');
    const hits = searchSettings('sifre', SETTINGS_INDEX).map((e) => e.id);
    expect(hits[0]).toBe('my-account');
    expect(searchSettings('kesim saati', SETTINGS_INDEX).map((e) => e.id)).toEqual(expect.arrayContaining(['working-hours', 'day-rule']));
    expect(searchSettings('mola', SETTINGS_INDEX)[0].id).toBe('attendance-rules');
    expect(searchSettings('olmayan-bir-sey', SETTINGS_INDEX)).toEqual([]);
  });

  it('kişi yalnız yetkisi olan ayarları görür; abonelik yalnız hesap sahibine', () => {
    const owner = visibleSettings(ownerAccess()).map((e) => e.id);
    expect(owner).toEqual(expect.arrayContaining(['billing', 'modules', 'audit', 'support', 'my-account']));
    const mgr = visibleSettings(managerAccess()).map((e) => e.id);
    expect(mgr).toEqual(expect.arrayContaining(['working-hours', 'shift-templates', 'my-account', 'support']));
    expect(mgr).not.toContain('billing');
    expect(mgr).not.toContain('modules');
    expect(mgr).not.toContain('audit');
    expect(new Set(SETTINGS_INDEX.map((e) => e.id)).size).toBe(SETTINGS_INDEX.length);
  });

  it('ayarın hangi düzeyi etkilediğini yazar', () => {
    expect(levelText('account', 3)).toBe('Bütün hesap');
    expect(levelText('user', 3)).toBe('Yalnız siz');
    expect(levelText('branch', 1)).toBe('Şube başına (1 şube)');
    expect(levelText('branch', 4)).toBe('Şube başına (4 şube)');
    expect(levelText('business', 4, 2)).toBe('İşletme başına (2 işletme)');
  });

  it('çalışma saatlerini doğrular; gece yarısını geçen kapanışa izin verir', () => {
    const rows = rowsFromDays([...week].reverse());
    expect(rows[0]).toEqual({ weekday: 0, closed: false, open: '09:00', close: '23:00' });
    expect(daysFromRows(rows)).toEqual({ days: week });
    expect(daysFromRows(rows.map((r, i) => (i === 1 ? { ...r, close: '09:00' } : r)))).toEqual({ error: 'Salı için açılış ve kapanış aynı olamaz.' });
    expect(daysFromRows(rows.map((r, i) => (i === 2 ? { ...r, open: '' } : r)))).toEqual({ error: 'Çarşamba için saatleri SS:DD biçiminde yazın.' });
    const late = daysFromRows(rows.map((r, i) => (i === 4 ? { ...r, open: '18:00', close: '02:00' } : r)));
    expect('days' in late && late.days[4]).toEqual({ weekday: 4, closed: false, openMinute: 1080, closeMinute: 120 });
    // Kapalı günün saatleri boş olabilir.
    expect('days' in daysFromRows(rows.map((r, i) => (i === 6 ? { ...r, open: '', close: '' } : r)))).toBe(true);
  });

  it('işletme bilgisi ve logo kuralları', () => {
    const form = { name: ' Yılmaz Kafe ', legalName: '', taxNumber: '', taxOffice: '', sector: '', currency: 'TRY', companyType: 'LIMITED', address: ' Moda Cd. 1 ', city: 'İstanbul', district: 'Kadıköy', phone: '', contactEmail: '' };
    expect(businessBody(form, true)).toMatchObject({ name: 'Yılmaz Kafe', companyType: 'LIMITED', address: 'Moda Cd. 1', phone: null, contactEmail: null });
    expect(businessBody(form, false)).toMatchObject({ phone: undefined });
    expect(businessContactLine({ ...business, companyType: 'LIMITED', address: 'Moda Cd. 1', city: 'İstanbul', district: 'Kadıköy', phone: '0216 000 00 00' })).toBe(
      'Limited şirket · Moda Cd. 1 · Kadıköy / İstanbul · 0216 000 00 00',
    );
    expect(logoProblem({ size: 500_000, type: 'image/png' })).toBeNull();
    expect(logoProblem({ size: 500_000, type: 'image/svg+xml' })).toBe('Logo PNG, JPEG ya da WebP olmalı.');
    expect(logoProblem({ size: 2_000_000, type: 'image/jpeg' })).toBe('Logo en fazla 1 MB olabilir.');
  });
});

describe('ayarlar merkezi', () => {
  it('sekmeler, sayılar ve arama; aranan ayarın sekmesi görünür', async () => {
    renderApp('/panel/ayarlar?sekme=personel', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /settings/overview': overview() } });
    const card = await screen.findByRole('region', { name: 'Vardiya şablonları' });
    expect(await within(card).findByText('4 şablon')).toBeInTheDocument();
    expect(within(card).getByText('Şube başına (1 şube)')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Son ayar değişiklikleri' })).toHaveTextContent('Rol güncellendi');

    await userEvent.type(screen.getByRole('textbox', { name: 'Ayar ara' }), 'parola');
    expect(await screen.findByRole('status')).toHaveTextContent('1 ayar bulundu.');
    const hit = screen.getByRole('region', { name: 'Hesabım' });
    expect(within(hit).getByText('Hesap')).toBeInTheDocument();
    expect(within(hit).getByRole('link', { name: 'Aç' })).toHaveAttribute('href', '/panel/hesabim');
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?sekme=personel&ara=parola');
  });

  it('yetkisi kısıtlı kişi yalnız kendi ayarlarını görür', async () => {
    renderApp('/panel/ayarlar?ara=abonelik', { ...signedIn, routes: { ...signedInRoutes(managerAccess()), 'GET /settings/overview': overview({ recentChanges: null }) } });
    expect(await screen.findByText('Eşleşen ayar yok')).toBeInTheDocument();
  });

  it('şube çalışma saatlerini girer; kesim saati önerisini gösterir', async () => {
    const saved = hours({ configured: true, salesTargetSynced: true });
    const { api } = renderApp('/panel/ayarlar?sekme=subeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /settings/overview': overview(),
        [`GET /branches/${BRANCH_ID}/working-hours`]: hours(),
        [`PUT /branches/${BRANCH_ID}/working-hours`]: saved,
      },
    });
    const list = await screen.findByRole('list', { name: 'Şubelerin çalışma saatleri' });
    expect(await within(list).findByText(/Saatler girilmedi · Kesim saati: otomatik/)).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Saatleri gir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Çalışma saatleri: Kadıköy' });
    expect(within(dialog).getByText(/ciro hedefindeki saatlerden/)).toBeInTheDocument();
    expect(within(dialog).getByText(/otomatik \(ciro hedefi saatlerinden\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/önerilen: 05:00/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Cuma kapanış'), { target: { value: '02:00' } });
    expect(within(dialog).getByText('ertesi gün kapanır')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/branches/${BRANCH_ID}/working-hours`)).toHaveLength(1));
    const body = api.find('PUT', `/branches/${BRANCH_ID}/working-hours`)[0].body as { days: typeof week };
    expect(body.days[4]).toEqual({ weekday: 4, closed: false, openMinute: 540, closeMinute: 120 });
    expect(body.days[6].closed).toBe(true);
    expect(await within(dialog).findByText(/Ciro hedefinin açılış ve kapanış saati de güncellendi/)).toBeInTheDocument();
  });

  it('yetkisi olmayan saatleri yalnız görür', async () => {
    renderApp('/panel/ayarlar?sekme=subeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(managerAccess()),
        'GET /settings/overview': overview({ branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: business.id, dayCutoffHour: 5, workingHoursConfigured: true }] }),
        [`GET /branches/${BRANCH_ID}/working-hours`]: hours({ canEdit: false, configured: true }),
      },
    });
    const list = await screen.findByRole('list', { name: 'Şubelerin çalışma saatleri' });
    await userEvent.click(await within(list).findByRole('button', { name: 'Saatleri gör' }));
    const dialog = await screen.findByRole('dialog', { name: 'Çalışma saatleri: Kadıköy' });
    expect(within(dialog).getByText('Bu şubenin saatlerini değiştirme yetkiniz yok.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Pazartesi açılış')).toBeDisabled();
  });

  it('işletme logosunu yükler; uygun olmayan dosyayı göndermez', async () => {
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), [`POST /businesses/${business.id}/logo`]: { ...business, logoMime: 'image/png' }, [`GET /businesses/${business.id}/logo`]: reply(404, {}) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yılmaz Kafe logosu' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yılmaz Kafe logosu' });
    const input = within(dialog).getByTestId('logo-input');
    fireEvent.change(input, { target: { files: [new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })] } });
    expect(await within(dialog).findByText('Logo PNG, JPEG ya da WebP olmalı.')).toBeInTheDocument();
    expect(api.find('POST', `/businesses/${business.id}/logo`)).toHaveLength(0);
    fireEvent.change(input, { target: { files: [new File(['png'], 'logo.png', { type: 'image/png' })] } });
    await waitFor(() => expect(api.find('POST', `/businesses/${business.id}/logo`)).toHaveLength(1));
    expect((api.find('POST', `/businesses/${business.id}/logo`)[0].body as FormData).get('file')).toBeInstanceOf(File);
  });
});
