import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { NotificationPreferences } from '../../../api/types';
import { VIEW_KEY } from '../../../lib/session';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { openingOrigin } from '../OpeningReturn';

const path = '/panel/yapay-zeka?sekme=bildirimler';
const branch = { id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Kafe', timezone: 'Europe/Istanbul', cutoffHour: 4 };
const schedule = { enabled: false, branchId: null, risksOnly: false, sendHour: 8 };
const prefs: NotificationPreferences = {
  assistantBrief: schedule,
  assistantBriefBranches: [branch],
  assistantBriefNextAt: null,
  categories: [
    { code: 'ASSISTANT_BRIEF', label: 'Asistan özeti', description: '', inApp: true, push: false, email: false, locked: false },
    { code: 'SALES', label: 'Ciro', description: '', inApp: true, push: true, email: true, locked: false },
  ],
  devices: 0,
  emailEnabled: true,
  pushEnabled: true,
  quietHours: { enabled: true, start: '22:00', end: '08:00', mode: 'DIGEST', timeZone: 'Europe/Istanbul' },
};

function open(overrides: Partial<NotificationPreferences> = {}, routes: Record<string, unknown> = {}, sales = true, openingBranchId?: string) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'BRANCH';
  if (!sales) delete access.permissions.SALES_VIEW;
  const [pathname, search] = path.split('?');
  return renderApp({ pathname, search: '?' + search, state: openingOrigin(access, BUSINESS_ID, openingBranchId) }, {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /notifications/preferences': { ...prefs, ...overrides },
      'GET /report-subscriptions': [],
      'PUT /notifications/preferences': ({ body }: FakeRequest) => ({
        ...prefs,
        ...overrides,
        assistantBrief: body.assistantBrief.enabled ? body.assistantBrief : { ...body.assistantBrief, branchId: null },
        assistantBriefNextAt: body.assistantBrief.enabled ? '2026-12-22T07:00:00Z' : null,
        categories: body.categories ? [{ ...prefs.categories[0], ...body.categories[0] }, prefs.categories[1]] : prefs.categories,
      }),
      ...routes,
    },
  });
}

describe('Asistan özetleri', () => {
  it('tek şubeyi seçer, risk ve saat ayarını yalnız ilgili kanallarla kaydeder, şube saatini gösterir ve durdurur', async () => {
    const { api } = open();
    const form = within(await screen.findByRole('region', { name: 'Günlük şube özeti' }));
    expect(await form.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Kadıköy');
    await userEvent.click(form.getByRole('combobox', { name: 'Gönderim saati' }));
    expect(await screen.findByRole('option', { name: '03:00' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('option', { name: '10:00' }));
    await userEvent.click(form.getByLabelText('Yalnızca risk varsa bildir'));
    await userEvent.click(form.getByLabelText('E-posta'));
    expect(form.getByText('ayse@ornek.com')).toBeInTheDocument();
    expect(form.getByText(/22:00.*08:00.*Europe\/Istanbul/)).toBeInTheDocument();
    await userEvent.click(form.getByRole('button', { name: 'Özeti etkinleştir' }));
    expect(await form.findByText(/Sonraki kontrol .*10:00.*Europe\/Istanbul/)).toBeInTheDocument();
    const saved = { enabled: true, branchId: BRANCH_ID, sendHour: 10, risksOnly: true };
    expect(api.find('PUT', '/notifications/preferences')[0].body).toEqual({
      assistantBrief: saved,
      categories: [{ code: 'ASSISTANT_BRIEF', inApp: true, email: true, push: false }],
    });
    await userEvent.click(form.getByRole('button', { name: 'Özeti durdur' }));
    await waitFor(() => expect(api.find('PUT', '/notifications/preferences')[1]?.body).toEqual({
      assistantBrief: { ...saved, enabled: false },
    }));
    expect(await form.findByRole('button', { name: 'Özeti etkinleştir' })).toBeEnabled();
    expect(form.queryByText(/Sonraki kontrol/)).not.toBeInTheDocument();
  });

  it('şubeleri karıştırmaz, kesim saatinden önce göndermez, kanal uyarılarını ve kayıt hatasını gösterir', async () => {
    const { api } = open({
      assistantBriefBranches: [branch, { ...branch, name: 'Merkez', id: 'second', cutoffHour: 9 }],
      emailEnabled: false,
    }, { 'PUT /notifications/preferences': reply(403, { message: 'Şube yetkiniz değişti.' }) });
    const enable = await screen.findByRole('button', { name: 'Özeti etkinleştir' });
    expect(enable).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yılmaz Kafe · Merkez' }));
    expect(screen.getByRole('combobox', { name: 'Gönderim saati' })).toHaveTextContent('09:00');
    await userEvent.click(screen.getByLabelText('E-posta'));
    await userEvent.click(screen.getByLabelText('Telefonda'));
    expect(screen.getByText(/Telefon bildirimi için mobil uygulamaya/)).toBeInTheDocument();
    expect(screen.getByText(/E-posta bildirimleri bu sunucuda/)).toBeInTheDocument();
    await userEvent.click(enable);
    expect(await screen.findByText('Şube yetkiniz değişti.')).toBeInTheDocument();
    expect(api.find('PUT', '/notifications/preferences')[0].body.assistantBrief.branchId).toBe('second');
    expect(screen.queryByText('Bildirim tercihleri kaydedildi.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('E-posta')).toBeChecked();
  });

  it('sessize alınmış özeti kendiliğinden açmaz, ayarları ve bildirimlere geçişi sunar', async () => {
    const { api } = open({ mutedKinds: [{ kind: 'ASSISTANT_BRIEF', until: null, sample: null }] });
    expect(await screen.findByRole('button', { name: 'Özeti etkinleştir' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Bildirimlere git' })).toHaveAttribute('href', '/panel/bildirimler');
    await userEvent.click(screen.getByRole('button', { name: 'Bildirim ayarları' }));
    expect(await screen.findByRole('dialog', { name: 'Bildirim ayarları' })).toBeInTheDocument();
    expect(api.find('PUT', '/notifications/preferences')).toHaveLength(0);
  });

  it('uygulama içi kanal kapalıyken duraklatıldığını belirtir ve açık seçimle sadece bu kanalı geri açar', async () => {
    const { api } = open({
      assistantBrief: { ...schedule, enabled: true, branchId: BRANCH_ID },
      categories: [{ ...prefs.categories[0], inApp: false, email: true }, prefs.categories[1]],
    });
    expect(await screen.findByText('Duraklatıldı')).toBeInTheDocument();
    expect(screen.getByText(/Özeti açtığınızda uygulama içi/)).toBeInTheDocument();
    expect(api.find('PUT', '/notifications/preferences')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
    expect(await screen.findByText('Bildirim tercihleri kaydedildi.')).toBeInTheDocument();
    expect(api.find('PUT', '/notifications/preferences')[0].body.categories).toEqual([
      { code: 'ASSISTANT_BRIEF', inApp: true, email: true, push: false },
    ]);
    expect(screen.getByRole('button', { name: 'Değişiklikleri kaydet' })).toBeDisabled();
  });

  it('eski sunucuda plan uydurmaz ve haftalık rapor ayarlarını kullanılabilir tutar', async () => {
    const { api } = open({ assistantBrief: undefined, assistantBriefBranches: undefined, categories: [prefs.categories[1]] });
    expect(await screen.findByText('Bu hesapta asistan özeti kullanılamıyor.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Özeti etkinleştir' })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Yeni abonelik' })).toBeEnabled();
    expect(api.find('PUT', '/notifications/preferences')).toHaveLength(0);
  });

  it('şube kapsamı boşsa özet kaydetmez, mevcut haftalık raporun teslim kaydını gönderim yapmadan açar', async () => {
    const { api } = open({ assistantBriefBranches: [] }, {
      'GET /report-subscriptions': [{
        id: 'r1', name: 'Hafta özeti', frequency: 'WEEKLY', scheduleLabel: 'Pazartesi 09:00', branchId: BRANCH_ID,
        memberIds: ['m-owner'], emails: [], active: true, editable: false,
      }],
      'GET /report-subscriptions/r1/deliveries': [{
        id: 'd1', createdAt: '2026-12-21T08:00:00Z', status: 'SENT', recipient: 'ayse@ornek.com', isTest: false,
      }],
    });
    expect(await screen.findByText(/aynı şubede asistan ve satış/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Özeti etkinleştir' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Teslim kaydı' }));
    const list = await screen.findByRole('list', { name: 'Teslim kaydı' });
    expect(within(list).getByText('Gönderildi')).toBeInTheDocument();
    expect(api.find('POST', '/report-subscriptions/r1/test')).toHaveLength(0);
  });

  it('satış izni olmadan doğrudan adresten de bildirim ve rapor verilerini yüklemez', async () => {
    const { api } = open({}, {}, false);
    expect(await screen.findByRole('tab', { name: 'Asistan' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Özetler ve bildirimler' })).not.toBeInTheDocument();
    expect(api.find('GET', '/notifications/preferences')).toHaveLength(0);
    expect(api.find('GET', '/report-subscriptions')).toHaveLength(0);
  });

  it('salt okunur destek oturumunda kişisel bildirim ayarlarını ve alıcıları açmaz', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', sessionId: 'v', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    try {
      const { api } = open();
      expect(await screen.findByRole('tab', { name: 'Asistan' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryByRole('tab', { name: 'Özetler ve bildirimler' })).not.toBeInTheDocument();
      expect(api.find('GET', '/notifications/preferences')).toHaveLength(0);
      expect(api.find('GET', '/report-subscriptions')).toHaveLength(0);
    } finally {
      sessionStorage.removeItem(VIEW_KEY);
    }
  });
});

describe('Kurulumdan gelen günlük özet', () => {
  const second = { ...branch, id: 'second', name: 'Merkez' };
  const both = [second, branch];
  const running = { ...schedule, enabled: true, branchId: second.id };
  const MOVE = 'Özet şubesi değişsin mi?';
  const puts = (api: ReturnType<typeof open>['api']) => api.find('PUT', '/notifications/preferences');
  const fromSetup = (over: Partial<NotificationPreferences>, routes: Record<string, unknown> = {}, id = BRANCH_ID) =>
    open({ assistantBriefBranches: both, ...over }, routes, true, id);

  it('ilk özette kurulum şubesini ve e-postayı hazır getirir, onaylanmadan kaydetmez', async () => {
    const { api } = fromSetup({});
    expect(await screen.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Kadıköy');
    expect(screen.getByLabelText('E-posta')).toBeChecked();
    expect(screen.getByRole('link', { name: 'Kurulum rehberine dön' })).toBeInTheDocument();
    expect(puts(api)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
    await waitFor(() => expect(puts(api)).toHaveLength(1));
    expect(puts(api)[0].body).toEqual({
      assistantBrief: { ...schedule, enabled: true, branchId: BRANCH_ID },
      categories: [{ code: 'ASSISTANT_BRIEF', inApp: true, email: true, push: false }],
    });
    expect(screen.queryByRole('dialog', { name: MOVE })).not.toBeInTheDocument();
  });

  it('özet durdurulunca kurulum şubesi seçili kalır', async () => {
    fromSetup({});
    await userEvent.click(await screen.findByRole('button', { name: 'Özeti etkinleştir' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Özeti durdur' }));
    await screen.findByRole('button', { name: 'Özeti etkinleştir' });
    expect(screen.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Kadıköy');
  });

  it('kayıtlı özeti kurulum şubesine ancak açık onayla taşır, vazgeçince eski plan kalır', async () => {
    const { api } = fromSetup({ assistantBrief: running });
    expect(await screen.findByText(/Kayıtlı özetiniz Yılmaz Kafe · Merkez için/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Merkez');
    const ask = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Kadıköy şubesini seç' }));
      await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
      return within(await screen.findByRole('dialog', { name: MOVE }));
    };
    let dialog = await ask();
    expect(dialog.getByText(/Yılmaz Kafe · Merkez için günlük özet duracak.*yalnızca Yılmaz Kafe · Kadıköy için/)).toBeInTheDocument();
    expect(puts(api)).toHaveLength(0);
    await userEvent.click(dialog.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: MOVE })).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Merkez');
    expect(screen.getByRole('button', { name: 'Değişiklikleri kaydet' })).toBeDisabled();
    expect(puts(api)).toHaveLength(0);

    dialog = await ask();
    await userEvent.click(dialog.getByRole('button', { name: 'Şubeyi değiştir' }));
    expect(await screen.findByText('Bildirim tercihleri kaydedildi.')).toBeInTheDocument();
    expect(puts(api).map((c) => c.body)).toEqual([{ assistantBrief: { ...running, branchId: BRANCH_ID } }]);
    expect(screen.queryByText(/Kayıtlı özetiniz/)).not.toBeInTheDocument();
  });

  it('özet sayfasından doğrudan şube değiştirirken de sorar, yalnız saat değişince sormaz', async () => {
    const { api } = open({ assistantBriefBranches: both, assistantBrief: running });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Gönderim saati' }));
    await userEvent.click(await screen.findByRole('option', { name: '10:00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await waitFor(() => expect(puts(api)).toHaveLength(1));
    expect(puts(api)[0].body.assistantBrief).toEqual({ ...running, sendHour: 10 });
    await screen.findByText('Bildirim tercihleri kaydedildi.');
    await userEvent.click(screen.getByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yılmaz Kafe · Kadıköy' }));
    // Taşıma beklerken "durdur" hangi şubeyi durduracağı belirsiz kalmasın diye sunulmaz.
    expect(screen.queryByRole('button', { name: 'Özeti durdur' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    expect(await screen.findByRole('dialog', { name: MOVE })).toBeInTheDocument();
    expect(puts(api)).toHaveLength(1);
  });

  it('onay beklerken kayıtlı şube başka yerde değişirse eski onayı kullanmaz', async () => {
    const third = { ...branch, id: 'third', name: 'Bahçe' };
    const mount = vi.spyOn(QueryClient.prototype, 'mount');
    const { api } = fromSetup({ assistantBriefBranches: [...both, third], assistantBrief: running });
    const cache = mount.mock.instances[0] as unknown as QueryClient;
    mount.mockRestore();
    await userEvent.click(await screen.findByRole('button', { name: 'Kadıköy şubesini seç' }));
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    expect(await screen.findByRole('dialog', { name: MOVE })).toBeInTheDocument();
    act(() => {
      cache.setQueryData<NotificationPreferences>(['notification-prefs', ACCOUNT_ID],
        (old) => ({ ...old!, assistantBrief: { ...running, branchId: third.id } }));
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: MOVE })).not.toBeInTheDocument());
    expect(puts(api)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    expect(await screen.findByText(/Yılmaz Kafe · Bahçe için günlük özet duracak/)).toBeInTheDocument();
    expect(puts(api)).toHaveLength(0);
  });

  it('kurulum şubesi izin listesinde yoksa başka şubeyle özet kurdurmaz, rapor aboneliğini kapatmaz', async () => {
    const { api } = fromSetup({ assistantBriefBranches: [second] });
    expect(await screen.findByText(/Kurulum şubesi doğrulanamadı/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Özeti etkinleştir' })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Yeni abonelik' })).toBeInTheDocument();
    expect(puts(api)).toHaveLength(0);
  });

  it('şube taşımaktan vazgeçince öbür seçimler kalır, yalnız şube geri döner', async () => {
    const { api } = fromSetup({ assistantBrief: running });
    const risk = await screen.findByLabelText('Yalnızca risk varsa bildir');
    await userEvent.click(risk);
    await userEvent.click(screen.getByRole('button', { name: 'Kadıköy şubesini seç' }));
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: MOVE })).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: MOVE })).not.toBeInTheDocument());
    expect(risk).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Şube' })).toHaveTextContent('Yılmaz Kafe · Merkez');
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await waitFor(() => expect(puts(api)).toHaveLength(1));
    expect(puts(api)[0].body.assistantBrief).toEqual({ ...running, risksOnly: true });
  });

  it('sekmeler arasında kurulum şubesini korur, dönüşte izinleri yenilemeden formu açmaz', async () => {
    let gets = 0;
    let finish!: (value: unknown) => void;
    fromSetup({}, {
      'GET /notifications/preferences': () => gets++
        ? new Promise((resolve) => { finish = resolve; })
        : { ...prefs, assistantBriefBranches: both },
    });
    expect(await screen.findByRole('combobox', { name: 'Şube' })).toHaveTextContent('Kadıköy');
    await userEvent.click(screen.getByRole('tab', { name: 'Asistan' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Özetler ve bildirimler' }));
    await waitFor(() => expect(gets).toBe(2));
    expect(screen.queryByRole('combobox', { name: 'Şube' })).not.toBeInTheDocument();
    await act(async () => finish({ ...prefs, assistantBriefBranches: [second] }));
    expect(await screen.findByText(/Kurulum şubesi doğrulanamadı/)).toBeInTheDocument();
  });
});
