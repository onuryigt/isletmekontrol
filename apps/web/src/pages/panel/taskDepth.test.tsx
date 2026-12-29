import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Task, TaskDay, TaskGeneralReport, TaskPoolItem, TaskRates, TaskSingleReport, TaskTemplate } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { spreadTimes } from './TaskRecurrences';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const ROLE_ID = '66666666-6666-4666-8666-666666666666';
const TEMPLATE_ID = '77777777-7777-4777-8777-777777777777';
const RULE_KEY = 'recurrence:88888888-8888-4888-8888-888888888888';

const task = (over: Partial<Task>): Task => ({
  id: 't1',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  assigneeId: null,
  assigneeName: null,
  title: 'Açılış kontrolü',
  description: null,
  checklist: [],
  dueAt: null,
  status: 'OPEN',
  completedAt: null,
  completedByName: null,
  createdAt: '2026-12-01T08:00:00Z',
  canManage: true,
  canComplete: true,
  photoRequired: false,
  photos: [],
  recurrenceId: null,
  occurrenceDate: null,
  recurrenceLabel: null,
  targetKind: 'TEAM',
  targetKindLabel: 'Ekip görevi',
  targetLabel: 'Şubedeki herkes',
  noteRequired: false,
  urgent: false,
  completionNote: null,
  review: null,
  reviewPending: false,
  canReview: false,
  ...over,
});

const rates = (over: Partial<TaskRates> = {}): TaskRates => ({
  total: 10,
  done: 8,
  open: 2,
  overdue: 1,
  onTime: 6,
  late: 2,
  completionRate: 80,
  onTimeRate: 75,
  reviewed: 4,
  reviewPending: 4,
  reviewRate: 50,
  averageRating: 4.3,
  photos: 5,
  ...over,
});

const day = (over: Partial<TaskDay> = {}): TaskDay => ({
  day: '2026-12-13',
  today: '2026-12-13',
  isToday: true,
  previousDay: '2026-12-12',
  nextDay: '2026-12-14',
  roles: [{ id: ROLE_ID, name: 'Barista' }],
  summary: { total: 3, done: 1, open: 2, overdue: 1, urgent: 1, carried: 1, reviewPending: 1, completionRate: 33.3, byKind: { TEAM: 1, PERSON: 1, ROLE: 1 } },
  tasks: [
    { ...task({ id: 'a', title: 'Kasa sayımı', urgent: true, dueAt: new Date(Date.now() - 3_600_000).toISOString(), reportKey: RULE_KEY, recurrenceLabel: 'Her gün' }), carried: false },
    { ...task({ id: 'b', title: 'Depo düzeni', targetKind: 'ROLE', targetKindLabel: 'Rol tabanlı', targetLabel: 'Barista' }), carried: true },
    {
      ...task({
        id: 'c',
        title: 'Vitrin',
        status: 'DONE',
        completedAt: '2026-12-13T09:00:00Z',
        completedByName: 'Can Demir',
        completionNote: 'Camlar silindi',
        onTime: true,
        reviewPending: true,
        canReview: true,
        targetKind: 'PERSON',
        targetKindLabel: 'Bireysel',
        targetLabel: 'Can Demir',
      }),
      carried: false,
    },
  ],
  ...over,
});

const general = (over: Partial<TaskGeneralReport> = {}): TaskGeneralReport => ({
  from: '2026-11-14',
  to: '2026-12-13',
  days: 30,
  branchId: null,
  timeZone: 'Europe/Istanbul',
  totals: { ...rates(), definitions: 2 },
  previous: { from: '2026-10-15', to: '2026-11-13', total: 8, done: 5, completionRate: 62.5, onTimeRate: 80, averageRating: 4 },
  people: [
    { membershipId: 'm-1', name: 'Ayşe Yılmaz', assigned: 4, assignedDone: 3, completed: 5, successRate: 75, onTime: 4, late: 1, onTimeRate: 80, share: 62.5, reviewed: 3, averageRating: 4.7, photos: 3 },
    { membershipId: 'm-2', name: 'Can Demir', assigned: 2, assignedDone: 2, completed: 3, successRate: 100, onTime: 2, late: 1, onTimeRate: 66.7, share: 37.5, reviewed: 1, averageRating: 3, photos: 2 },
  ],
  tasks: [
    { ...rates({ total: 7, done: 5, open: 2, completionRate: 71.4 }), key: RULE_KEY, title: 'Kapanış temizliği', typeLabel: 'Her gün', targetKind: 'TEAM', targetKindLabel: 'Ekip görevi', targetLabel: 'Şubedeki herkes', branchName: 'Kadıköy', archived: false, lastCompletedAt: '2026-12-12T20:00:00Z' },
    { ...rates({ total: 3, done: 3, open: 0, completionRate: 100 }), key: 'task:99999999-9999-4999-8999-999999999999', title: 'Vitrin', typeLabel: 'Tek seferlik', targetKind: 'PERSON', targetKindLabel: 'Bireysel', targetLabel: 'Can Demir', branchName: 'Kadıköy', archived: false, lastCompletedAt: null },
  ],
  branches: [{ ...rates(), branchId: BRANCH_ID, name: 'Kadıköy' }],
  reviewers: [{ membershipId: 'm-9', name: 'Deniz Kaya', count: 5, averageRating: 5, distribution: [0, 0, 0, 0, 5], sameScore: true }],
  ...over,
});

const single = (over: Partial<TaskSingleReport> = {}): TaskSingleReport => ({
  key: RULE_KEY,
  kind: 'recurrence',
  title: 'Kapanış temizliği',
  description: 'Her akşam kapanışta',
  typeLabel: 'Her gün',
  targetKind: 'TEAM',
  targetKindLabel: 'Ekip görevi',
  targetLabel: 'Şubedeki herkes',
  branchName: 'Kadıköy',
  archived: false,
  paused: false,
  photoRequired: true,
  noteRequired: false,
  urgent: false,
  from: null,
  to: null,
  timeZone: 'Europe/Istanbul',
  totals: { ...rates({ total: 3, done: 2, open: 1, overdue: 1, late: 1, completionRate: 66.7, reviewed: 1, reviewPending: 1 }), notDone: 1 },
  people: [{ membershipId: 'm-1', name: 'Ayşe Yılmaz', completed: 2, onTime: 1, late: 1, share: 100, averageRating: 4 }],
  days: [
    { day: '2026-12-11', total: 1, done: 1 },
    { day: '2026-12-12', total: 1, done: 1 },
    { day: '2026-12-13', total: 1, done: 0 },
  ],
  occurrences: [
    { id: 'o3', day: '2026-12-13', dueAt: '2026-12-13T19:00:00Z', status: 'OPEN', targetLabel: 'Şubedeki herkes', completedByName: null, completedAt: null, onTime: null, overdue: true, note: null, itemsDone: 0, itemsTotal: 2, itemNotes: [], photos: [], rating: null, reviewComment: null, reviewedByName: null, reviewedAt: null },
    { id: 'o2', day: '2026-12-12', dueAt: '2026-12-12T19:00:00Z', status: 'DONE', targetLabel: 'Şubedeki herkes', completedByName: 'Ayşe Yılmaz', completedAt: '2026-12-12T21:00:00Z', onTime: false, overdue: false, note: 'Geç kapandık', itemsDone: 2, itemsTotal: 2, itemNotes: [{ text: 'Yerleri sil', note: 'Deterjan bitti' }], photos: [], rating: null, reviewComment: null, reviewedByName: null, reviewedAt: null },
    { id: 'o1', day: '2026-12-11', dueAt: '2026-12-11T19:00:00Z', status: 'DONE', targetLabel: 'Şubedeki herkes', completedByName: 'Ayşe Yılmaz', completedAt: '2026-12-11T18:30:00Z', onTime: true, overdue: false, note: null, itemsDone: 2, itemsTotal: 2, itemNotes: [], photos: [], rating: 4, reviewComment: 'Eline sağlık', reviewedByName: 'Deniz Kaya', reviewedAt: '2026-12-12T08:00:00Z' },
  ],
  occurrencesTruncated: false,
  ...over,
});

const template = (over: Partial<TaskTemplate> = {}): TaskTemplate => ({
  id: TEMPLATE_ID,
  name: 'Açılış',
  description: 'Sabah açılış kontrolü',
  items: [
    { text: 'Kasayı aç', photoRequired: false },
    { text: 'Vitrini kontrol et', photoRequired: true },
  ],
  itemCount: 2,
  photoItemCount: 1,
  photoRequired: false,
  noteRequired: true,
  archived: false,
  archivedAt: null,
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-02T08:00:00Z',
  usedByTasks: 3,
  usedByRecurrences: 1,
  ...over,
});

const poolItem = (over: Partial<TaskPoolItem> = {}): TaskPoolItem => ({
  id: 'p1',
  text: 'Yerleri sil',
  category: 'Kapanış',
  photoRequired: false,
  archived: false,
  archivedAt: null,
  createdAt: '2026-12-01T08:00:00Z',
  ...over,
});

const base = () => ({ ...signedInRoutes(ownerAccess()), 'GET /tasks': [] as Task[], 'GET /tasks/review-queue': { summary: { pending: 0, late: 0, reviewed7: 0, averageRating30: null, lateAfterHours: 48 }, tasks: [] } });

describe('Günün görevleri', () => {
  it('günün özetini ve görevleri gösterir; tür ve rol süzgeci adrese ve isteğe yansır', async () => {
    const { api } = renderApp('/panel/gorevler/bugun', { ...signedIn, routes: { ...base(), 'GET /tasks/day': day() } });
    expect(await screen.findByRole('region', { name: 'Toplam görev' })).toHaveTextContent('3');
    expect(screen.getByRole('region', { name: 'Toplam görev' })).toHaveTextContent('1 ekip · 1 bireysel · 1 rol');
    expect(screen.getByRole('region', { name: 'Açık' })).toHaveTextContent('1 gecikti');
    expect(screen.getByRole('region', { name: 'Değerlendirme bekleyen' })).toHaveTextContent('1');
    const table = screen.getByRole('table', { name: 'Günün görevleri' });
    const urgent = within(table).getByTestId('gun-gorev-a');
    expect(urgent).toHaveTextContent('Acil');
    expect(urgent).toHaveTextContent('Gecikti');
    expect(within(table).getByTestId('gun-gorev-b')).toHaveTextContent('Önceki günden devretti');
    expect(within(table).getByTestId('gun-gorev-c')).toHaveTextContent('Açıklama: Camlar silindi');
    expect(within(urgent).getByRole('link', { name: 'Kasa sayımı geçmişi' })).toHaveAttribute('href', `/panel/gorevler/rapor/gorev?key=${encodeURIComponent(RULE_KEY)}`);

    fireEvent.click(screen.getByRole('button', { name: 'Rol tabanlı' }));
    await waitFor(() => expect(api.find('GET', '/tasks/day').some((c) => c.query.get('targetKind') === 'ROLE')).toBe(true));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?tur=ROLE');

    fireEvent.click(screen.getByRole('button', { name: 'Önceki gün' }));
    await waitFor(() => expect(api.find('GET', '/tasks/day').some((c) => c.query.get('day') === '2026-12-12' && c.query.get('targetKind') === 'ROLE')).toBe(true));
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain('gun=2026-12-12');

    fireEvent.click(screen.getByRole('button', { name: 'Süzgeçleri temizle' }));
    await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-search')).toBe('?gun=2026-12-12'));
  });

  it('adresteki rol süzgecini isteğe taşır; boş günde açıklayıcı boş durum gösterir', async () => {
    const empty = day({ tasks: [], summary: { total: 0, done: 0, open: 0, overdue: 0, urgent: 0, carried: 0, reviewPending: 0, completionRate: 0, byKind: { TEAM: 0, PERSON: 0, ROLE: 0 } } });
    const { api } = renderApp(`/panel/gorevler/bugun?rol=${ROLE_ID}`, { ...signedIn, routes: { ...base(), 'GET /tasks/day': empty } });
    expect(await screen.findByText('Bu süzgeçlere uyan görev yok')).toBeInTheDocument();
    expect(api.find('GET', '/tasks/day')[0].query.get('roleId')).toBe(ROLE_ID);
    expect(screen.getByRole('link', { name: 'Görevlere git' })).toHaveAttribute('href', '/panel/gorevler');
  });

  it('tamamlanan görev buradan değerlendirilir', async () => {
    const { api } = renderApp('/panel/gorevler/bugun', {
      ...signedIn,
      routes: { ...base(), 'GET /tasks/day': day(), 'POST /tasks/c/review': task({ id: 'c' }) },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Vitrin değerlendir' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Camlar silindi');
    fireEvent.click(within(dialog).getByRole('radio', { name: '4 puan' }));
    fireEvent.change(within(dialog).getByLabelText('Yorum'), { target: { value: 'Temiz iş' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/tasks/c/review')).toHaveLength(1));
    expect(api.find('POST', '/tasks/c/review')[0].body).toEqual({ rating: 4, comment: 'Temiz iş' });
  });

  it('görev yetkisi olmayan kişi sayfaya giremez', async () => {
    renderApp('/panel/gorevler/bugun', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /tasks/day': day() } });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('/panel/gorevler/bugun'));
    expect(screen.queryByRole('table', { name: 'Günün görevleri' })).not.toBeInTheDocument();
  });
});

describe('Görev raporu', () => {
  it('toplamları önceki dönemle, kişileri başarı ve zamanında oranıyla gösterir', async () => {
    const { api } = renderApp('/panel/gorevler/rapor?from=2026-11-14&to=2026-12-13', { ...signedIn, routes: { ...base(), 'GET /task-reports/general': general() } });
    const done = await screen.findByRole('region', { name: 'Tamamlanma' });
    expect(done).toHaveTextContent('%80');
    expect(done).toHaveTextContent('+17,5 puan');
    expect(done).toHaveTextContent('önceki 30 güne göre');
    expect(screen.getByRole('region', { name: 'Zamanında' })).toHaveTextContent('-5 puan');
    expect(screen.getByRole('region', { name: 'Ortalama puan' })).toHaveTextContent('4,3 / 5');
    expect(api.find('GET', '/task-reports/general')[0].query.get('from')).toBe('2026-11-14');

    const people = screen.getByRole('table', { name: 'Kişi bazında görev raporu' });
    const rows = within(people).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Ayşe Yılmaz');
    expect(rows[1]).toHaveTextContent('%75');
    expect(rows[1]).toHaveTextContent('4,7 / 5 (3)');
    expect(rows[3]).toHaveTextContent('Toplam');
    // Başlığa tıklayınca sıralama değişir: ada göre A'dan Z'ye, yine tıklayınca tersine.
    fireEvent.click(within(people).getByText('Kişi'));
    fireEvent.click(within(people).getByText('Kişi'));
    expect(within(screen.getByRole('table', { name: 'Kişi bazında görev raporu' })).getAllByRole('row')[1]).toHaveTextContent('Can Demir');

    fireEvent.change(screen.getByLabelText('Kişi ara'), { target: { value: 'can' } });
    expect(within(screen.getByRole('table', { name: 'Kişi bazında görev raporu' })).queryByText('Ayşe Yılmaz')).not.toBeInTheDocument();
  });

  it('görev tablosundan tek görev raporuna iner; değerlendirenlerde aynı puan uyarısı çıkar', async () => {
    renderApp('/panel/gorevler/rapor?tablo=degerlendirenler', { ...signedIn, routes: { ...base(), 'GET /task-reports/general': general(), 'GET /task-reports/single': single() } });
    const reviewers = await screen.findByRole('table', { name: 'Değerlendirenler' });
    expect(reviewers).toHaveTextContent('hep aynı puan');
    expect(screen.getByText(/en az beş değerlendirmenin tamamına aynı puanı/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Görevler (2)' }));
    const tasks = await screen.findByRole('table', { name: 'Görev bazında rapor' });
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?tablo=gorevler');
    // En düşük tamamlanma üstte.
    expect(within(tasks).getAllByRole('row')[1]).toHaveTextContent('Kapanış temizliği');
    fireEvent.click(within(tasks).getByText('Kapanış temizliği'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/gorevler/rapor/gorev'));
    expect(screen.getByTestId('location').getAttribute('data-search')).toContain(`key=${encodeURIComponent(RULE_KEY)}`);
    expect(await screen.findByRole('heading', { name: 'Kapanış temizliği' })).toBeInTheDocument();
  });

  it('hazır aralık adresi günceller; seçili tablo Excel ve CSV olarak iner', async () => {
    const { api } = renderApp('/panel/gorevler/rapor?tablo=subeler', { ...signedIn, routes: { ...base(), 'GET /task-reports/general': general(), 'GET /task-reports/general/export': { ok: true } } });
    await screen.findByRole('table', { name: 'Şube bazında görev raporu' });
    fireEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
    await waitFor(() => expect(api.find('GET', '/task-reports/general/export')).toHaveLength(1));
    const q = api.find('GET', '/task-reports/general/export')[0].query;
    expect([q.get('table'), q.get('format')]).toEqual(['branches', 'xlsx']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'CSV indir' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/task-reports/general/export')).toHaveLength(2));
    expect(api.find('GET', '/task-reports/general/export')[1].query.get('format')).toBe('csv');

    fireEvent.click(screen.getByRole('button', { name: 'Bu ay' }));
    await waitFor(() => expect(screen.getByTestId('location').getAttribute('data-search')).toMatch(/from=\d{4}-\d{2}-01/));
  });

  it('aralıkta görev yoksa boş durum; başlangıç bitişten sonraysa uyarı gösterir', async () => {
    const none = general({ totals: { ...rates({ total: 0, done: 0, open: 0, overdue: 0, onTimeRate: null, averageRating: null, completionRate: 0, reviewed: 0, reviewPending: 0 }), definitions: 0 }, previous: null, people: [], tasks: [], branches: [], reviewers: [] });
    const { api } = renderApp('/panel/gorevler/rapor', { ...signedIn, routes: { ...base(), 'GET /task-reports/general': none } });
    expect(await screen.findByText('Bu aralıkta görev yok')).toBeInTheDocument();
    const before = api.find('GET', '/task-reports/general').length;
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2030-01-01' } });
    expect(await screen.findByText('Başlangıç tarihi bitiş tarihinden sonra olamaz.')).toBeInTheDocument();
    expect(api.find('GET', '/task-reports/general')).toHaveLength(before);
  });
});

describe('Tek görev raporu', () => {
  it('geçmişi kim, ne zaman, not ve puanla gösterir; duruma göre süzer ve dışa aktarır', async () => {
    const { api } = renderApp(`/panel/gorevler/rapor/gorev?key=${encodeURIComponent(RULE_KEY)}`, {
      ...signedIn,
      routes: { ...base(), 'GET /task-reports/single': single(), 'GET /task-reports/single/export': { ok: true } },
    });
    expect(await screen.findByRole('heading', { name: 'Kapanış temizliği' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Yapılmadı' })).toHaveTextContent('1 gecikti');
    expect(screen.getByRole('region', { name: 'Yapıldı' })).toHaveTextContent('%67 tamamlanma');
    const history = screen.getByRole('table', { name: 'Görev geçmişi' });
    expect(within(history).getByTestId('gecmis-o3')).toHaveTextContent('Yapılmadı');
    const late = within(history).getByTestId('gecmis-o2');
    expect(late).toHaveTextContent('Geç yapıldı');
    expect(late).toHaveTextContent('Geç kapandık');
    expect(late).toHaveTextContent('Yerleri sil: Deterjan bitti');
    expect(late).toHaveTextContent('puanlanmadı');
    const scored = within(history).getByTestId('gecmis-o1');
    expect(within(scored).getByRole('img', { name: '5 üzerinden 4 puan' })).toBeInTheDocument();
    expect(scored).toHaveTextContent('Eline sağlık');
    expect(screen.getByRole('table', { name: 'Kişi bazında tamamlama' })).toHaveTextContent('Ayşe Yılmaz');

    fireEvent.click(screen.getByRole('button', { name: 'Yapılmayan' }));
    expect(screen.queryByTestId('gecmis-o1')).not.toBeInTheDocument();
    expect(screen.getByTestId('gecmis-o3')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Geçmiş (1)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
    await waitFor(() => expect(api.find('GET', '/task-reports/single/export')).toHaveLength(1));
    expect(api.find('GET', '/task-reports/single/export')[0].query.get('key')).toBe(RULE_KEY);

    fireEvent.click(screen.getByRole('button', { name: 'Son 30 gün' }));
    await waitFor(() => expect(api.find('GET', '/task-reports/single').some((c) => !!c.query.get('from') && !!c.query.get('to'))).toBe(true));
  });

  it('görev anahtarı yoksa rapora yönlendiren boş durum gösterir, istek atmaz', async () => {
    const { api } = renderApp('/panel/gorevler/rapor/gorev?key=bozuk', { ...signedIn, routes: { ...base(), 'GET /task-reports/single': single() } });
    expect(await screen.findByText('Görev seçilmedi')).toBeInTheDocument();
    expect(api.find('GET', '/task-reports/single')).toHaveLength(0);
  });
});

describe('Şablonlar ve madde havuzu', () => {
  it('şablonları listeler, arar; yeni şablonu maddeleri ve bayraklarıyla kaydeder', async () => {
    const { api } = renderApp('/panel/gorevler/sablonlar', {
      ...signedIn,
      routes: { ...base(), 'GET /task-templates': [template()], 'GET /task-pool-items': [poolItem()], 'POST /task-templates': template({ id: 'yeni' }) },
    });
    const table = await screen.findByRole('table', { name: 'Şablonlar' });
    expect(table).toHaveTextContent('Kasayı aç · Vitrini kontrol et');
    expect(table).toHaveTextContent('3 görev · 1 tekrarlı');
    expect(within(table).getByRole('link', { name: 'Açılış şablonuyla görev aç' })).toHaveAttribute('href', `/panel/gorevler?sablon=${TEMPLATE_ID}`);
    expect(screen.getByRole('tab', { name: 'Madde havuzu (1)' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Şablon ara'), { target: { value: 'yok böyle' } });
    expect(screen.getByText('Aramaya uyan şablon yok')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Şablon ara'), { target: { value: '' } });

    fireEvent.click(screen.getByRole('button', { name: 'Şablon ekle' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Şablon adı/), { target: { value: 'Kapanış' } });
    fireEvent.change(within(dialog).getByLabelText('Kontrol listesi'), { target: { value: 'Kasayı say\nIşıkları kapat' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Işıkları kapat fotoğraf istenmiyor' }));
    fireEvent.click(within(dialog).getByLabelText('Tamamlarken açıklama iste'));
    fireEvent.click(save);
    await waitFor(() => expect(api.find('POST', '/task-templates')).toHaveLength(1));
    expect(api.find('POST', '/task-templates')[0].body).toEqual({
      name: 'Kapanış',
      items: [
        { text: 'Kasayı say', photoRequired: false },
        { text: 'Işıkları kapat', photoRequired: true },
      ],
      photoRequired: false,
      noteRequired: true,
    });
  });

  it('şablon onayla arşive alınır; arşivden geri alınır', async () => {
    const { api } = renderApp('/panel/gorevler/sablonlar', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /task-templates': (req: FakeRequest) => (req.query.get('archived') === 'true' ? [template({ id: 'eski', name: 'Eski liste', archived: true })] : [template()]),
        'GET /task-pool-items': [],
        [`POST /task-templates/${TEMPLATE_ID}/archive`]: template({ archived: true }),
        'POST /task-templates/eski/restore': template({ id: 'eski' }),
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Açılış arşivle' }));
    const confirm = await screen.findByRole('dialog');
    expect(confirm).toHaveTextContent('Şablon arşive alınsın mı?');
    expect(api.find('POST', `/task-templates/${TEMPLATE_ID}/archive`)).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Arşive al' }));
    await waitFor(() => expect(api.find('POST', `/task-templates/${TEMPLATE_ID}/archive`)).toHaveLength(1));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Arşiv' }));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?arsiv=1');
    fireEvent.click(await screen.findByRole('button', { name: 'Eski liste geri al' }));
    await waitFor(() => expect(api.find('POST', '/task-templates/eski/restore')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'Şablon ekle' })).not.toBeInTheDocument();
  });

  it('havuza toplu madde ekler, kategoriye göre süzer, onayla arşive alır', async () => {
    const { api } = renderApp('/panel/gorevler/sablonlar?sekme=havuz', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /task-templates': [],
        'GET /task-pool-items': [poolItem(), poolItem({ id: 'p2', text: 'Fırını kontrol et', category: null, photoRequired: true })],
        'POST /task-pool-items': { created: [], skipped: 0 },
        'POST /task-pool-items/p1/archive': poolItem({ archived: true }),
      },
    });
    const table = await screen.findByRole('table', { name: 'Madde havuzu' });
    expect(table).toHaveTextContent('2 madde');
    expect(table).toHaveTextContent('1 fotoğraf ister');
    fireEvent.click(within(screen.getByRole('group', { name: 'Kategori süzgeci' })).getByRole('button', { name: 'Kategorisiz' }));
    expect(within(screen.getByRole('table', { name: 'Madde havuzu' })).queryByText('Yerleri sil')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Kategori süzgeci' })).getByRole('button', { name: 'Hepsi' }));

    fireEvent.click(screen.getByRole('button', { name: 'Madde ekle' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Maddeler'), { target: { value: 'Çöpleri çıkar\n\n  Kasayı kilitle  ' } });
    expect(dialog).toHaveTextContent('2 madde eklenecek');
    fireEvent.change(within(dialog).getByLabelText('Kategori'), { target: { value: 'Kapanış' } });
    fireEvent.click(within(dialog).getByLabelText('Bu maddeler fotoğraf istesin'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/task-pool-items')).toHaveLength(1));
    expect(api.find('POST', '/task-pool-items')[0].body).toEqual({ texts: ['Çöpleri çıkar', 'Kasayı kilitle'], category: 'Kapanış', photoRequired: true });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Yerleri sil arşivle' }));
    const confirm = await screen.findByRole('dialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Arşive al' }));
    await waitFor(() => expect(api.find('POST', '/task-pool-items/p1/archive')).toHaveLength(1));
  });
});

describe('Görevler ekranı: 43. aşama', () => {
  it('"Yeni acil görev" kısayolu acil görevi kaydeder ve hemen bildirir', async () => {
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: { ...base(), 'GET /tasks/roles': [], [`GET /branches/${BRANCH_ID}/staff`]: [], 'POST /tasks/urgent': [task({ id: 'u', urgent: true })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Yeni acil görev' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Acil görev: hedefteki herkese hemen bildir')).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText(/Başlık/), { target: { value: 'Su kaçağı' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve bildir' }));
    await waitFor(() => expect(api.find('POST', '/tasks/urgent')).toHaveLength(1));
    expect(api.find('POST', '/tasks/urgent')[0].body).toMatchObject({ branchId: BRANCH_ID, title: 'Su kaçağı', urgent: true });
    expect(api.find('POST', '/tasks')).toHaveLength(0);
  });

  it('şablon bağlantısı görev formunu şablonla açar ve şablon kimliğini gönderir', async () => {
    const { api } = renderApp(`/panel/gorevler?sablon=${TEMPLATE_ID}`, {
      ...signedIn,
      routes: { ...base(), 'GET /tasks/roles': [], [`GET /branches/${BRANCH_ID}/staff`]: [], 'GET /task-templates': [template()], 'GET /task-pool-items': [], 'POST /tasks': [task({ id: 'n' })] },
    });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Kontrol listesi')).toHaveValue('Kasayı aç\nVitrini kontrol et');
    expect(within(dialog).getByLabelText('Tamamlarken açıklama iste')).toBeChecked();
    expect(dialog).toHaveTextContent('"Açılış" şablonu uygulandı');
    fireEvent.change(within(dialog).getByLabelText(/Başlık/), { target: { value: 'Pazartesi açılışı' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/tasks')).toHaveLength(1));
    expect(api.find('POST', '/tasks')[0].body).toMatchObject({
      title: 'Pazartesi açılışı',
      templateId: TEMPLATE_ID,
      noteRequired: true,
      checklist: [
        { text: 'Kasayı aç', photoRequired: false },
        { text: 'Vitrini kontrol et', photoRequired: true },
      ],
    });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveAttribute('data-search', ''));
  });

  it('değerlendirme bekleyenler sırası: özet, bekleme süresi ve değerlendirme', async () => {
    const waiting = task({ id: 'w', title: 'Vitrin', status: 'DONE', completedAt: '2026-12-10T09:00:00Z', completedByName: 'Can Demir', reviewPending: true, canReview: true, waitingHours: 60 });
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: {
        ...base(),
        'GET /tasks/review-queue': { summary: { pending: 1, late: 1, reviewed7: 3, averageRating30: 4.2, lateAfterHours: 48 }, tasks: [waiting] },
        'POST /tasks/w/review': waiting,
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Değerlendirme bekleyen (1)' }));
    expect(await screen.findByRole('region', { name: 'Geciken değerlendirme' })).toHaveTextContent('1');
    const table = screen.getByRole('table', { name: 'Değerlendirme bekleyen görevler' });
    expect(table).toHaveTextContent('Can Demir');
    fireEvent.click(within(table).getByRole('button', { name: 'Vitrin değerlendir' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Kaydet' });
    fireEvent.click(within(dialog).getByRole('radio', { name: '5 puan' }));
    fireEvent.click(save);
    await waitFor(() => expect(api.find('POST', '/tasks/w/review')).toHaveLength(1));
    expect(api.find('POST', '/tasks/w/review')[0].body).toEqual({ rating: 5 });
  });

  it('geciken açık görev için hatırlatma gönderir', async () => {
    const late = task({ id: 'g', title: 'Depo sayımı', dueAt: new Date(Date.now() - 5 * 3_600_000).toISOString(), assigneeId: 'm-1', assigneeName: 'Ayşe Yılmaz', targetKind: 'PERSON' });
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: { ...base(), 'GET /tasks': [late], 'POST /tasks/g/remind': late } });
    fireEvent.click(await screen.findByRole('button', { name: 'Depo sayımı hatırlat' }));
    await waitFor(() => expect(api.find('POST', '/tasks/g/remind')).toHaveLength(1));
  });

  it('günlük çoklu saatleri ilk ve son saat arasına eşit dağıtır', () => {
    expect(spreadTimes(1, '09:00', '21:00')).toEqual(['09:00']);
    expect(spreadTimes(3, '09:00', '21:00')).toEqual(['09:00', '15:00', '21:00']);
    expect(spreadTimes(4, '08:00', '20:00')).toEqual(['08:00', '12:00', '16:00', '20:00']);
    expect(new Set(spreadTimes(24, '00:00', '23:00')).size).toBe(24);
  });

  const rule = {
    id: 'r1',
    branchId: BRANCH_ID,
    branchName: 'Kadıköy',
    assigneeId: null,
    assigneeName: null,
    title: 'Kapanış temizliği',
    description: null,
    checklist: [],
    photoRequired: false,
    frequency: 'DAILY',
    weekdays: [],
    dueTime: '22:00',
    startsOn: '2026-12-12',
    endsOn: null,
    paused: false,
    label: 'Her gün · 22:00',
    today: '2026-12-12',
    nextOn: '2026-12-14',
    lastGeneratedOn: null,
    createdAt: '2026-12-12T08:00:00Z',
    canManage: true,
  };

  const ruleRoutes = () => ({
    ...base(),
    'GET /tasks/roles': [],
    'GET /task-recurrences': [rule],
    [`GET /branches/${BRANCH_ID}/staff`]: [],
    'POST /task-recurrences': { ...rule, id: 'r2' },
    'POST /task-recurrences/r1/archive': { ...rule, archived: true },
  });

  it('tekrarlı görev ayın günleriyle tanımlanır', async () => {
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: ruleRoutes() });
    fireEvent.click(await screen.findByRole('button', { name: 'Tekrarlı' }));
    await screen.findByRole('region', { name: 'Kapanış temizliği' });

    fireEvent.click(screen.getByRole('button', { name: 'Tekrarlı görev ekle' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Başlık/), { target: { value: 'Stok sayımı' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ayın günleri' }));
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ayın 15. günü' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ayın 1. günü' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/task-recurrences')).toHaveLength(1));
    expect(api.find('POST', '/task-recurrences')[0].body).toMatchObject({ title: 'Stok sayımı', frequency: 'MONTHLY', monthDays: [1, 15], weekdays: [] });
  });

  it('seçilen günlerde güne göre farklı saat tanımlanır; ortak saatle aynı ya da boş gün gönderilmez', async () => {
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: ruleRoutes() });
    fireEvent.click(await screen.findByRole('button', { name: 'Tekrarlı' }));
    await screen.findByRole('region', { name: 'Kapanış temizliği' });
    fireEvent.click(screen.getByRole('button', { name: 'Tekrarlı görev ekle' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Başlık/), { target: { value: 'Açılış hazırlığı' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Seçilen günler' }));
    // Pazartesi varsayılan seçili; cumartesi ve çarşamba eklenir.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cmt' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Çar' }));
    expect(within(dialog).queryByLabelText('Cumartesi saati')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Güne göre farklı saat' }));
    fireEvent.change(within(dialog).getByLabelText('Ortak son saat'), { target: { value: '09:00' } });
    fireEvent.change(within(dialog).getByLabelText('Pazartesi saati'), { target: { value: '08:00' } });
    fireEvent.change(within(dialog).getByLabelText('Çarşamba saati'), { target: { value: '09:00' } });
    fireEvent.change(within(dialog).getByLabelText('Cumartesi saati'), { target: { value: '10:30' } });
    expect(within(dialog).getByText(/ortak saati \(09:00\)/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/task-recurrences')).toHaveLength(1));
    const body = api.find('POST', '/task-recurrences')[0].body;
    expect(body).toMatchObject({ frequency: 'WEEKDAYS', weekdays: [1, 3, 6], dueTime: '09:00', dayTimes: { '1': '08:00', '6': '10:30' } });
  });

  it('güne göre saat kapatılınca düzenlemede güne özel saatler kaldırılır', async () => {
    const weekly = { ...rule, frequency: 'WEEKDAYS', weekdays: [1, 6], dueTime: '09:00', dayTimes: { '6': '10:30' }, label: 'Pzt 09:00, Cmt 10:30' };
    const { api } = renderApp('/panel/gorevler', {
      ...signedIn,
      routes: { ...ruleRoutes(), 'GET /task-recurrences': [weekly], 'PATCH /task-recurrences/r1': weekly },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Tekrarlı' }));
    await screen.findByText(/Pzt 09:00, Cmt 10:30/);
    fireEvent.click(screen.getByRole('button', { name: 'Kapanış temizliği düzenle' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Cumartesi saati')).toHaveValue('10:30');
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Güne göre farklı saat' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/task-recurrences/r1')).toHaveLength(1));
    expect(api.find('PATCH', '/task-recurrences/r1')[0].body).toMatchObject({ frequency: 'WEEKDAYS', weekdays: [1, 6], dayTimes: {} });
  });

  it('tekrarlı görev günde birkaç kez tanımlanır; onayla arşive alınır', async () => {
    const { api } = renderApp('/panel/gorevler', { ...signedIn, routes: ruleRoutes() });
    fireEvent.click(await screen.findByRole('button', { name: 'Tekrarlı' }));
    await screen.findByRole('region', { name: 'Kapanış temizliği' });
    fireEvent.click(screen.getByRole('button', { name: 'Tekrarlı görev ekle' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Başlık/), { target: { value: 'Tuvalet kontrolü' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Günde birkaç kez' }));
    fireEvent.change(within(dialog).getByLabelText('Günde kaç kez'), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText('2. saat'), { target: { value: '14:30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/task-recurrences')).toHaveLength(1));
    const body = api.find('POST', '/task-recurrences')[0].body;
    expect(body).toMatchObject({ title: 'Tuvalet kontrolü', frequency: 'MULTI_DAILY', times: ['09:00', '14:30', '17:00'] });
    expect(body.dueTime).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Kapanış temizliği arşivle' }));
    const confirm = await screen.findByRole('dialog');
    expect(api.find('POST', '/task-recurrences/r1/archive')).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole('button', { name: /Arşiv/ }));
    await waitFor(() => expect(api.find('POST', '/task-recurrences/r1/archive')).toHaveLength(1));
  });
});

it('panel görev fotoğrafı açılamayınca adlandırılmış pencereden yeniden denenebilir', async () => {
  const report = single();
  report.occurrences[0].photos = [{ id: 'p1', itemId: null }];
  const path = '/tasks/' + report.occurrences[0].id + '/photos/p1';
  const { api } = renderApp('/panel/gorevler/rapor/gorev?key=' + encodeURIComponent(RULE_KEY), {
    ...signedIn,
    routes: { ...base(), 'GET /task-reports/single': report,
      ['GET ' + path]: reply(404, { statusCode: 404, message: 'Görev fotoğrafı bulunamadı.' }) },
  });
  fireEvent.click(await screen.findByRole('button', { name: /fotoğraf 1/ }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Fotoğraf');
  expect(await dialog.findByText('Görev fotoğrafı bulunamadı.')).toBeVisible();
  fireEvent.click(dialog.getByRole('button', { name: 'Tekrar dene' }));
  await waitFor(() => expect(api.find('GET', path)).toHaveLength(2));
});
