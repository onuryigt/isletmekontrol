/** 51. aşama: kabuk (komut paleti, tur, yardım), yenilikler, rehberler, durum akışı ve pano dönemi. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { GuideProgressList } from '../../lib/guides';
import type { ActivityList, PanoPeriod } from '../../lib/pano';
import type { ReleaseNoteDetail, ReleaseNoteItem, ReleaseNoteList } from '../../lib/releaseNotes';
import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const loc = () => screen.getByTestId('location');

const note = (over: Partial<ReleaseNoteItem> = {}): ReleaseNoteItem => ({
  id: 'n1', slug: 'rehber-turlari', title: 'Sayfa turları', summary: 'Her ekranda kısa tur.', kind: 'NEW', kindLabel: 'Yeni', scope: 'PANEL', scopeLabel: 'Panel',
  moduleKey: null, moduleLabel: null, permission: null, breaking: false, effectiveAt: null, publishedAt: '2026-12-10T09:00:00Z', relevant: true, tryPath: '/panel/rehberler', read: false, ...over,
});
const noteList = (items: ReleaseNoteItem[]): ReleaseNoteList => ({ items, totals: { all: items.length, unread: items.filter((n) => !n.read).length, api: 0 }, modules: [] });

const progress = (over: Partial<GuideProgressList> = {}): GuideProgressList => ({ suggestionsOff: false, items: [], done: 0, ...over });

describe('komut paleti', () => {
  it('Ctrl+K ile açılır; sayfa ve kayıt bulur, Enter ile gider', async () => {
    const user = userEvent.setup();
    renderApp('/panel/kisiler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /search': (req: FakeRequest) => ({
          q: req.query.get('q'),
          total: 1,
          groups: [{ type: 'person', label: 'Kişiler', items: [{ type: 'person', id: 'm-9', title: 'Elif Demir', subtitle: 'Kadıköy', link: '/panel/kisiler/m-9' }] }],
        }),
      },
    });
    await screen.findByRole('heading', { name: 'Kişiler', level: 1 });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Komut paleti' });
    const input = within(dialog).getByRole('combobox', { name: 'Komut paletinde ara' });
    // Kabuk: boş aramada az önce açılan sayfa (Kişiler) "Son açılanlar"da gelir.
    expect(within(dialog).getByText('Son açılanlar')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('option')[0]).toHaveTextContent('Kişiler');

    await user.type(input, 'puan');
    expect(within(dialog).getAllByRole('option')[0]).toHaveTextContent('Puantaj');

    await user.clear(input);
    await user.type(input, 'elif');
    const hit = await within(dialog).findByRole('option', { name: /Elif Demir/ });
    expect(hit).toBeInTheDocument();
    // Sayfa eşleşmesi yok, ilk satır kayıttır.
    await user.keyboard('{Enter}');
    await waitFor(() => expect(loc()).toHaveTextContent('/panel/kisiler/m-9'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Komut paleti' })).not.toBeInTheDocument());
  });

  it('üst çubuktaki arama düğmesi de açar; tek harfte kayıt aranmaz', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    await user.click(await screen.findByRole('button', { name: 'Ara (Ctrl+K)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Komut paleti' });
    await user.type(within(dialog).getByRole('combobox'), 'e');
    expect(within(dialog).getByText('Kayıt araması için en az iki harf yazın.')).toBeInTheDocument();
    expect(api.find('GET', '/search')).toHaveLength(0);
  });
});

describe('sayfa turu', () => {
  it('öneri kutusundan başlar; Geri, İleri ve Sonra hatırlat ilerlemeyi kaydeder', async () => {
    const user = userEvent.setup();
    const puts: FakeRequest[] = [];
    renderApp('/panel/kisiler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /guides/progress': progress(),
        'PUT /guides/progress/kisiler': (req: FakeRequest) => {
          puts.push(req);
          return progress({ items: [{ guideKey: 'kisiler', status: req.body.status, step: req.body.step ?? 0, remindAt: null, completedAt: null, updatedAt: '', suggest: false }] });
        },
      },
    });
    const box = await screen.findByRole('region', { name: 'Rehber önerisi' });
    await user.click(within(box).getByRole('button', { name: 'Turu başlat' }));
    const balloon = await screen.findByRole('dialog', { name: 'Kişiler' });
    expect(within(balloon).getByText(/Adım 1 \/ 3/)).toBeInTheDocument();
    expect(within(balloon).getByRole('button', { name: 'Geri' })).toBeDisabled();

    await user.click(within(balloon).getByRole('button', { name: 'İleri' }));
    const second = await screen.findByRole('dialog', { name: 'Davet edin' });
    expect(within(second).getByText(/Adım 2 \/ 3/)).toBeInTheDocument();
    await user.click(within(second).getByRole('button', { name: 'Geri' }));
    const back = await screen.findByRole('dialog', { name: 'Kişiler' });
    expect(within(back).getByText(/Adım 1 \/ 3/)).toBeInTheDocument();

    await user.click(within(back).getByRole('button', { name: 'Sonra hatırlat' }));
    await waitFor(() => expect(puts.at(-1)?.body).toEqual({ status: 'SNOOZED', step: 0, remindDays: 1 }));
    expect(puts.map((p) => p.body.status)).toEqual(['STARTED', 'STARTED', 'STARTED', 'SNOOZED']);
    expect(screen.queryByRole('dialog', { name: 'Kişiler' })).not.toBeInTheDocument();
  });

  it('"Bir daha gösterme" öneriyi kapatır ve kaydeder', async () => {
    const user = userEvent.setup();
    const puts: FakeRequest[] = [];
    renderApp('/panel/kisiler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /guides/progress': progress(),
        'PUT /guides/progress/kisiler': (req: FakeRequest) => {
          puts.push(req);
          return progress();
        },
        // Öteki sayfalarda da önerilmez.
        'PUT /guides/progress/*': (req: FakeRequest) => {
          puts.push(req);
          return progress({ suggestionsOff: true });
        },
      },
    });
    const box = await screen.findByRole('region', { name: 'Rehber önerisi' });
    await user.click(within(box).getByRole('button', { name: 'Bir daha gösterme' }));
    await waitFor(() => expect(puts).toHaveLength(2));
    await waitFor(() => expect(puts[0]?.body).toEqual({ status: 'DISMISSED' }));
    expect(screen.queryByRole('region', { name: 'Rehber önerisi' })).not.toBeInTheDocument();
  });

  it('yardım menüsünden sayfanın turu başlar', async () => {
    const user = userEvent.setup();
    renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /guides/progress': progress({ suggestionsOff: true }), 'PUT /guides/progress/kisiler': progress() } });
    await screen.findByRole('heading', { name: 'Kişiler', level: 1 });
    expect(screen.queryByRole('region', { name: 'Rehber önerisi' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yardım menüsü' }));
    await user.click(await screen.findByRole('menuitem', { name: /Bu sayfanın turu/ }));
    expect(await screen.findByRole('dialog', { name: 'Kişiler' })).toBeInTheDocument();
  });
});

describe('rehberler sayfası', () => {
  it('turları durumlarıyla listeler; yarım turu kaldığı adımdan sürdürür', async () => {
    const user = userEvent.setup();
    renderApp('/panel/rehberler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /guides/progress': progress({ done: 1, items: [
          { guideKey: 'kabuk', status: 'DONE', step: 3, remindAt: null, completedAt: '2026-12-10T09:00:00Z', updatedAt: '', suggest: false },
          { guideKey: 'kisiler', status: 'STARTED', step: 1, remindAt: null, completedAt: null, updatedAt: '', suggest: false },
        ] }),
        'PUT /guides/progress/kisiler': progress(),
      },
    });
    expect(await screen.findByRole('heading', { name: 'Rehberler', level: 1 })).toBeInTheDocument();
    // Tur adı "Yarıda kalan rehberler" listesinde de geçer: satır, Personel bölümünün tablosundan alınır.
    const table = await screen.findByRole('table', { name: 'Personel turları' });
    expect(within(await screen.findByRole('list', { name: 'Yarıda kalan rehberler' })).getByText('Kişiler ve davet')).toBeInTheDocument();
    const row = within(table).getByText('Kişiler ve davet').closest('tr')!;
    const resume = within(row).getByRole('button', { name: 'Kişiler ve davet turunu başlat' });
    expect(resume).toHaveTextContent('Devam et');
    expect(within(row).getByText('Yarıda kaldı (2/3)')).toBeInTheDocument();
    await user.click(resume);
    await waitFor(() => expect(loc()).toHaveTextContent('/panel/kisiler'));
    const balloon = await screen.findByRole('dialog', { name: 'Davet edin' });
    expect(within(balloon).getByText(/Adım 2 \/ 3/)).toBeInTheDocument();
  });
});

describe('yenilikler', () => {
  it('liste okunmamışı gösterir, süzgeç adrese yazılır, tümü okundu sayılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/yenilikler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /release-notes': noteList([note(), note({ id: 'n2', slug: 'api-alan', title: 'API alanı', scope: 'API', scopeLabel: 'API', kind: 'IMPROVEMENT', kindLabel: 'İyileştirme', read: true, relevant: false, tryPath: null })]),
        'GET /release-notes/unread-count': { unread: 1, unreadRelevant: 1 },
        'POST /release-notes/read-all': { unread: 0, unreadRelevant: 0 },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Yenilikler', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('Sayfa turları')).toBeInTheDocument();
    expect(screen.getByText('API alanı')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'İyileştirme' }));
    await waitFor(() => expect(loc()).toHaveAttribute('data-search', '?tur=IMPROVEMENT'));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/release-notes' && c.query.get('kind') === 'IMPROVEMENT')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Tümünü okundu say' }));
    await waitFor(() => expect(api.find('POST', '/release-notes/read-all')).toHaveLength(1));
  });

  it('ayrıntı açılınca okundu sayılır; zorunlu değişikliğin tarihi yazılır', async () => {
    const detail: ReleaseNoteDetail = {
      ...note({ breaking: true, effectiveAt: '2027-01-15T09:00:00Z', scope: 'API', scopeLabel: 'API' }),
      body: 'Giriş paragrafı.\n\n- birinci madde\n- ikinci madde',
      newer: null,
      older: { slug: 'durum-akisi', title: 'Durum akışı' },
    };
    const { api } = renderApp('/panel/yenilikler/rehber-turlari', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /release-notes/rehber-turlari': detail, 'POST /release-notes/n1/read': { unread: 0, unreadRelevant: 0 } },
    });
    expect(await screen.findByRole('heading', { name: 'Sayfa turları', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('birinci madde')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/15 Ocak 2027 tarihinde yürürlüğe girer/);
    expect(screen.getByRole('link', { name: /Durum akışı/ })).toHaveAttribute('href', '/panel/yenilikler/durum-akisi');
    await waitFor(() => expect(api.find('POST', '/release-notes/n1/read')).toHaveLength(1));
  });
});

describe('API sayfasında yenilikler sekmesi', () => {
  it('yalnızca API kapsamındaki notları ve yaklaşan uyumsuz değişikliği gösterir', async () => {
    const a = ownerAccess();
    const access = { ...a, permissions: { ...a.permissions, API_MANAGE: 'ACCOUNT' as const } };
    const { api } = renderApp('/panel/ayarlar/api?sekme=yenilikler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /release-notes': noteList([note({ id: 'n3', slug: 'tutar-kurus', title: 'Tutar alanı kuruş oluyor', scope: 'API', scopeLabel: 'API', breaking: true, effectiveAt: '2099-01-15T09:00:00Z' })]),
      },
    });
    expect(await screen.findByText('Tutar alanı kuruş oluyor')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/Yaklaşan uyumsuz değişiklik: Tutar alanı kuruş oluyor \(15 Ocak 2099\)/);
    expect(api.calls.find((c) => c.path === '/release-notes')!.query.get('scope')).toBe('API');
    expect(screen.getByRole('link', { name: 'Bütün yenilikler' })).toHaveAttribute('href', '/panel/yenilikler?kapsam=API');
  });
});

describe('durum akışı', () => {
  const list = (over: Partial<ActivityList> = {}): ActivityList => ({
    items: [
      { id: 'a1', at: '2026-12-11T09:00:00Z', action: 'LEAVE_APPROVED', label: 'İzin onaylandı', category: 'leave', categoryLabel: 'İzin', actorName: 'Ayşe Yılmaz', actorUserId: 'u1', mine: true, branchName: 'Kadıköy', subject: 'Ece Kaya', entityType: 'LeaveRequest' },
    ],
    nextBefore: '2026-12-11T09:00:00Z',
    categories: [{ key: 'leave', label: 'İzin' }, { key: 'shift', label: 'Vardiya' }],
    scanned: 1,
    ...over,
  });

  it('işlemleri listeler, daha eskileri yükler, süzgeci adrese yazar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/akis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /overview/activity': (req: FakeRequest) =>
          req.query.get('before')
            ? list({ items: [{ ...list().items[0]!, id: 'a0', label: 'Vardiya yayınlandı', category: 'shift', categoryLabel: 'Vardiya', subject: null }], nextBefore: null })
            : list(),
      },
    });
    expect(await screen.findByRole('heading', { name: 'Durum akışı', level: 1 })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Durum akışı' });
    expect(within(table).getByText('İzin onaylandı')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Daha eskileri yükle' }));
    expect(await within(table).findByText('Vardiya yayınlandı')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Daha eskileri yükle' })).not.toBeInTheDocument();
    const first = api.find('GET', '/overview/activity')[0]!;
    expect(first.query.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(first.query.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('pano dönem görünümü', () => {
  const period = (preset: PanoPeriod['period']['preset']): PanoPeriod => ({
    period: { preset, label: preset === 'lastWeek' ? 'Geçen hafta' : 'Bugün', from: '2026-12-07', to: '2026-12-13', days: 7, previous: { from: '2026-11-30', to: '2026-12-06', days: 7 }, includesToday: false },
    timeZone: 'Europe/Istanbul',
    asOf: '2026-12-16T10:00:00Z',
    sameTimeCompared: false,
    sales: {
      total: { net: 700_000, previousNet: 500_000, changePct: 40, receipts: 70, avgBasket: 10_000 },
      branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: 'b', businessName: 'Yılmaz Kafe', net: 700_000, receipts: 70, avgBasket: 10_000, previousNet: 500_000, changePct: 40 }],
      daily: [
        { day: '2026-12-07', net: 100_000, previousDay: '2026-11-30', previousNet: 80_000 },
        { day: '2026-12-08', net: 120_000, previousDay: '2026-12-01', previousNet: 90_000 },
      ],
    },
    labor: null,
    trend: null,
  });

  it('panoda son satış ile kasa bağlantı hatasını ilgili şubede gösterir', async () => {
    const data = period('today');
    const first = data.sales!.branches[0];
    data.sales!.branches.push({ ...first, id: 'b2', name: 'Moda' });
    renderApp('/panel', {
      ...signedIn, routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /overview/period': data,
        'GET /overview/freshness': {
          asOf: data.asOf, counts: { ERROR: 1, STALE: 0 }, sources: [],
          branches: [{ branchId: 'b2', lastSaleAt: '2026-12-16T09:17:00Z', state: 'ERROR', late: true, openNow: true }],
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Şubelere göre satış' });
    const error = await within(table).findByText('Bağlantı hatası');
    expect(error.closest('tr')).toHaveTextContent(/Moda.*Son satış.*:17/);
    expect(within(table).getByText('Kadıköy').closest('tr')).not.toHaveTextContent('Bağlantı hatası');
  });

  it('satış yetkisi yoksa dönem yanıtında gelen şube cirosunu göstermez', async () => {
    const data = period('today');
    data.sales!.branches.push({ ...data.sales!.branches[0], id: 'b2', name: 'Moda' });
    const access = ownerAccess();
    delete access.permissions.SALES_VIEW;
    const { api } = renderApp('/panel', {
      ...signedIn, routes: { ...signedInRoutes(access), 'GET /overview/period': data },
    });
    await screen.findByText(/^Bugün: .*itibarıyla/);
    expect(screen.queryByRole('table', { name: 'Şubelere göre satış' })).toBeNull();
    expect(api.find('GET', '/overview/freshness')).toHaveLength(0);
  });

  it('panoda seçilen şubelerin son satış isteği bozulursa ciro tablosu kalır', async () => {
    const data = period('today');
    data.sales!.branches.push({ ...data.sales!.branches[0], id: 'b2', name: 'Moda' });
    const { api } = renderApp('/panel', {
      ...signedIn, routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /overview/period': data,
        'GET /overview/freshness': ({ query }: FakeRequest) => query.has('branchIds')
          ? reply(500, { message: 'Kesinti' }) : { asOf: data.asOf, counts: { ERROR: 0, STALE: 0 }, sources: [] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Şubelere göre satış' });
    await waitFor(() => expect(api.find('GET', '/overview/freshness').map(r => r.query.get('branchIds'))).toContain([BRANCH_ID, 'b2'].sort().join(',')));
    expect(within(table).getByText('Moda')).toBeVisible();
    expect(table).not.toHaveTextContent('Son satış');
  });

  it('hazır dönem seçilince adres ve sorgu değişir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/period': (req: FakeRequest) => period((req.query.get('preset') ?? 'today') as 'today') },
    });
    const section = await screen.findByRole('region', { name: 'Dönem görünümü' });
    await user.click(within(section).getByRole('button', { name: 'Geçen hafta' }));
    await waitFor(() => expect(loc()).toHaveAttribute('data-search', '?donem=lastWeek'));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/overview/period' && c.query.get('preset') === 'lastWeek')).toBe(true));
    expect(await within(section).findByText('Net satış · Geçen hafta')).toBeInTheDocument();
    expect(within(section).getAllByText('Günlere göre net satış').length).toBeGreaterThan(0);
  });

  it('özel aralık en fazla 92 gün; aşınca açık ileti çıkar', async () => {
    const user = userEvent.setup();
    renderApp('/panel?donem=custom&bas=2026-09-01&bit=2026-09-30', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /overview/period': period('custom') },
    });
    const section = await screen.findByRole('region', { name: 'Dönem görünümü' });
    await user.click(within(section).getByRole('button', { name: /^Özel aralık:/ }));
    const pop = await screen.findByRole('dialog', { name: 'Özel aralık' });
    expect(within(pop).getByText('En fazla 92 günlük aralık seçilebilir.')).toBeInTheDocument();
    expect(within(pop).getByRole('button', { name: 'Uygula' })).toBeInTheDocument();
    await user.click(within(pop).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Özel aralık' })).not.toBeInTheDocument());
  });
});

describe('panel içi bilinmeyen adres ve yardım', () => {
  it('kabuk içinde "Sayfa bulunamadı" gösterir', async () => {
    renderApp('/panel/boyle-bir-sayfa-yok', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    expect(await screen.findByRole('heading', { name: 'Sayfa bulunamadı' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Genel bakışa dön' })).toHaveAttribute('href', '/panel');
  });

  it('yardım sayfası soruları süzer', async () => {
    const user = userEvent.setup();
    renderApp('/panel/yardim', { ...signedIn, routes: signedInRoutes(ownerAccess()) });
    expect(await screen.findByRole('heading', { name: 'Yardım', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Bir kaydı sildim, geri alabilir miyim?')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Sık sorulanlarda ara' }), 'kasa');
    await waitFor(() => expect(screen.queryByText('Bir kaydı sildim, geri alabilir miyim?')).not.toBeInTheDocument());
  });
});
