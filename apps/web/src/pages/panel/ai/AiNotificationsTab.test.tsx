import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { NotificationPreferences } from '../../../api/types';
import { setLanguage, t } from '../../../i18n';
import { COMPLETE_LANGUAGES } from '../../../i18n/languages';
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

  describe('geçmiş ay için öneri', () => {
    const CHAT = 'dddddddd-0000-4000-8000-000000000001';
    const ready = { assistantMonthly: { enabled: false, branchId: null, comment: false }, assistantMonthlyNextAt: null, assistantMonthlyChoices: [{ branchId: BRANCH_ID, from: '2024-12', to: '2026-11' }] };

    it('seçilen kapanmış ay yalnız istenince hazırlanır ve sohbet olarak açılır', async () => {
      const { api } = open(ready, { 'POST /ai/monthly-advice': { conversationId: CHAT }, [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Aylık öneri', messages: [] } });
      const form = within(await screen.findByRole('region', { name: 'Geçmiş bir ay için öneri' }));
      const month = form.getByRole('combobox', { name: 'Ay' });
      expect(month).toHaveTextContent('Kasım 2026');
      await userEvent.click(month);
      const options = within(screen.getByRole('listbox')).getAllByRole('option');
      expect(options).toHaveLength(24);
      expect(options.at(-1)).toHaveTextContent('Aralık 2024');
      await userEvent.click(screen.getByRole('option', { name: 'Ekim 2026' }));
      expect(form.getByText(/kredi harcamaz/)).toBeVisible();
      await userEvent.click(form.getByLabelText('Yapay zekâ yorumu ekle'));
      expect(form.getByText('Yorum bu öneri için bir kez kredi harcar.')).toBeVisible();
      expect(api.find('POST', '/ai/monthly-advice')).toHaveLength(0);
      await userEvent.click(form.getByRole('button', { name: 'Öneriyi hazırla' }));
      await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?sekme=asistan&sohbet=${CHAT}`));
      expect(api.find('POST', '/ai/monthly-advice')[0].body).toEqual({ requestId: expect.any(String), branchId: BRANCH_ID, month: '2026-10', comment: true });
      expect(api.find('PUT', '/notifications/preferences')).toHaveLength(0);
    });

    it('hata yazılır; aynı seçim aynı istek kimliğiyle, değişen seçim yeni kimlikle gider', async () => {
      const { api } = open(ready, { 'POST /ai/monthly-advice': reply(400, { statusCode: 400, code: 'AI_NO_SALES', message: 'Bu ayda ve önceki ayda satış yok; öneri hazırlanamadı.' }) });
      const form = within(await screen.findByRole('region', { name: 'Geçmiş bir ay için öneri' }));
      const go = () => form.getByRole('button', { name: 'Öneriyi hazırla' });
      await userEvent.click(go());
      expect(await form.findByText(/satış yok/)).toBeVisible();
      await userEvent.click(go());
      await waitFor(() => expect(api.find('POST', '/ai/monthly-advice')).toHaveLength(2));
      await waitFor(() => expect(go()).toBeEnabled());
      await userEvent.click(form.getByLabelText('Yapay zekâ yorumu ekle'));
      await userEvent.click(go());
      await waitFor(() => expect(api.find('POST', '/ai/monthly-advice')).toHaveLength(3));
      const ids = api.find('POST', '/ai/monthly-advice').map((c) => (c.body as { requestId: string }).requestId);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[2]).not.toBe(ids[0]);
    });

    const past = async () => within(await screen.findByRole('region', { name: 'Geçmiş bir ay için öneri' }));
    const start = async () => userEvent.click((await past()).getByRole('button', { name: 'Öneriyi hazırla' }));
    const tab = (name: string) => userEvent.click(screen.getByRole('tab', { name }));

    it('yanıtı kaybolan istek sekme değişince ve sayfa yenilenince de aynı kimlikle yinelenir', async () => {
      const lost = { 'POST /ai/monthly-advice': reply(504, { message: 'Zaman aşımı' }) };
      const first = open(ready, lost);
      await userEvent.click((await past()).getByLabelText('Yapay zekâ yorumu ekle'));
      await start();
      await waitFor(async () => expect((await past()).getByRole('button', { name: 'Öneriyi hazırla' })).toBeEnabled());
      await tab('Dış asistan bağlantısı');
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Geçmiş bir ay için öneri' })).toBeNull());
      await tab('Özetler ve bildirimler');
      await userEvent.click((await past()).getByLabelText('Yapay zekâ yorumu ekle'));
      await start();
      await waitFor(() => expect(first.api.find('POST', '/ai/monthly-advice')).toHaveLength(2));
      const id = (api: typeof first.api, i: number) => (api.find('POST', '/ai/monthly-advice')[i].body as { requestId: string }).requestId;
      expect(id(first.api, 1)).toBe(id(first.api, 0));

      first.unmount();
      const again = open(ready, { 'POST /ai/monthly-advice': { conversationId: CHAT }, [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Aylık öneri', messages: [] } });
      await userEvent.click((await past()).getByLabelText('Yapay zekâ yorumu ekle'));
      await start();
      await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?sekme=asistan&sohbet=${CHAT}`));
      expect(id(again.api, 0)).toBe(id(first.api, 0));

      // Sonuç alındı: aynı ay yeniden istenirse yeni öneri hazırlanır.
      again.unmount();
      const fresh = open(ready, lost);
      await userEvent.click((await past()).getByLabelText('Yapay zekâ yorumu ekle'));
      await start();
      await waitFor(() => expect(fresh.api.find('POST', '/ai/monthly-advice')).toHaveLength(1));
      expect(id(fresh.api, 0)).not.toBe(id(first.api, 0));
    });

    it('ilk isteğin geç gelen yanıtı, sonra istenen önerinin kimliğini silmez', async () => {
      let late = (_: unknown) => {};
      const answers: (() => unknown)[] = [
        () => new Promise((done) => { late = done; }),
        () => ({ conversationId: CHAT }),
        () => reply(504, { message: 'Zaman aşımı' }),
        () => reply(504, { message: 'Zaman aşımı' }),
      ];
      const { api } = open(ready, { 'POST /ai/monthly-advice': () => answers.shift()!(), [`GET /ai/conversations/${CHAT}`]: { id: CHAT, title: 'Aylık öneri', messages: [] } });
      const sent = () => api.find('POST', '/ai/monthly-advice').map((c) => (c.body as { requestId: string }).requestId);
      await start();
      await waitFor(() => expect(sent()).toHaveLength(1));
      await tab('Dış asistan bağlantısı');
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Geçmiş bir ay için öneri' })).toBeNull());
      await tab('Özetler ve bildirimler');
      await start();
      await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?sekme=asistan&sohbet=${CHAT}`));
      await tab('Özetler ve bildirimler');
      await start();
      await waitFor(() => expect(sent()).toHaveLength(3));
      await waitFor(async () => expect((await past()).getByRole('button', { name: 'Öneriyi hazırla' })).toBeEnabled());
      await act(async () => {
        late({ conversationId: CHAT });
        await new Promise((done) => setTimeout(done, 100));
      });
      await start();
      await waitFor(() => expect(sent()).toHaveLength(4));
      const [a, a2, b, b2] = sent();
      expect(a2).toBe(a);
      expect(b).not.toBe(a);
      expect(b2).toBe(b);
    });

    it('hazırlanırken başka sekmeye geçen kişi oradan alınmaz', async () => {
      let finish = (_: unknown) => {};
      const { api } = open(ready, { 'POST /ai/monthly-advice': () => new Promise((done) => { finish = done; }) });
      await start();
      await waitFor(() => expect(api.find('POST', '/ai/monthly-advice')).toHaveLength(1));
      await tab('Dış asistan bağlantısı');
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Geçmiş bir ay için öneri' })).toBeNull());
      const here = screen.getByTestId('location').getAttribute('data-search');
      await act(async () => {
        finish({ conversationId: CHAT });
        await new Promise((done) => setTimeout(done, 300));
      });
      expect(screen.getByTestId('location')).toHaveAttribute('data-search', here);
    });

    it('eski sunucuda görünmez', async () => {
      open({ ...ready, assistantMonthlyChoices: undefined });
      await screen.findByRole('region', { name: 'Ay sonu önerisi' });
      expect(screen.queryByRole('region', { name: 'Geçmiş bir ay için öneri' })).toBeNull();
    });
  });

  it('eski sunucuda ay sonu önerisi görünmez', async () => {
    open();
    await screen.findByRole('region', { name: 'Günlük şube özeti' });
    expect(screen.queryByRole('region', { name: 'Ay sonu önerisi' })).toBeNull();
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

describe('Şubesine erişilemeyen günlük özet', () => {
  const second = { ...branch, id: 'second', name: 'Merkez' };
  const MOVE = 'Özet şubesi değişsin mi?';
  const PAUSED = 'Kayıtlı şubeye şu an erişemediğiniz için özet duraklatıldı. Şube seçiminiz korunuyor.';
  const REPLACE = 'Kayıtlı şube seçiminiz değişecek. Yeni özet yalnızca {hedef} için hazırlanacak.';
  const puts = (api: ReturnType<typeof open>['api']) => api.find('PUT', '/notifications/preferences').map((c) => c.body);
  const paused = (over: Partial<NotificationPreferences> = {}, routes: Record<string, unknown> = {}, openingBranchId?: string) =>
    open({ assistantBriefPaused: true, ...over }, routes, true, openingBranchId);
  const saved = (assistantBrief: object) => ({ ...prefs, assistantBriefPaused: false, assistantBrief });
  async function choose(name = 'Yılmaz Kafe · Kadıköy') {
    await userEvent.click(await screen.findByRole('combobox', { name: 'Şube' }));
    await userEvent.click(await screen.findByRole('option', { name }));
  }

  it.each([undefined, BRANCH_ID])('tek erişilebilir şubeyi kendiliğinden seçmez (kurulum şubesi: %s)', async (openingBranchId) => {
    const { api } = paused({}, {}, openingBranchId);
    expect(await screen.findByText(PAUSED)).toBeInTheDocument();
    expect(screen.getByText('Duraklatıldı')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Şube' })).not.toHaveTextContent('Kadıköy');
    expect(screen.getByRole('button', { name: 'Özeti etkinleştir' })).toBeDisabled();
    // Kimliği bilinmeyen seçim buradan silinemez; sunucu şube taşımayan durdurmada seçimi korur.
    expect(screen.queryByRole('button', { name: 'Özeti durdur' })).not.toBeInTheDocument();
    expect(puts(api)).toEqual([]);
  });

  it('yeni şubeyi önce sorar, vazgeçince ya da Esc ile kapatınca yazmaz, onayda bir kez yazar', async () => {
    const chosen = { ...schedule, enabled: true, branchId: BRANCH_ID };
    const { api } = paused({}, { 'PUT /notifications/preferences': saved(chosen) });
    for (const leave of ['{Enter}', '{Escape}']) {
      await choose();
      await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
      const dialog = await screen.findByRole('dialog', { name: MOVE });
      expect(within(dialog).getByText(REPLACE.replace('{hedef}', 'Yılmaz Kafe · Kadıköy'))).toBeInTheDocument();
      if (leave === '{Enter}') act(() => within(dialog).getByRole('button', { name: 'Vazgeç' }).focus());
      await userEvent.keyboard(leave);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('combobox', { name: 'Şube' })).not.toHaveTextContent('Kadıköy');
      expect(screen.getByText(PAUSED)).toBeInTheDocument();
      expect(puts(api)).toEqual([]);
    }
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: MOVE })).getByRole('button', { name: 'Şubeyi değiştir' }));
    expect(await screen.findByText('Bildirim tercihleri kaydedildi.')).toBeInTheDocument();
    expect(puts(api)).toEqual([{ assistantBrief: chosen, categories: [{ code: 'ASSISTANT_BRIEF', inApp: true, email: false, push: false }] }]);
    expect(screen.queryByText(PAUSED)).not.toBeInTheDocument();
    expect(screen.getByText('Etkin')).toBeInTheDocument();
  });

  it('şube seçilmeden risk, e-posta, telefon ve saat değiştirilemez; seçilince açılır', async () => {
    const { api } = paused();
    await screen.findByText(PAUSED);
    const names = ['Yalnızca risk varsa bildir', 'E-posta', 'Telefonda'];
    for (const name of names) expect(screen.getByRole('checkbox', { name })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Gönderim saati' })).toHaveAttribute('aria-disabled', 'true');
    await choose();
    for (const name of names) expect(screen.getByRole('checkbox', { name })).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Gönderim saati' })).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Yalnızca risk varsa bildir' }));
    expect(screen.getByRole('checkbox', { name: 'Yalnızca risk varsa bildir' })).toBeChecked();
    expect(puts(api)).toEqual([]);
  });

  it('kayıt reddedilirse duraklatılan seçim korunur görünür ve yeniden sormadan yazmaz', async () => {
    const { api } = paused({}, { 'PUT /notifications/preferences': reply(400, { message: 'Asistan özeti için erişebildiğiniz bir şube seçin.' }) });
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Şubeyi değiştir' }));
    expect(await screen.findByText('Asistan özeti için erişebildiğiniz bir şube seçin.')).toBeInTheDocument();
    expect(screen.getByText(PAUSED)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
    expect(await screen.findByRole('dialog', { name: MOVE })).toBeInTheDocument();
    expect(puts(api)).toHaveLength(1);
  });

  it('durdururken kayıtlı şubeyi gönderir, yanıt etkin dönerse ekranda etkin kalır', async () => {
    const running = { ...schedule, enabled: true, branchId: BRANCH_ID };
    const { api } = open({ assistantBrief: running, assistantBriefPaused: false }, { 'PUT /notifications/preferences': saved({ ...running, sendHour: 11 }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Özeti durdur' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Gönderim saati' })).toHaveTextContent('11:00'));
    expect(puts(api)).toEqual([{ assistantBrief: { ...running, enabled: false } }]);
    expect(screen.getByText('Etkin')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Özeti durdur' })).toBeEnabled();
  });

  it('onay açıkken erişim kesilirse eski onayla yazmaz, şubeyi yeniden sorar', async () => {
    const mount = vi.spyOn(QueryClient.prototype, 'mount');
    const { api } = open({ assistantBriefBranches: [second, branch], assistantBrief: { ...schedule, enabled: true, branchId: second.id } });
    const cache = mount.mock.instances[0] as unknown as QueryClient;
    mount.mockRestore();
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await screen.findByRole('dialog', { name: MOVE });
    act(() => {
      cache.setQueryData<NotificationPreferences>(['notification-prefs', ACCOUNT_ID],
        (old) => ({ ...old!, assistantBriefPaused: true, assistantBriefBranches: [branch], assistantBrief: schedule }));
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(PAUSED)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Özeti etkinleştir' }));
    expect(await screen.findByText(REPLACE.replace('{hedef}', 'Yılmaz Kafe · Kadıköy'))).toBeInTheDocument();
    expect(puts(api)).toEqual([]);
  });

  describe('birden çok şube', () => {
    const third = { ...branch, id: '55555555-5555-4555-8555-555555555555', name: 'Çarşı', cutoffHour: 11 };
    const far = { ...branch, id: '66666666-6666-4666-8666-666666666666', name: 'Dubai', timezone: 'Asia/Dubai' };
    const more = () => screen.findByRole('combobox', { name: 'Özete eklenecek diğer şubeler' });
    const saved = { ...schedule, enabled: true, branchId: BRANCH_ID, moreBranchIds: [] as string[] };

    it('aynı saat dilimindeki şubeler eklenir, saat en geç kapanana göre ilerler', async () => {
      const { api } = open({ assistantBriefBranches: [branch, third, far], assistantBrief: saved });
      await userEvent.click(await more());
      expect(screen.queryByRole('option', { name: /Dubai/ })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('option', { name: 'Yılmaz Kafe · Çarşı' }));
      await userEvent.keyboard('{Escape}');
      expect(screen.getByText(/Tek bildirimde 2 şubenin toplamı/)).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Gönderim saati' })).toHaveTextContent('11:00');
      await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
      await waitFor(() => expect(puts(api)).toHaveLength(1));
      expect(puts(api)[0].assistantBrief).toEqual({ enabled: true, branchId: BRANCH_ID, moreBranchIds: [third.id], sendHour: 11, risksOnly: false });
    });

    it('hepsini tek dokunuşla ekler; eski ana şube özette kalıyorsa onay sormaz', async () => {
      const fourth = { ...branch, id: '77777777-7777-4777-8777-777777777777', name: 'Liman' };
      const { api } = open({ assistantBriefBranches: [second, branch, fourth], assistantBrief: { ...saved, branchId: second.id } });
      await choose();
      await userEvent.click(await screen.findByRole('button', { name: 'Tüm şubeleri ekle' }));
      await userEvent.click(screen.getByRole('button', { name: 'Değişiklikleri kaydet' }));
      await waitFor(() => expect(puts(api)).toHaveLength(1));
      expect(puts(api)[0].assistantBrief).toMatchObject({ branchId: BRANCH_ID, moreBranchIds: [second.id, fourth.id] });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('şu an giremeyen şubeyi sayıyla söyler; eski sunucuda alan görünmez', async () => {
      const first = open({ assistantBriefBranches: [branch, third], assistantBrief: saved, assistantBriefMissing: 2 });
      expect(await screen.findByText(/Eklediğiniz 2 şube şu an özete giremiyor/)).toBeInTheDocument();
      first.unmount();
      open({ assistantBriefBranches: [branch, third], assistantBrief: { ...schedule, enabled: true, branchId: BRANCH_ID } });
      expect(await screen.findByRole('combobox', { name: 'Gönderim saati' })).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Özete eklenecek diğer şubeler' })).not.toBeInTheDocument();
    });
  });

  it('eski sunucuda alan yoksa tek şube seçilir ve ek soru sorulmaz', async () => {
    const { api } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'Özeti etkinleştir' }));
    await waitFor(() => expect(puts(api)).toHaveLength(1));
    expect(puts(api)[0].assistantBrief.branchId).toBe(BRANCH_ID);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(PAUSED)).not.toBeInTheDocument();
  });

  it.each(COMPLETE_LANGUAGES.filter((code) => code !== 'tr'))('%s dilinde duraklatma ve değiştirme metinleri çevrilidir', async (code) => {
    await setLanguage(code, { remember: false });
    for (const key of [PAUSED, REPLACE]) expect(t(key)).not.toBe(key);
    expect(t(REPLACE, { hedef: 'Kadıköy' })).toContain('Kadıköy');
  });
});
