/** İzin grupları istek dilinde gelir: gruplama `groupKey` ile yapılır, `group` yalnız gösterilir. */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { PermissionDef, Role } from '../../api/types';
import { currentLanguage, setLanguage, t, type PanelLanguage } from '../../i18n';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, STAFF_ROLE } from '../../test/fakeApi';
import { detailRoutes, ID } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { groupKeyOf, permissionMatrix } from './roleInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const def = (key: string, label: string, group: string, groupKey?: string): PermissionDef => ({ key, label, group, ...(groupKey ? { groupKey } : {}), scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] });
const catalog = [def('POS_SELL', 'Sell', 'Sales', 'Satış ekranı'), def('POS_VOID', 'Void', 'Sales', 'Satış ekranı'), def('SALES_VIEW', 'See sales', 'Sales', 'Satışlar')];
const staff: Role = { id: STAFF_ROLE, name: 'Garson', description: null, isOwner: false, templateKey: null, _count: { memberships: 0 }, permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }] };
const cook: Role = { ...staff, id: 'r2', name: 'Aşçı', permissions: [] };
const routes = (extra: Record<string, unknown> = {}) => ({ ...signedInRoutes(ownerAccess()), 'GET /roles': [staff, cook], 'GET /permissions': catalog, ...extra });

afterEach(async () => {
  await setLanguage('tr');
  localStorage.clear();
});

describe('izin grupları her dilde aynı', () => {
  it('grup anahtarı: groupKey yoksa (eski sunucu) grubun adı', () => {
    expect(catalog.map(groupKeyOf)).toEqual(['Satış ekranı', 'Satış ekranı', 'Satışlar']);
    expect(groupKeyOf(def('POS_SELL', 'Satış yap', 'Satış ekranı'))).toBe('Satış ekranı');
    expect(permissionMatrix([staff], catalog).map((r) => [r.group, r.groupKey])).toEqual([['Sales', 'Satış ekranı'], ['Sales', 'Satış ekranı'], ['Sales', 'Satışlar']]);
  });

  it.each(['en', 'de', 'fr', 'es', 'ru', 'ar'] as PanelLanguage[])('%s: satış ekranı izinleri çevrilmiş alt başlıklarla görünür; aynı adlı iki grup karışmaz', async (lang) => {
    await setLanguage(lang);
    renderApp('/panel/roller', { ...signedIn, routes: routes({ 'GET /me/access': { ...ownerAccess(), language: lang } }) });
    await userEvent.click(await screen.findByRole('button', { name: t('Yeni rol') }));
    const dialog = within(await screen.findByRole('dialog', { name: t('Yeni rol') }));
    expect(t('İptal ve iade')).not.toBe('İptal ve iade');
    expect(within(await dialog.findByRole('region', { name: `Sales: ${t('İptal ve iade')}` })).getByLabelText('Void')).toBeInTheDocument();
    expect(within(dialog.getByRole('region', { name: `Sales: ${t('Genel ve onay')}` })).getByLabelText('Sell')).toBeInTheDocument();
    expect(dialog.getAllByRole('region', { name: t('{group} izinleri', { group: 'Sales' }) })).toHaveLength(2);
  });

  it('sayfa yenilenince, dil gelmeden istenen Türkçe adlar ekranda kalmaz', async () => {
    const names = async ({ headers }: { headers: Record<string, string> }) => {
      if (headers['Accept-Language'] === 'de') return [def('POS_SELL', 'Verkaufen', 'Verkaufsbildschirm', 'Satış ekranı')];
      // Yanıt, panel Almancaya geçtikten sonra gelir.
      await waitFor(() => expect(currentLanguage()).toBe('de'), { timeout: 20_000 });
      return [def('POS_SELL', 'Satış yap', 'Satış ekranı', 'Satış ekranı')];
    };
    const { api } = renderApp('/panel/roller', { ...signedIn, routes: routes({ 'GET /permissions': names }) });
    await waitFor(() => expect(api.find('GET', '/permissions')).toHaveLength(1));
    await act(() => setLanguage('de'));
    await userEvent.click(await screen.findByRole('button', { name: t('Yeni rol') }));
    const dialog = within(await screen.findByRole('dialog', { name: t('Yeni rol') }));
    expect(await dialog.findByLabelText('Verkaufen')).toBeInTheDocument();
    expect(dialog.queryByLabelText('Satış yap')).not.toBeInTheDocument();
  });

  it('karşılaştırma tablosu ve istisna penceresi izni kendi grubunda bir kez gösterir', async () => {
    const { unmount } = renderApp('/panel/roller', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('tab', { name: 'Karşılaştır' }));
    const rows = within(await screen.findByRole('table', { name: 'İzin karşılaştırması' })).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.firstElementChild?.textContent)).toEqual(['Sales', 'Sell', 'Void', 'Sales', 'See sales']);
    unmount();

    renderApp(`/panel/kisiler/${ID}?sekme=izin-istisnalari`, {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        'GET /permissions': catalog,
        [`GET /members/${ID}/permission-overrides`]: { membershipId: ID, fullName: 'Ali Demir', role: { id: STAFF_ROLE, name: 'Garson', isOwner: false }, rolePermissions: {}, effectivePermissions: {}, overrides: [], canManage: true, sensitivePermissions: [] },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'İstisna ekle' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('combobox', { name: 'İzin' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Sales', 'Sell', 'Void', 'Sales', 'See sales']);
  });
});

describe('rol kaydında sunucu kuralları', () => {
  const edit = async (answer: unknown) => {
    const r = renderApp('/panel/roller', { ...signedIn, routes: routes({ [`PATCH /roles/${STAFF_ROLE}`]: answer }) });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Düzenle' }))[0]);
    const dialog = within(await screen.findByRole('dialog'));
    const name = dialog.getByLabelText('Rol adı');
    await userEvent.clear(name);
    await userEvent.type(name, 'Salon');
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    return { ...r, dialog };
  };
  const path = `/roles/${STAFF_ROLE}`;

  it('PIN\'i kaldırılan kişi sayısını ve ne yapacaklarını söyler; 0 ise bir şey yazmaz', async () => {
    const { unmount } = await edit({ id: STAFF_ROLE, pinRemoved: 2 });
    // Uzun listede sayfanın başı görünmez: pencerede söylenir, kapatılana kadar durur.
    const notice = await screen.findByRole('dialog', { name: 'Salon' });
    expect(within(notice).getByText(/Satış ekranı PIN'i kaldırılan kişi sayısı: 2\. .*Hesabım/)).toBeInTheDocument();
    await userEvent.click(within(notice).getByRole('button', { name: 'Tamam' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    unmount();
    await edit({ id: STAFF_ROLE, pinRemoved: 0 });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(/PIN'i kaldırılan/)).not.toBeInTheDocument();
  });

  it('PIN sırası doluysa form ve yazılanlar durur, yeniden denenir', async () => {
    let n = 0;
    const { api, dialog } = await edit(() => (n++ ? { id: STAFF_ROLE, pinRemoved: 0 } : reply(409, { code: 'POS_PIN_BUSY', message: 'Biraz sonra yeniden deneyin.' })));
    expect(await dialog.findByText('Biraz sonra yeniden deneyin.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Rol adı')).toHaveValue('Salon');
    await userEvent.click(dialog.getByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.find('PATCH', path).map((c) => c.body.name)).toEqual(['Salon', 'Salon']);
  });

  it('kendininkinden geniş rolde sunucunun iletisi kaydırılan bölümün dışında görünür', async () => {
    const { dialog } = await edit(reply(403, { code: 'ROLE_WIDER_RIGHTS', message: 'Bu rolün izinleri sizinkinden geniş.' }));
    const text = await dialog.findByText('Bu rolün izinleri sizinkinden geniş.');
    expect(text.closest('.MuiDialogContent-root')).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
  });
});
