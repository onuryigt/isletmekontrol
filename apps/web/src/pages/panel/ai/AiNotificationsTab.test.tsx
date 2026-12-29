import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { NotificationPreferences } from '../../../api/types';
import { VIEW_KEY } from '../../../lib/session';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes, type FakeRequest } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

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

function open(overrides: Partial<NotificationPreferences> = {}, routes: Record<string, unknown> = {}, sales = true) {
  const access = ownerAccess();
  access.permissions.AI_USE = 'BRANCH';
  if (!sales) delete access.permissions.SALES_VIEW;
  return renderApp(path, {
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

  it('ay sonu önerisi kredi harcamadan açılır; yorum istenirse kredi yazar, durdurulur', async () => {
    let monthly = { enabled: false, branchId: null as string | null, comment: false };
    const replies = { code: 'ASSISTANT_REPLIES', label: 'Asistan yanıtları', description: '', inApp: true, push: false, email: false, locked: false };
    const all = () => ({ ...prefs, categories: [...prefs.categories, replies], assistantMonthly: monthly, assistantMonthlyNextAt: monthly.enabled ? '2027-01-01T06:00:00Z' : null });
    const { api } = open({}, {
      'GET /notifications/preferences': () => all(),
      'PUT /notifications/preferences': ({ body }: FakeRequest) => { monthly = body.assistantMonthly; return all(); },
    });
    const form = within(await screen.findByRole('region', { name: 'Ay sonu önerisi' }));
    expect(form.getByText(/kredi harcamaz/)).toBeVisible();
    await userEvent.click(form.getByLabelText('Yapay zekâ yorumu ekle'));
    expect(form.getByText('Yorum ayda bir kez kredi harcar.')).toBeVisible();
    await userEvent.click(form.getByRole('button', { name: 'Öneriyi etkinleştir' }));
    expect(await form.findByText(/Sıradaki öneri 1 Ocak.*09:00/)).toBeVisible();
    // Günlük özetin ayarına dokunulmaz.
    expect(api.find('PUT', '/notifications/preferences')[0].body).toEqual({ assistantMonthly: { enabled: true, branchId: BRANCH_ID, comment: true } });
    await userEvent.click(form.getByRole('button', { name: 'Öneriyi durdur' }));
    expect(await form.findByRole('button', { name: 'Öneriyi etkinleştir' })).toBeEnabled();
  });

  it('eski sunucuda ay sonu önerisi görünmez', async () => {
    open();
    await screen.findByRole('region', { name: 'Günlük şube özeti' });
    expect(screen.queryByRole('region', { name: 'Ay sonu önerisi' })).toBeNull();
  });
});
