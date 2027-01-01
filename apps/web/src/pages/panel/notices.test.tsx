/**
 * 42. aşama: duyurular, bugün geç kalanlar, otomatik hatırlatma ayarları,
 * personelin duyuru ekranı, vardiya onayı ve bildirim bağlantıları.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { notificationTarget } from '../../components/NotificationBell';
import type {
  AnnouncementDetail,
  AnnouncementList,
  AnnouncementOptions,
  AnnouncementSummary,
  AnnouncementTemplate,
  LateList,
  LateRow,
  MyAnnouncement,
  NoticeLog,
  ReminderPolicy,
  ReminderSettings,
} from '../../lib/notices';
import { durationText, hmToMinute, minuteToHm, toCsvText } from '../../lib/notices';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, staffAccess, type FakeRequest } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { navFor } from './PanelLayout';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const ANN_1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const ANN_2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const TPL_1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const M1 = 'cccccccc-0000-4000-8000-000000000001';
const M2 = 'cccccccc-0000-4000-8000-000000000002';
const M3 = 'cccccccc-0000-4000-8000-000000000003';
const SHIFT_1 = 'dddddddd-0000-4000-8000-000000000001';
const SHIFT_2 = 'dddddddd-0000-4000-8000-000000000002';
const SHIFT_3 = 'dddddddd-0000-4000-8000-000000000003';

function managerAccess() {
  const a = ownerAccess();
  a.permissions = { ...a.permissions, ANNOUNCEMENT_MANAGE: 'ACCOUNT' };
  return a;
}

const options: AnnouncementOptions = {
  accountScope: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Gıda', timeZone: 'Europe/Istanbul' }],
  people: [
    { id: M1, name: 'Deniz Kaya', roleName: 'Personel', isOwner: false, branchIds: [BRANCH_ID], allBranches: false },
    { id: M2, name: 'Ece Arslan', roleName: 'Personel', isOwner: false, branchIds: [BRANCH_ID], allBranches: false },
    { id: M3, name: 'Mert Çelik', roleName: 'Vardiya Sorumlusu', isOwner: false, branchIds: [BRANCH_ID], allBranches: false },
  ],
  templates: 1,
  today: '2026-12-13',
  limits: { title: 120, body: 2000, imageBytes: 5 * 1024 * 1024, members: 500, scheduleDays: 60 },
};

function summary(over: Partial<AnnouncementSummary> = {}): AnnouncementSummary {
  return {
    id: ANN_1,
    title: 'Yeni menü pazartesi başlıyor',
    body: 'Pazartesiden itibaren kahvaltı menüsü değişiyor.',
    audience: 'ALL',
    audienceLabel: 'Herkes',
    branchIds: [BRANCH_ID],
    branchNames: ['Kadıköy'],
    memberCount: 0,
    status: 'SENT',
    archived: false,
    sendAt: null,
    sentAt: '2026-12-12T09:00:00Z',
    hasImage: false,
    createdByName: 'Ayşe Yılmaz',
    createdAt: '2026-12-12T08:55:00Z',
    updatedAt: '2026-12-12T09:00:00Z',
    lastReminderAt: null,
    recipientCount: 3,
    readCount: 1,
    unreadCount: 2,
    readPercent: 33,
    ...over,
  };
}

function detail(over: Partial<AnnouncementDetail> = {}): AnnouncementDetail {
  return {
    ...summary(),
    memberIds: [],
    members: [],
    template: null,
    image: null,
    remindWaitMinutes: 0,
    canEdit: false,
    viewerIsSender: true,
    recipients: [
      { membershipId: M1, name: 'Deniz Kaya', active: true, roleName: 'Personel', branchNames: ['Kadıköy'], read: true, readAt: '2026-12-12T09:10:00Z' },
      { membershipId: M2, name: 'Ece Arslan', active: true, roleName: 'Personel', branchNames: ['Kadıköy'], read: false, readAt: null },
      { membershipId: M3, name: 'Mert Çelik', active: true, roleName: 'Vardiya Sorumlusu', branchNames: ['Kadıköy'], read: false, readAt: null },
    ],
    ...over,
  };
}

function list(items: AnnouncementSummary[] = [summary()]): AnnouncementList {
  return {
    counts: { SENT: items.filter((i) => i.status === 'SENT').length, SCHEDULED: 1, DRAFT: 2, ARCHIVED: 0 },
    summary: { sent: 1, sentLast30: 1, recipients: 3, readPercent: 33, unread: 2 },
    items,
  };
}

const template: AnnouncementTemplate = {
  id: TPL_1,
  name: 'Haftalık toplantı',
  title: 'Pazartesi toplantısı',
  body: 'Saat 10:00 da mutfakta toplanıyoruz.',
  audience: 'ON_SHIFT',
  audienceLabel: 'O gün vardiyası olanlar',
  hasImage: false,
  useCount: 4,
  lastUsedAt: null,
  archived: false,
  createdAt: '2026-11-01T08:00:00Z',
  updatedAt: '2026-11-01T08:00:00Z',
};

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(managerAccess()),
  'GET /announcements/options': options,
  'GET /announcements': list(),
  [`GET /announcements/${ANN_1}`]: detail(),
  'GET /announcements/templates': [template],
  'POST /announcements/audience-preview': { count: 3, names: ['Deniz Kaya', 'Ece Arslan', 'Mert Çelik'] },
  ...extra,
});

const navItem = (access: ReturnType<typeof ownerAccess>, to: string) =>
  navFor(access)
    .groups.flatMap((g) => g.items.map((i) => ({ group: g.label, ...i })))
    .find((i) => i.to === to);

describe('Duyurular ve hatırlatmalar: menü ve yetki', () => {
  it('menü öğeleri Personel grubunda, yalnızca izni olana görünür', () => {
    expect(navItem(ownerAccess(), '/panel/duyurular')).toBeUndefined();
    expect(navItem(managerAccess(), '/panel/duyurular')).toMatchObject({ group: 'Personel', label: 'Duyurular' });
    expect(navItem(ownerAccess(), '/panel/gec-kalanlar')).toMatchObject({ group: 'Personel', label: 'Bugün geç kalanlar' });
    expect(navItem(ownerAccess(), '/panel/hatirlatmalar')).toMatchObject({ label: 'Otomatik hatırlatmalar' });
    expect(navItem(staffAccess(), '/panel/gec-kalanlar')).toBeUndefined();
  });

  it('duyuru izni olmayan kişi duyuru sayfasını açamaz', async () => {
    renderApp('/panel/duyurular', { ...signedIn, routes: signedInRoutes(staffAccess()) });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('/panel/duyurular'));
    expect(screen.queryByRole('heading', { name: 'Duyurular' })).not.toBeInTheDocument();
  });
});

describe('Duyurular: liste ve ayrıntı', () => {
  it('özet kutuları ve okunma oranı görünür; satır ayrıntıyı açar, okumayanlar süzülür', async () => {
    renderApp('/panel/duyurular', { ...signedIn, routes: routes() });
    expect(await screen.findByRole('heading', { name: 'Duyurular' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Gönderilenler' });
    const row = within(table).getByText('Yeni menü pazartesi başlıyor').closest('tr')!;
    expect(within(row).getByText('1 / 3 · %33')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar', { name: 'Yeni menü pazartesi başlıyor: okunma oranı' })).toBeInTheDocument();
    for (const label of ['Gönderilen duyuru', 'Ulaşılan kişi', 'Okunma oranı', 'Okunmamış']) expect(screen.getAllByText(label).length).toBeGreaterThan(0);

    await userEvent.click(row);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', `?duyuru=${ANN_1}`));
    const receipts = await screen.findByRole('region', { name: 'Okundu bilgisi' });
    expect(within(receipts).getByText('Okundu bilgisi: 1 / 3 (%33)')).toBeInTheDocument();
    const people = within(receipts).getByRole('table', { name: 'Alıcılar' });
    expect(within(people).getAllByText('Okumadı')).toHaveLength(2);
    await userEvent.click(within(receipts).getByRole('button', { name: 'Okumayan (2)' }));
    expect(within(people).queryByText('Deniz Kaya')).not.toBeInTheDocument();
    expect(within(people).getByText('Ece Arslan')).toBeInTheDocument();
  });

  it('okumayanlara hatırlatma onayla gider; okundu listesi CSV olarak indirilir', async () => {
    const { api } = renderApp(`/panel/duyurular?duyuru=${ANN_1}`, {
      ...signedIn,
      routes: routes({ [`POST /announcements/${ANN_1}/remind`]: { reminded: 2 }, [`GET /announcements/${ANN_1}/receipts.csv`]: 'csv' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Okumayanlara hatırlat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Okumayanlara hatırlatılsın mı?' });
    expect(within(dialog).getByText(/okumayan 2 kişiye/)).toBeInTheDocument();
    expect(api.find('POST', `/announcements/${ANN_1}/remind`)).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hatırlat' }));
    await waitFor(() => expect(api.find('POST', `/announcements/${ANN_1}/remind`)).toHaveLength(1));
    expect(await screen.findByText('Okumayanlara hatırlatma gönderildi.')).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', `/announcements/${ANN_1}/receipts.csv`)).toHaveLength(1));
  });

  it('hatırlatma bekleme süresindeyse düğme kapalı ve kalan süreyi söyler', async () => {
    renderApp(`/panel/duyurular?duyuru=${ANN_1}`, { ...signedIn, routes: routes({ [`GET /announcements/${ANN_1}`]: detail({ remindWaitMinutes: 125 }) }) });
    expect(await screen.findByRole('button', { name: 'Hatırlatma 125 dk sonra' })).toBeDisabled();
  });

  it('taslak silme ve arşivleme onay ister', async () => {
    const draft = detail({ id: ANN_2, status: 'DRAFT', sentAt: null, canEdit: true, recipientCount: 0, readCount: 0, unreadCount: 0, readPercent: 0, recipients: [] });
    const { api } = renderApp(`/panel/duyurular?sekme=taslaklar&duyuru=${ANN_2}`, {
      ...signedIn,
      routes: routes({
        'GET /announcements': list([summary({ id: ANN_2, status: 'DRAFT', sentAt: null })]),
        [`GET /announcements/${ANN_2}`]: draft,
        [`DELETE /announcements/${ANN_2}`]: { ok: true },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Sil' }));
    const dialog = await screen.findByRole('dialog', { name: 'Taslak silinsin mi?' });
    expect(within(dialog).getByText(/geri alınamaz/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', `/announcements/${ANN_2}`)).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?sekme=taslaklar'));
  });

  it('gönderilmiş duyurunun yalnız yazısı düzeltilir ve onayla silinir; eski sunucuda düğmeler çıkmaz', async () => {
    const { api, unmount } = renderApp(`/panel/duyurular?duyuru=${ANN_1}`, {
      ...signedIn,
      routes: routes({ [`GET /announcements/${ANN_1}`]: detail({ canEditText: true, canDelete: true }), [`PUT /announcements/${ANN_1}`]: detail(), [`DELETE /announcements/${ANN_1}`]: { deleted: true } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yazıyı düzelt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Duyurunun yazısını düzelt' });
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Başlık/ }), { target: { value: 'Yeni menü salı başlıyor' } }); // i18n-ignore: test verisi
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/announcements/${ANN_1}`)[0]?.body).toEqual({ title: 'Yeni menü salı başlıyor', body: 'Pazartesiden itibaren kahvaltı menüsü değişiyor.' })); // i18n-ignore: test verisi
    await userEvent.click(await screen.findByRole('button', { name: 'Sil' }));
    const ask = await screen.findByRole('dialog', { name: 'Gönderilmiş duyuru silinsin mi?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', `/announcements/${ANN_1}`)).toHaveLength(1));
    unmount();

    renderApp(`/panel/duyurular?duyuru=${ANN_1}`, { ...signedIn, routes: routes() });
    await screen.findByRole('button', { name: 'Arşivle' });
    expect(screen.queryByRole('button', { name: 'Yazıyı düzelt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sil' })).not.toBeInTheDocument();
  });

  it('gönderme izni olmayan taslak kaydeder; gönder, zamanla, hatırlat ve arşivle düğmelerini görmez', async () => {
    const kapali = { canEdit: false, canEditText: false, canDelete: false, canArchive: false, canSend: false };
    const { api, unmount } = renderApp('/panel/duyurular', {
      ...signedIn,
      routes: routes({ 'GET /announcements/options': { ...options, canSend: false }, 'POST /announcements/audience-preview': { count: 1, names: ['Deniz Kaya'] }, 'POST /announcements': detail({ id: ANN_2, status: 'DRAFT', sentAt: null, ...kapali }), [`GET /announcements/${ANN_2}`]: detail({ id: ANN_2, status: 'DRAFT', sentAt: null, ...kapali }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni duyuru' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni duyuru' });
    expect(await within(dialog).findByText(/Duyuru gönderme yetkiniz yok/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Şimdi gönder' })).toBeNull();
    expect(within(dialog).queryByLabelText('Gönderim zamanı')).toBeNull();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Başlık/ }), { target: { value: 'Toplantı' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Metin/ }), { target: { value: 'Saat 10:00' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Taslak olarak kaydet' }));
    await waitFor(() => expect(api.find('POST', '/announcements')).toHaveLength(1));
    unmount();

    for (const durum of [{ status: 'DRAFT' as const, sentAt: null }, { status: 'SCHEDULED' as const, sentAt: null }, { status: 'SENT' as const }]) {
      const ekran = renderApp(`/panel/duyurular?duyuru=${ANN_1}`, { ...signedIn, routes: routes({ [`GET /announcements/${ANN_1}`]: detail({ ...durum, ...kapali }) }) });
      await screen.findByRole('button', { name: 'Kopyala' });
      for (const name of ['Şimdi gönder', 'Zamanlamayı kaldır', 'Okumayanlara hatırlat', 'Arşivle', 'Sil', 'Düzenle', 'Yazıyı düzelt']) expect(screen.queryByRole('button', { name })).toBeNull();
      ekran.unmount();
    }
  });

  it('boş sekme açıklama ve "Duyuru hazırla" düğmesi gösterir; arama listeyi süzer', async () => {
    const { api } = renderApp('/panel/duyurular?sekme=zamanlanmis', { ...signedIn, routes: routes({ 'GET /announcements': list([]) }) });
    expect(await screen.findByText('Zamanlanmış duyuru yok')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duyuru hazırla' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Başlıkta ya da metinde ara'), 'menü');
    await waitFor(() => expect(api.calls.some((c) => c.path === '/announcements' && c.query.get('q') === 'menü' && c.query.get('status') === 'SCHEDULED')).toBe(true));
    expect(await screen.findByText('Bu süzgece uyan duyuru yok')).toBeInTheDocument();
  });
});

describe('Duyurular: yeni duyuru', () => {
  it('o gün vardiyası olanlara taslak kaydedilir; kişi sayısı canlı görünür', async () => {
    const posts: FakeRequest[] = [];
    const { api } = renderApp('/panel/duyurular', {
      ...signedIn,
      routes: routes({
        'POST /announcements': (req: FakeRequest) => {
          posts.push(req);
          return detail({ id: ANN_2, status: 'DRAFT', title: req.body.title, sentAt: null });
        },
        [`GET /announcements/${ANN_2}`]: detail({ id: ANN_2, status: 'DRAFT', sentAt: null }),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni duyuru' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni duyuru' });
    // Boş başlıkla kaydedilmez.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Taslak olarak kaydet' }));
    expect(within(dialog).getByText('Başlık yazın.')).toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText(/Başlık/), 'Cumartesi temizlik günü');
    await userEvent.type(within(dialog).getByLabelText(/Metin/), 'Kapanıştan sonra genel temizlik yapılacak.');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'O gün vardiyası olanlar' }));
    expect(await within(dialog).findByText(/Şu an 3 kişiye gider/)).toBeInTheDocument();
    await waitFor(() => expect(api.calls.some((c) => c.path === '/announcements/audience-preview' && c.body.audience === 'ON_SHIFT')).toBe(true));

    await userEvent.click(within(dialog).getByRole('button', { name: 'Taslak olarak kaydet' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ title: 'Cumartesi temizlik günü', body: 'Kapanıştan sonra genel temizlik yapılacak.', audience: 'ON_SHIFT', memberIds: [] });
    expect(api.calls.some((c) => c.path.endsWith('/send'))).toBe(false);
    expect(await screen.findByText('Taslak kaydedildi.')).toBeInTheDocument();
  });

  it('seçili kişilerde kişi seçilmeden gönderilmez; "Şimdi gönder" iki adımda onaylanır', async () => {
    const sends: FakeRequest[] = [];
    renderApp('/panel/duyurular', {
      ...signedIn,
      routes: routes({
        'POST /announcements': (req: FakeRequest) => detail({ id: ANN_2, status: 'DRAFT', title: req.body.title, audience: 'MEMBERS', sentAt: null }),
        [`POST /announcements/${ANN_2}/send`]: (req: FakeRequest) => {
          sends.push(req);
          return detail({ id: ANN_2, recipientCount: 1 });
        },
        [`GET /announcements/${ANN_2}`]: detail({ id: ANN_2 }),
        'POST /announcements/audience-preview': { count: 1, names: ['Ece Arslan'] },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni duyuru' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni duyuru' });
    await userEvent.type(within(dialog).getByLabelText(/Başlık/), 'Kasa sayımı');
    await userEvent.type(within(dialog).getByLabelText(/Metin/), 'Bu akşam kasayı birlikte sayalım.');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Seçili kişiler' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Şimdi gönder' }));
    expect(within(dialog).getByText('En az bir kişi seçin.')).toBeInTheDocument();

    const people = within(dialog).getByLabelText('Kişiler');
    await userEvent.click(people);
    await userEvent.click(await screen.findByRole('option', { name: /Ece Arslan/ }));
    expect(await within(dialog).findByText(/Şu an 1 kişiye gider: Ece Arslan/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Şimdi gönder' }));
    expect(within(dialog).getByText(/Onaylamak için yeniden/)).toBeInTheDocument();
    expect(sends).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Şimdi gönder' }));
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(await screen.findByText('Duyuru 1 kişiye gönderildi.')).toBeInTheDocument();
  });
});

describe('Duyurular: şablonlar ve otomatik bildirimler', () => {
  it('şablon listesi; yeni şablon kaydedilir, arşivleme onay ister', async () => {
    const posts: FakeRequest[] = [];
    const { api } = renderApp('/panel/duyurular?sekme=sablonlar', {
      ...signedIn,
      routes: routes({
        'POST /announcements/templates': (req: FakeRequest) => {
          posts.push(req);
          return { ...template, id: 'x', ...req.body };
        },
        [`POST /announcements/templates/${TPL_1}/archive`]: { ...template, archived: true },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Şablonlar' });
    expect(within(table).getByText('Haftalık toplantı')).toBeInTheDocument();
    expect(within(table).getByText('O gün vardiyası olanlar')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Yeni şablon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni şablon' });
    await userEvent.type(within(dialog).getByLabelText(/Şablon adı/), 'Temizlik günü');
    await userEvent.type(within(dialog).getByLabelText(/Duyuru başlığı/), 'Temizlik');
    await userEvent.type(within(dialog).getByLabelText(/^Metin/), 'Genel temizlik var.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ name: 'Temizlik günü', title: 'Temizlik', body: 'Genel temizlik var.', audience: 'ALL' });

    await userEvent.click(within(table).getByRole('button', { name: 'Arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Şablon arşivlensin mi?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('POST', `/announcements/templates/${TPL_1}/archive`)).toHaveLength(1));
  });

  it('"Kullan" şablonla yeni duyuru açar ve başlığı doldurur', async () => {
    renderApp('/panel/duyurular?sekme=sablonlar', { ...signedIn, routes: routes() });
    const table = await screen.findByRole('table', { name: 'Şablonlar' });
    await userEvent.click(within(table).getByRole('button', { name: 'Kullan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Yeni duyuru' });
    await waitFor(() => expect(within(dialog).getByLabelText(/Başlık/)).toHaveValue('Pazartesi toplantısı'));
    expect(within(dialog).getByRole('radio', { name: 'O gün vardiyası olanlar' })).toBeChecked();
  });

  it('otomatik bildirim günlüğü türlere göre sayar ve süzer', async () => {
    const log: NoticeLog = {
      from: '2026-12-07',
      to: '2026-12-13',
      kinds: [
        { code: 'SHIFT_EVENING', label: 'Yarınki vardiya hatırlatması' },
        { code: 'NOT_STARTED', label: 'Giriş yapılmadı' },
      ],
      total: 3,
      reached: 4,
      byKind: [
        { kind: 'SHIFT_EVENING', label: 'Yarınki vardiya hatırlatması', count: 2 },
        { kind: 'NOT_STARTED', label: 'Giriş yapılmadı', count: 1 },
      ],
      items: [
        { id: 'l1', kind: 'NOT_STARTED', kindLabel: 'Giriş yapılmadı', summary: 'Deniz Kaya, 09:00 vardiyası', recipients: 2, branchId: BRANCH_ID, branchName: 'Kadıköy', entityType: 'SHIFT', entityId: SHIFT_1, membershipId: M1, createdAt: '2026-12-13T06:15:00Z' },
      ],
    };
    const { api } = renderApp('/panel/duyurular?sekme=otomatik', { ...signedIn, routes: routes({ 'GET /notice-log': log }) });
    const table = await screen.findByRole('table', { name: 'Otomatik bildirimler' });
    expect(within(table).getByText('Deniz Kaya, 09:00 vardiyası')).toBeInTheDocument();
    expect(screen.getByText(/3 bildirim, 4 kişiye ulaştı/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Giriş yapılmadı: 1' }));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/notice-log' && c.query.get('kind') === 'NOT_STARTED')).toBe(true));
  });
});

// ---------------------------------------------------------------------------
// Bugün geç kalanlar
// ---------------------------------------------------------------------------

function lateRow(over: Partial<LateRow>): LateRow {
  return {
    shiftId: SHIFT_1,
    membershipId: M1,
    personName: 'Deniz Kaya',
    active: true,
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    businessId: BUSINESS_ID,
    timeZone: 'Europe/Istanbul',
    startsAt: '2026-12-13T06:00:00Z',
    endsAt: '2026-12-13T14:00:00Z',
    confirmed: true,
    status: 'NOT_STARTED',
    statusLabel: 'Henüz gelmedi',
    lateMinutes: 40,
    toleranceMinutes: 5,
    firstClockIn: null,
    clockInBranchName: null,
    lastClockOut: null,
    lastNoticeAt: null,
    lastNoticeKind: null,
    canRemind: true,
    remindWaitMinutes: 0,
    ...over,
  };
}

const late: LateList = {
  day: '2026-12-13',
  today: '2026-12-13',
  isToday: true,
  generatedAt: '2026-12-13T06:40:00Z',
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessName: 'Yılmaz Gıda' }],
  summary: { scheduled: 3, started: 2, onTime: 1, late: 1, severe: 0, notStarted: 1, absent: 0, onLeave: 0, upcoming: 0, averageLateMinutes: 20, onTimePercent: 50 },
  perBranch: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Gıda', scheduled: 3, late: 1, notStarted: 1, absent: 0, onTimePercent: 50 }],
  rows: [
    lateRow({ confirmed: false }),
    lateRow({ shiftId: SHIFT_2, membershipId: M2, personName: 'Ece Arslan', status: 'LATE', statusLabel: 'Geç geldi', lateMinutes: 20, firstClockIn: '2026-12-13T06:20:00Z', canRemind: false }),
    lateRow({ shiftId: SHIFT_3, membershipId: M3, personName: 'Mert Çelik', status: 'ON_TIME', statusLabel: 'Zamanında', lateMinutes: 0, firstClockIn: '2026-12-13T05:58:00Z', canRemind: false }),
  ],
};

describe('Bugün geç kalanlar', () => {
  it('dikkat isteyenler öntanımlı; tümü seçilince zamanında gelenler de görünür', async () => {
    renderApp('/panel/gec-kalanlar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance/late': late } });
    expect(await screen.findByRole('heading', { name: 'Bugün geç kalanlar' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Geç kalanlar' });
    expect(within(table).getByText('Deniz Kaya')).toBeInTheDocument();
    expect(within(table).getByText('Vardiyayı onaylamadı')).toBeInTheDocument();
    expect(within(table).getByText('40 dk geçti, giriş yok')).toBeInTheDocument();
    expect(within(table).getByText('Ece Arslan')).toBeInTheDocument();
    expect(within(table).queryByText('Mert Çelik')).not.toBeInTheDocument();
    for (const label of ['Henüz gelmeyen', 'Geç gelen', 'Zamanında gelme', 'Vardiyası olan']) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    // Tek şubede şube özeti tablosu gösterilmez.
    expect(screen.queryByRole('table', { name: 'Şube özeti' })).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByLabelText('Durum'));
    await userEvent.click(await screen.findByRole('option', { name: 'Tümü' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?durum=ALL'));
    expect(within(screen.getByRole('table', { name: 'Geç kalanlar' })).getByText('Mert Çelik')).toBeInTheDocument();
  });

  it('gelmeyen kişiye hatırlatma onayla gider', async () => {
    const { api } = renderApp('/panel/gec-kalanlar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance/late': late, [`POST /attendance/late/${SHIFT_1}/remind`]: { ok: true } },
    });
    const table = await screen.findByRole('table', { name: 'Geç kalanlar' });
    await userEvent.click(within(table).getByRole('button', { name: 'Hatırlat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hatırlatma gönderilsin mi?' });
    expect(within(dialog).getByText(/Deniz Kaya kişisinin telefonuna/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hatırlat' }));
    await waitFor(() => expect(api.find('POST', `/attendance/late/${SHIFT_1}/remind`)).toHaveLength(1));
    expect(await screen.findByText('Deniz Kaya kişisine hatırlatma gönderildi.')).toBeInTheDocument();
  });

  it('gelmeyenin yerine kim gelebileceği buradan da açılır; yazılmışsa adı görünür', async () => {
    const rows = late.rows.map((r) => (r.shiftId === SHIFT_1 ? { ...r, cover: null } : { ...r, cover: { personName: 'Ali Er', startsAt: r.startsAt, endsAt: r.endsAt } }));
    renderApp('/panel/gec-kalanlar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance/late': { ...late, rows }, [`GET /shifts/${SHIFT_1}/cover`]: { shiftId: SHIFT_1, personName: 'Deniz Kaya', branchId: 'b', branchName: 'Merkez', stationId: null, startsAt: late.rows[0].startsAt, endsAt: late.rows[0].endsAt, short: false, candidates: [], gaps: [] } },
    });
    const table = await screen.findByRole('table', { name: 'Geç kalanlar' });
    expect(within(table).getAllByText(/Yerine Ali Er yazıldı/).length).toBeGreaterThan(0);
    await userEvent.click(within(table).getByRole('button', { name: 'Deniz Kaya yerine kim gelebilir' }));
    expect(await within(await screen.findByRole('dialog')).findByText(/Bu saatte uygun kişi yok/)).toBeInTheDocument();
  });

  it('başka gün seçilince geçmiş gösterilir ve hatırlatma düğmesi çıkmaz', async () => {
    const { api } = renderApp('/panel/gec-kalanlar?gun=2026-12-12', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /attendance/late': { ...late, day: '2026-12-12', isToday: false } },
    });
    const table = await screen.findByRole('table', { name: 'Geç kalanlar' });
    expect(within(table).queryByRole('button', { name: 'Hatırlat' })).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.path === '/attendance/late' && c.query.get('day') === '2026-12-12')).toBe(true);
  });

  it('yetki yoksa sunucunun açıklaması görünür', async () => {
    const access = ownerAccess();
    access.permissions = { ...access.permissions, ATTENDANCE_VIEW: 'OWN' };
    renderApp('/panel/gec-kalanlar', {
      ...signedIn,
      routes: { ...signedInRoutes(access), 'GET /attendance/late': reply(403, { message: 'Bu ekranı görmek için ekibin mesai kayıtlarını görme yetkiniz olmalı.' }) },
    });
    expect(await screen.findByText('Bu ekranı görmek için ekibin mesai kayıtlarını görme yetkiniz olmalı.')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Otomatik hatırlatma ayarları
// ---------------------------------------------------------------------------

const policy: ReminderPolicy = {
  shiftEveningEnabled: true,
  shiftEveningMinute: 1200,
  shiftBeforeEnabled: true,
  shiftBeforeMinutes: 60,
  remindUnconfirmed: true,
  lateToleranceMinutes: 5,
  notStartedEnabled: true,
  notStartedMinutes: 15,
  lateArrivalEnabled: true,
  lateArrivalMinutes: 15,
  clockOutEnabled: true,
  clockOutMinutes: 30,
  clockOutEscalateMinutes: 120,
  taskDueEnabled: true,
  taskDueMinutes: 30,
  taskOverdueEnabled: true,
  taskDigestEnabled: true,
  taskDigestMinute: 1140,
};

const settings = (canEdit = true): ReminderSettings => ({
  defaults: policy,
  items: [{ businessId: BUSINESS_ID, businessName: 'Yılmaz Gıda', timeZone: 'Europe/Istanbul', policy, customized: false, updatedAt: null, updatedByName: null, canEdit }],
});

describe('Otomatik hatırlatma ayarları', () => {
  it('akşam saati ve süreler değiştirilip kaydedilir; hatalı saat kaydettirmez', async () => {
    const puts: FakeRequest[] = [];
    renderApp('/panel/hatirlatmalar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /reminder-settings': settings(),
        [`PUT /reminder-settings/${BUSINESS_ID}`]: (req: FakeRequest) => {
          puts.push(req);
          return { businessId: BUSINESS_ID, policy: { ...policy, ...req.body }, customized: true, updatedAt: '2026-12-13T08:00:00Z' };
        },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Otomatik hatırlatmalar' })).toBeInTheDocument();
    const card = await screen.findByRole('region', { name: 'Yılmaz Gıda' });
    const save = within(card).getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();

    const evening = within(card).getByLabelText('Akşam hatırlatma saati');
    expect(evening).toHaveValue('20:00');
    await userEvent.clear(evening);
    await userEvent.type(evening, '25:00');
    expect(within(card).getByText('Akşam hatırlatma saatini SS:DD biçiminde yazın.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    await userEvent.clear(evening);
    await userEvent.type(evening, '21:30');
    await userEvent.click(within(card).getByRole('switch', { name: 'Onaylanmamış vardiyalar için de hatırlat' }));
    await userEvent.click(save);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).toMatchObject({ shiftEveningMinute: 21 * 60 + 30, remindUnconfirmed: false, taskDigestMinute: 1140 });
    expect(await within(card).findByText('Ayarlar kaydedildi.')).toBeInTheDocument();
  });

  it('mesaiye gelmeyen anahtarı yalnız yeni sunucuda çıkar ve yalnız dokunulunca gönderilir', async () => {
    const puts: FakeRequest[] = [];
    const withNoShow = { ...policy, noShowEnabled: true };
    renderApp('/panel/hatirlatmalar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /reminder-settings': { defaults: withNoShow, items: [{ ...settings().items[0], policy: withNoShow }] },
        [`PUT /reminder-settings/${BUSINESS_ID}`]: (req: FakeRequest) => {
          puts.push(req);
          return { businessId: BUSINESS_ID, policy: { ...withNoShow, ...req.body }, customized: true, updatedAt: '2026-12-13T08:00:00Z' };
        },
      },
    });
    const card = await screen.findByRole('region', { name: 'Yılmaz Gıda' });
    const save = within(card).getByRole('button', { name: 'Kaydet' });
    await userEvent.click(within(card).getByRole('switch', { name: 'Onaylanmamış vardiyalar için de hatırlat' }));
    await userEvent.click(save);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body).not.toHaveProperty('noShowEnabled');
    await userEvent.click(within(card).getByRole('switch', { name: 'Gün bittiğinde mesaiye hiç gelmeyenleri yöneticiye bildir' }));
    await userEvent.click(save);
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1].body).toMatchObject({ noShowEnabled: false });
  });

  it('düzenleme yetkisi yoksa alanlar kapalıdır', async () => {
    renderApp('/panel/hatirlatmalar', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /reminder-settings': settings(false) } });
    const card = await screen.findByRole('region', { name: 'Yılmaz Gıda' });
    expect(within(card).getByLabelText('Akşam hatırlatma saati')).toBeDisabled();
    expect(within(card).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Personel: duyurular, vardiya onayı
// ---------------------------------------------------------------------------

const myItem = (over: Partial<MyAnnouncement> = {}): MyAnnouncement => ({
  id: ANN_1,
  title: 'Yeni menü pazartesi başlıyor',
  body: 'Pazartesiden itibaren kahvaltı menüsü değişiyor.',
  hasImage: false,
  sentAt: '2026-12-12T09:00:00Z',
  createdByName: 'Ayşe Yılmaz',
  read: false,
  readAt: null,
  ...over,
});

describe('Personel: duyurular', () => {
  it('ana ekranda okunmamış duyuru sayısı görünür', async () => {
    renderApp('/m', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /announcements/my': { unread: 1, items: [myItem(), myItem({ id: ANN_2, title: 'Eski duyuru', read: true })] } } });
    const card = await screen.findByRole('region', { name: 'Duyurular' });
    expect(within(card).getByText('1 okunmamış duyuru var.')).toBeInTheDocument();
  });

  it('duyuru yoksa ana ekranda kart görünmez', async () => {
    renderApp('/m', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /announcements/my': { unread: 0, items: [] } } });
    await screen.findAllByText(/İyi geceler|Günaydın|İyi akşamlar|İyi günler/);
    expect(screen.queryByRole('region', { name: 'Duyurular' })).not.toBeInTheDocument();
  });

  it('liste okunmamışları ayırır; açılan duyuru okundu olarak işaretlenir', async () => {
    let read = false;
    const { api } = renderApp('/m/duyurular', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /announcements/my': () => ({ unread: read ? 0 : 1, items: [myItem({ read })] }),
        [`GET /announcements/my/${ANN_1}`]: () => myItem({ read }),
        [`POST /announcements/my/${ANN_1}/read`]: () => {
          read = true;
          return { ok: true };
        },
      },
    });
    const unread = await screen.findByRole('region', { name: 'Okunmamış duyurular' });
    await userEvent.click(within(unread).getByRole('button', { name: 'Yeni menü pazartesi başlıyor: okunmadı' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/m/duyurular/${ANN_1}`));
    expect(await screen.findByRole('article', { name: 'Yeni menü pazartesi başlıyor' })).toBeInTheDocument();
    expect(screen.getByText('Pazartesiden itibaren kahvaltı menüsü değişiyor.')).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', `/announcements/my/${ANN_1}/read`)).toHaveLength(1));
    expect(await screen.findByText(/yöneticiniz duyuruyu okuduğunuzu görür/)).toBeInTheDocument();
    // Bir kez işaretlenir.
    await new Promise((r) => setTimeout(r, 50));
    expect(api.find('POST', `/announcements/my/${ANN_1}/read`)).toHaveLength(1);
  });

  it('okunmuş duyuru yeniden işaretlenmez', async () => {
    const { api } = renderApp(`/m/duyurular/${ANN_1}`, {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), [`GET /announcements/my/${ANN_1}`]: myItem({ read: true, readAt: '2026-12-12T10:00:00Z' }) },
    });
    expect(await screen.findByRole('article', { name: 'Yeni menü pazartesi başlıyor' })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(api.find('POST', `/announcements/my/${ANN_1}/read`)).toHaveLength(0);
  });

  it('boş liste açıklama gösterir', async () => {
    renderApp('/m/duyurular', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /announcements/my': { unread: 0, items: [] } } });
    expect(await screen.findByText('Henüz duyuru yok')).toBeInTheDocument();
  });
});

describe('Personel: vardiya onayı', () => {
  it('gelecek vardiya onaylanır; onaylı vardiya rozet gösterir', async () => {
    const start = new Date(Date.now() + 26 * 3_600_000);
    start.setMinutes(0, 0, 0);
    const later = new Date(start.getTime() + 48 * 3_600_000);
    const shift = (id: string, s: Date, confirmedAt: string | null) => ({
      id,
      branchId: BRANCH_ID,
      branchName: 'Kadıköy',
      membershipId: 'm-staff',
      personName: 'Deniz Kaya',
      startsAt: s.toISOString(),
      endsAt: new Date(s.getTime() + 8 * 3_600_000).toISOString(),
      note: null,
      confirmedAt,
    });
    const { api } = renderApp('/m/vardiya', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /shifts': [shift(SHIFT_1, start, null), shift(SHIFT_2, later, '2026-12-12T10:00:00Z')],
        [`POST /shifts/${SHIFT_1}/confirm`]: { id: SHIFT_1, confirmedAt: new Date().toISOString() },
      },
    });
    const confirm = await screen.findByRole('button', { name: /vardiyasını onayla$/ });
    expect(screen.getByLabelText(/vardiyasını onayladınız$/)).toBeInTheDocument();
    await userEvent.click(confirm);
    await waitFor(() => expect(api.find('POST', `/shifts/${SHIFT_1}/confirm`)).toHaveLength(1));
  });
});

// ---------------------------------------------------------------------------
// Bildirim bağlantıları ve yardımcılar
// ---------------------------------------------------------------------------

describe('Bildirim bağlantıları', () => {
  const n = (kind: string, entityType: string | null = null, entityId: string | null = null) => ({ kind, entityType, entityId, link: null });
  it('duyuru ve hatırlatma bildirimleri doğru ekranı açar', () => {
    expect(notificationTarget(n('ANNOUNCEMENT', 'ANNOUNCEMENT', ANN_1) as never, 'staff')).toBe(`/m/duyurular/${ANN_1}`);
    expect(notificationTarget(n('ANNOUNCEMENT_REMINDER', 'ANNOUNCEMENT', ANN_1) as never, 'panel')).toBe(`/m/duyurular/${ANN_1}`);
    expect(notificationTarget(n('ANNOUNCEMENT', 'ANNOUNCEMENT', 'kötü/../yol') as never, 'staff')).toBe('/m/duyurular');
    expect(notificationTarget(n('REMIND_SHIFT_TOMORROW') as never, 'staff')).toBe('/m/vardiya');
    expect(notificationTarget(n('REMIND_NOT_STARTED') as never, 'staff')).toBe('/m/giris-cikis');
    expect(notificationTarget(n('REMIND_CLOCK_OUT') as never, 'staff')).toBe('/m/giris-cikis');
    expect(notificationTarget(n('REMIND_TASK_DUE') as never, 'staff')).toBe('/m/gorevler');
    expect(notificationTarget(n('ATTENDANCE_NOT_STARTED_TEAM') as never, 'panel')).toBe('/panel/gec-kalanlar');
    expect(notificationTarget(n('ATTENDANCE_NOT_STARTED_TEAM') as never, 'staff')).toBeNull();
    expect(notificationTarget(n('ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM') as never, 'panel')).toBe('/panel/giris-cikis');
    expect(notificationTarget(n('TASK_DIGEST') as never, 'panel')).toBe('/panel/gorevler');
  });
});

describe('Yardımcılar', () => {
  it('saat ve süre metinleri', () => {
    expect(minuteToHm(1200)).toBe('20:00');
    expect(hmToMinute('7:05')).toBe(425);
    expect(hmToMinute('24:00')).toBeNull();
    expect(durationText(45)).toBe('45 dk');
    expect(durationText(80)).toBe('1 sa 20 dk');
  });

  it('CSV noktalı virgüllü, BOM ile başlar ve formül gibi başlayan hücreyi etkisizleştirir', () => {
    const out = toCsvText(['Ad', 'Not'], [['Deniz; Kaya', '=1+1']]);
    expect(out.startsWith('﻿')).toBe(true);
    expect(out).toContain('Ad;Not\r\n"Deniz; Kaya";\'=1+1\r\n');
  });
});
