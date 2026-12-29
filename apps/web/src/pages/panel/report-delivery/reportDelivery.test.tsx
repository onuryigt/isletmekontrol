import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { parseEmails } from '../../../lib/reportDelivery';
import { ACCOUNT_ID, mixedCurrency, branch, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { openingOrigin } from '../OpeningReturn';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };

const file = (over: object) => ({
  id: 'f1',
  slug: 'sell-counts',
  title: 'Satış sayıları',
  format: 'xlsx',
  params: { from: '2026-12-01', to: '2026-12-20' },
  status: 'READY',
  fileName: 'satis-sell-counts.xlsx',
  sizeBytes: 20480,
  rowCount: 1200,
  error: null,
  createdByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-21T08:00:00Z',
  finishedAt: '2026-12-21T08:00:05Z',
  expiresAt: '2026-12-28T08:00:00Z',
  ...over,
});

const catalogRoute = { 'GET /report-files/catalog': [{ slug: 'sell-counts', title: 'Satış sayıları', group: 'Ürün' }, { slug: 'ledger', title: 'Gün defteri', group: 'Kayıtlar' }] };

const sub = {
  id: 's1',
  name: 'Günlük ciro',
  sections: ['totals'],
  frequency: 'DAILY',
  weekday: null,
  sendHour: 8,
  timeZone: 'Europe/Istanbul',
  scheduleLabel: 'Her gün 08:00',
  businessId: null,
  branchId: BRANCH_ID,
  memberIds: ['m-owner'],
  emails: ['muhasebe@ornek.com'],
  active: true,
  ownerUserId: 'u1',
  ownerName: 'Ayşe Yılmaz',
  nextRunAt: '2026-12-22T05:00:00Z',
  lastRunAt: null,
  lastStatus: null,
  editable: true,
};

const subRoutes = {
  'GET /report-subscriptions/catalog': {
    sections: [
      { key: 'totals', label: 'Ciro özeti', description: 'Net ciro' },
      { key: 'products', label: 'En çok satan ürünler', description: 'İlk 10' },
    ],
    weekdays: ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'].map((label, i) => ({ value: i + 1, label })),
    defaultTimeZone: 'Europe/Istanbul',
    maxRecipients: 30,
  },
  'GET /report-subscriptions/recipients': [
    { id: 'm-owner', name: 'Ayşe Yılmaz', email: 'ayse@ornek.com', role: 'Hesap Sahibi', canSeeSales: true },
    { id: 'm-garson', name: 'Ali Garson', email: 'ali@ornek.com', role: 'Personel', canSeeSales: false },
  ],
};

describe('Rapor dosyaları', () => {
  it('listeler, süzer, indirir ve siler; hata ve bekleyen durumları gösterir', async () => {
    const { api } = renderApp('/panel/raporlar/dosyalar', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        ...catalogRoute,
        'GET /report-files': (req: { query: URLSearchParams }) =>
          req.query.get('status') === 'FAILED'
            ? { items: [file({ id: 'f2', status: 'FAILED', error: 'Bu şubenin satışlarını göremezsiniz.', sizeBytes: null })], counts: {}, totalBytes: 0, ttlDays: 7 }
            : { items: [file({}), file({ id: 'f3', status: 'PENDING', sizeBytes: null, fileName: null, title: 'Gün defteri', slug: 'ledger', format: 'csv' })], counts: { READY: 1, PENDING: 1 }, totalBytes: 20480, ttlDays: 7 },
        'GET /report-files/f1/download': 'dosya',
        'DELETE /report-files/f1': reply(204),
      },
    });
    expect(await screen.findByRole('heading', { name: 'Rapor dosyaları ve abonelikler' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Rapor dosyaları' });
    expect(within(list).getByText('Hazır')).toBeInTheDocument();
    expect(within(list).getByText('Bekliyor')).toBeInTheDocument();
    expect(within(list).getByText(/20 KB · 1\.200 satır/)).toBeInTheDocument();
    expect(screen.getByText(/7 gün saklanır/)).toBeInTheDocument();
    // Bekleyen dosya indirilemez.
    expect(screen.getByRole('button', { name: 'Gün defteri dosyasını indir' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Satış sayıları dosyasını indir' }));
    await waitFor(() => expect(api.find('GET', '/report-files/f1/download')).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: 'Satış sayıları dosyasını sil' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', '/report-files/f1')).toHaveLength(1));

    await userEvent.click(screen.getByLabelText('Durum'));
    await userEvent.click(await screen.findByRole('option', { name: 'Hata' }));
    expect(await screen.findByText('Bu şubenin satışlarını göremezsiniz.')).toBeInTheDocument();
    expect(api.find('GET', '/report-files').at(-1)!.query.get('status')).toBe('FAILED');
    await userEvent.click(await screen.findByRole('button', { name: 'Süzgeçleri temizle' }));
    await waitFor(() => expect(api.find('GET', '/report-files').at(-1)!.query.has('status')).toBe(false));
  });

  it('boş durumda satış raporlarına yönlendirir; yükleme hatasını gösterir', async () => {
    renderApp('/panel/raporlar/dosyalar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), ...catalogRoute, 'GET /report-files': { items: [], counts: {}, totalBytes: 0, ttlDays: 7 } },
    });
    expect(await screen.findByText('Henüz hazırlanan dosya yok')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Satış raporlarına git' })).toBeInTheDocument();
  });

  it('sunucu hatasında hata kutusu çıkar', async () => {
    renderApp('/panel/raporlar/dosyalar', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), ...catalogRoute, 'GET /report-files': reply(500, { message: 'Dosyalar okunamadı.' }) },
    });
    expect(await screen.findByText('Dosyalar okunamadı.')).toBeInTheDocument();
  });
});

describe('E-posta abonelikleri', () => {
  it('ilk aboneliği kurar: bölüm, sıklık, alıcı, dış adres; önizleme gönderimsiz çalışır', async () => {
    const { api } = renderApp('/panel/raporlar/dosyalar?sekme=abonelikler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        ...subRoutes,
        'GET /report-subscriptions': [],
        'POST /report-subscriptions/preview': { subject: 'Haftalık özet · 14.12.2026 – 20.12.2026', text: 'CIRO ÖZETİ\n  Net ciro · 410,00 TL', html: '<p>Net ciro</p>', period: { from: '2026-12-14', to: '2026-12-20' }, recipients: 2 },
        'POST /report-subscriptions': reply(201, sub),
      },
    });
    expect(await screen.findByText('Henüz rapor aboneliği yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'İlk aboneliği kur' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(/Abonelik adı/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Haftalık özet');
    await userEvent.click(within(dialog).getByLabelText('Sıklık'));
    await userEvent.click(await screen.findByRole('option', { name: 'Haftalık (son 7 gün)' }));
    await userEvent.click(within(dialog).getByLabelText('Gün'));
    await userEvent.click(await screen.findByRole('option', { name: 'Cuma' }));
    // Alıcı yokken kaydedilemez.
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    expect(await screen.findByRole('option', { name: /Ali Garson/ })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('option', { name: /Ayşe Yılmaz/ }));
    const emails = within(dialog).getByLabelText('Diğer e-posta adresleri');
    await userEvent.type(emails, 'muhasebe@ornek.com, yanlis');
    expect(within(dialog).getByText(/Geçersiz: yanlis/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await userEvent.type(emails, '@ornek.com');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    expect(await within(dialog).findByText('Haftalık özet · 14.12.2026 – 20.12.2026')).toBeInTheDocument();
    expect(within(dialog).getByTitle('E-posta önizlemesi')).toHaveAttribute('sandbox', '');
    await userEvent.click(within(dialog).getByRole('tab', { name: 'Düz metin' }));
    expect(within(dialog).getByText(/Net ciro · 410,00 TL/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-subscriptions')).toHaveLength(1));
    expect(api.find('POST', '/report-subscriptions')[0].body).toMatchObject({
      name: 'Haftalık özet',
      frequency: 'WEEKLY',
      weekday: 5,
      sendHour: 8,
      memberIds: ['m-owner'],
      emails: ['muhasebe@ornek.com', 'yanlis@ornek.com'],
      sections: ['totals', 'branches', 'products', 'payments'],
    });
    expect(api.find('POST', '/report-subscriptions/preview')).toHaveLength(1);
  });

  it('deneme gönderimi, önizleme ve teslim kaydı', async () => {
    const { api } = renderApp('/panel/raporlar/dosyalar?sekme=abonelikler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        ...subRoutes,
        'GET /report-subscriptions': [sub],
        'POST /report-subscriptions/s1/test': { period: { from: '2026-12-20', to: '2026-12-20' }, subject: '[Deneme] Günlük ciro', results: [{ recipient: 'ayse@ornek.com', status: 'SENT', error: null }, { recipient: 'muhasebe@ornek.com', status: 'FAILED', error: 'HTTP 500' }] },
        'GET /report-subscriptions/s1/preview': {
          subject: 'Günlük ciro · 21.12.2026',
          text: 'metin',
          html: '<p>gövde</p>',
          period: { from: '2026-12-21', to: '2026-12-21' },
          sendAt: '2026-12-22T05:00:00Z',
          recipients: [
            { email: 'ayse@ornek.com', name: 'Ayşe Yılmaz', memberId: 'm-owner', skip: null },
            { email: 'ali@ornek.com', name: 'Ali Garson', memberId: 'm-garson', skip: 'Kullanıcının bu şubelerin satışlarını görme izni yok.' },
          ],
        },
        'GET /report-subscriptions/s1/deliveries': [
          { id: 'd1', createdAt: '2026-12-21T08:00:00Z', recipient: 'ayse@ornek.com', memberId: 'm-owner', status: 'SENT', error: null, subject: 'x', isTest: true, periodFrom: '2026-12-20', periodTo: '2026-12-20' },
          { id: 'd2', createdAt: '2026-12-21T08:00:00Z', recipient: 'ali@ornek.com', memberId: 'm-garson', status: 'SKIPPED', error: 'Kullanıcının izni yok.', subject: 'x', isTest: false, periodFrom: '2026-12-20', periodTo: '2026-12-20' },
        ],
        'PATCH /report-subscriptions/s1/active': { ...sub, active: false },
      },
    });
    const list = await screen.findByRole('list', { name: 'E-posta abonelikleri' });
    expect(within(list).getByText(/Her gün 08:00 · Kadıköy · 2 alıcı/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Günlük ciro için şimdi gönder (deneme)' }));
    expect(await screen.findByText(/2 alıcıdan 1 kişiye gitti/)).toBeInTheDocument();
    expect(api.find('POST', '/report-subscriptions/s1/test')).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
    const pv = await screen.findByRole('dialog');
    expect(await within(pv).findByText('Günlük ciro · 21.12.2026')).toBeInTheDocument();
    expect(within(pv).getByText(/Sarı işaretli alıcılara gönderilmeyecek: Ali Garson/)).toBeInTheDocument();
    await userEvent.click(within(pv).getByRole('button', { name: 'Kapat' }));

    await userEvent.click(screen.getByRole('button', { name: 'Teslim kaydı' }));
    const log = await screen.findByRole('list', { name: 'Teslim kaydı' });
    expect(within(log).getByText('Gönderildi')).toBeInTheDocument();
    expect(within(log).getByText('Atlandı')).toBeInTheDocument();
    expect(within(log).getByText('Deneme')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));

    await userEvent.click(screen.getByRole('switch', { name: 'Günlük ciro aboneliği etkin' }));
    await waitFor(() => expect(api.find('PATCH', '/report-subscriptions/s1/active')[0]?.body).toEqual({ active: false }));
  });

  it.each([true, false])('kayıtlı alıcı yalnız kendi aboneliği ve kapsamında kalabilir (yeni: %s)', async (isNew) => {
    const saved = { name: 'Ece Kaya', id: 'ece', role: '', email: 'ece@ornek.com', savedOnly: true, canSeeSales: true };
    const { api } = renderApp('/panel/raporlar/dosyalar?sekme=abonelikler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()), ...subRoutes,
        'GET /report-subscriptions': [{ ...sub, memberIds: ['ece', 'm-owner'] }],
        'GET /report-subscriptions/recipients': [...subRoutes['GET /report-subscriptions/recipients'], saved, { ...saved, name: 'Can Tuna', id: 'can' }],
        'PUT /report-subscriptions/s1': sub,
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: isNew ? 'Yeni abonelik' : /Günlük ciro aboneliğini düzenle/ }));
    const form = within(await screen.findByRole('dialog'));
    const input = form.getByLabelText('İşletme kullanıcıları');
    await userEvent.click(input);
    await screen.findByRole('option', { name: /Ali Garson/ });
    expect(screen.queryByRole('option', { name: /Can Tuna/ })).toBeNull();
    if (isNew) {
      expect(screen.queryByRole('option', { name: /Ece Kaya/ })).toBeNull();
      return;
    }
    await userEvent.keyboard('{Escape}');
    expect(form.getByText(/Ece Kaya · ece/)).toBeVisible();
    const scope = async (name: string) => {
      await userEvent.click(form.getByLabelText('Şube kapsamı'));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    await scope('Bütün şubeler');
    expect(form.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    expect(form.getByRole('button', { name: 'Önizle' })).toBeDisabled();
    await userEvent.click(input);
    await userEvent.keyboard('{Backspace}');
    await userEvent.keyboard('{Escape}');
    expect(form.queryByText(/Ece Kaya · ece/)).toBeNull();
    await userEvent.click(form.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/report-subscriptions/s1')[0]?.body).toMatchObject({ memberIds: ['m-owner'], branchId: null }));
  });

  it('önizleme karma dönerse ya da kapsam değişirse önceki özetin tutarları görünmez', async () => {
    let answer: unknown = { subject: 'Günlük özet', text: 'Net ciro · 410,00 EUR', html: '<p>Net ciro</p>', period: { from: '2026-12-21', to: '2026-12-21' }, recipients: 1 };
    renderApp('/panel/raporlar/dosyalar?sekme=abonelikler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), ...subRoutes, 'GET /report-subscriptions': [sub], 'POST /report-subscriptions/preview': () => answer, 'GET /report-subscriptions/s1/preview': mixedCurrency('EUR', 'TRY') },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni abonelik' }));
    const dialog = await screen.findByRole('dialog');
    const emails = within(dialog).getByLabelText('Diğer e-posta adresleri');
    await userEvent.type(emails, 'muhasebe@ornek.com');
    const show = () => userEvent.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    const pickScope = async (name: RegExp) => {
      await userEvent.click(within(dialog).getByLabelText('Şube kapsamı'));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    await show();
    expect(await within(dialog).findByTitle('E-posta önizlemesi')).toBeInTheDocument();
    // Şube değişince eski kapsamın özeti kalkar.
    await pickScope(/Kadıköy/);
    expect(within(dialog).queryByTitle('E-posta önizlemesi')).not.toBeInTheDocument();
    await show();
    expect(await within(dialog).findByTitle('E-posta önizlemesi')).toBeInTheDocument();

    // Aynı taslak yeniden istendiğinde ikinci para birimi çıkmış.
    answer = mixedCurrency('EUR', 'TRY');
    await show();
    expect(await within(dialog).findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toHaveTextContent('(EUR, TRY)');
    expect(within(dialog).queryByTitle('E-posta önizlemesi')).not.toBeInTheDocument();
    // Eski uyarı da yeni kapsama taşınmaz.
    await pickScope(/Yılmaz Kafe/);
    expect(within(dialog).queryByText(/Birden çok para birimi/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());

    // Kayıtlı aboneliğin önizlemesi de tutar yerine nedeni söyler.
    await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
    const saved = await screen.findByRole('dialog');
    expect(await within(saved).findByText(/Birden çok para birimi\. Toplam hesaplanmadı\./)).toHaveTextContent('(EUR, TRY)');
    expect(within(saved).queryByTitle('E-posta önizlemesi')).not.toBeInTheDocument();
  });

  it('satış yönetim izni olmayan kişi dış adres alanını görmez', async () => {
    const access = ownerAccess();
    access.role = { ...access.role, isOwner: false, name: 'Şube Müdürü' };
    delete access.permissions.SALES_MANAGE;
    renderApp('/panel/raporlar/dosyalar?sekme=abonelikler', {
      ...signedIn,
      routes: { ...signedInRoutes(access), ...subRoutes, 'GET /report-subscriptions': [] },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni abonelik' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Diğer e-posta adresleri')).toBeNull();
    expect(within(dialog).getByText(/Hesap dışı e-posta adresi eklemek için/)).toBeInTheDocument();
  });

  it('e-posta ayrıştırma', () => {
    expect(parseEmails('A@ornek.com; b@ornek.com\nyanlis, a@ornek.com')).toEqual({ valid: ['a@ornek.com', 'b@ornek.com'], invalid: ['yanlis'] });
  });
});

describe('Kurulumdan gelen e-posta aboneliği', () => {
  const second = { ...branch, id: 'second', name: 'Merkez' };
  const summary = (subject: string) => ({ subject, text: 'metin', html: '<p>gövde</p>', period: { from: '2026-12-20', to: '2026-12-20' }, recipients: 1 });

  function open(routes: Record<string, unknown> = {}, subs: unknown[] = []) {
    const access = ownerAccess();
    return renderApp({ pathname: '/panel/raporlar/dosyalar', search: '?sekme=abonelikler', state: openingOrigin(access, BUSINESS_ID, BRANCH_ID) }, {
      ...signedIn,
      routes: { ...signedInRoutes(access), ...subRoutes, 'GET /branches': [second, branch], 'GET /report-subscriptions': subs, ...routes },
    });
  }

  async function pickOwner(dialog: HTMLElement) {
    await userEvent.click(within(dialog).getByLabelText('İşletme kullanıcıları'));
    await userEvent.click(await screen.findByRole('option', { name: /Ayşe Yılmaz/ }));
  }

  it('ilk aboneliği bütün şubelerle değil kurulum şubesiyle açar ve öyle kaydeder', async () => {
    const { api } = open({ 'POST /report-subscriptions': reply(201, sub) });
    await userEvent.click(await screen.findByRole('button', { name: 'İlk aboneliği kur' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('combobox', { name: 'Şube kapsamı' })).toHaveTextContent('Kadıköy');
    await pickOwner(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/report-subscriptions')).toHaveLength(1));
    expect(api.find('POST', '/report-subscriptions')[0].body).toMatchObject({ branchId: BRANCH_ID, businessId: null, memberIds: ['m-owner'] });
  });

  it('var olan aboneliği düzenlerken kapsamını kurulum şubesine çevirmez', async () => {
    const { api } = open({ 'PUT /report-subscriptions/s1': sub }, [{ ...sub, branchId: second.id }]);
    await userEvent.click(await screen.findByRole('button', { name: 'Günlük ciro aboneliğini düzenle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/report-subscriptions/s1')).toHaveLength(1));
    expect(api.find('PUT', '/report-subscriptions/s1')[0].body).toMatchObject({ branchId: second.id, businessId: null });
  });

  it.each([
    ['görünmüyorsa', [second]],
    ['arşivlendiyse', [second, { ...branch, archivedAt: '2026-12-20T00:00:00Z' }]],
    ['başka işletmedeyse', [second, { ...branch, businessId: 'baska' }]],
  ])('kurulum şubesi %s abonelik kurdurmaz', async (_, branches) => {
    open({ 'GET /branches': branches });
    expect(await screen.findByText(/Şube bilgileri doğrulanamadı/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Yeni abonelik|İlk aboneliği kur)$/ })).not.toBeInTheDocument();
  });

  it('şube değişince eski önizlemeyi kaldırır, geç gelen yanıtı da yeni şubede göstermez', async () => {
    let finish!: (value: unknown) => void;
    let turn = 0;
    const { api } = open({
      'POST /report-subscriptions/preview': () => turn++ ? new Promise((resolve) => { finish = resolve; }) : summary('Kadıköy özeti'),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni abonelik' }));
    const dialog = await screen.findByRole('dialog');
    await pickOwner(dialog);
    const scope = async (name: RegExp) => {
      await userEvent.click(within(dialog).getByRole('combobox', { name: 'Şube kapsamı' }));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    await userEvent.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    expect(await within(dialog).findByText('Kadıköy özeti')).toBeInTheDocument();
    await scope(/Merkez/);
    expect(within(dialog).queryByText('Kadıköy özeti')).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    await waitFor(() => expect(api.find('POST', '/report-subscriptions/preview')).toHaveLength(2));
    // Önizleme hazırlanırken kaydedilemez.
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await scope(/Kadıköy/);
    finish(summary('Merkez özeti'));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    expect(within(dialog).queryByText('Merkez özeti')).not.toBeInTheDocument();
    expect(api.find('POST', '/report-subscriptions/preview').map((c) => c.body.branchId)).toEqual([BRANCH_ID, second.id]);
  });
});

describe('Rapor sayfasında arka planda hazırla', () => {
  it('ekrandaki süzgeçlerle dosyayı sıraya alır, anında indirme yerinde kalır', async () => {
    const entry = { slug: 'sell-counts', filters: ['range'], title: 'Satış sayıları', description: '', group: 'Ürün' };
    const qs = 'from=2026-12-01&to=2026-12-20&branchId=' + BRANCH_ID;
    const { api } = renderApp('/panel/satis-raporlari/sell-counts?' + qs, {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /sales-reports': [entry],
        'GET /sales-reports/options': { categories: [], platforms: [], methods: [], optionGroups: [] },
        'GET /sales-reports/sell-counts': { ...entry, columns: [{ key: 'name', label: 'Ad', kind: 'text' }], rows: [{ name: 'Latte' }] },
        'POST /report-files': reply(201, file({ status: 'PENDING' })),
      },
    });
    // Anında indirme düğmeleri yerinde kalır.
    expect(await screen.findByRole('button', { name: 'Excel' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Arka planda hazırla' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Arka planda hazırla' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Excel dosyası hazırla' }));
    await waitFor(() => expect(api.find('POST', '/report-files')).toHaveLength(1));
    expect(api.find('POST', '/report-files')[0].body).toEqual({ slug: 'sell-counts', format: 'xlsx', params: { from: '2026-12-01', to: '2026-12-20', branchId: BRANCH_ID } });
    expect(await screen.findByText(/Dosya sıraya alındı/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dosyalara git' })).toHaveAttribute('href', '/panel/raporlar/dosyalar');
  });
});
