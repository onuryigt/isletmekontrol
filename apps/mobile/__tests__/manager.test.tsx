import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import type { DailyOverview, DayFigures, MyAccess, Task } from '../src/api/types';
import { changePct, fmtChange, fmtMoney } from '../src/lib/format';
import { firstParam, idParam } from '../src/lib/params';
import { canManage, managerTools, moduleOffFor } from '../src/lib/permissions';
import { routeForNotification } from '../src/lib/push';
import { HomeScreen } from '../src/screens/HomeScreen';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { LeaveApprovalsScreen } from '../src/screens/manager/LeaveApprovalsScreen';
import { dueAtFor, NewTaskScreen, parseChecklistLines } from '../src/screens/manager/NewTaskScreen';
import { comparisons, SalesSummaryScreen } from '../src/screens/manager/SalesSummaryScreen';
import { checklistProgress, isOverdue, TeamTasksScreen } from '../src/screens/manager/TeamTasksScreen';
import { access, fakeFetch, me, renderWithSession, seedSession } from '../test/helpers';

const router = () => require('expo-router').__router as { push: jest.Mock; replace: jest.Mock };

const STAFF = { ATTENDANCE_SELF: 'OWN', TASK_VIEW: 'OWN', LEAVE_REQUEST: 'OWN', SHIFT_VIEW: 'OWN' };
const MANAGER = { ...STAFF, LEAVE_APPROVE: 'BRANCH', TASK_MANAGE: 'BRANCH', TASK_VIEW: 'BRANCH', SALES_VIEW: 'BRANCH' };
const asAccess = (p: Record<string, string>) => access(p) as unknown as MyAccess;

const branches = [
  { id: 'b1', name: 'Merkez', businessId: 'x1', businessName: 'Deneme Kafe' },
  { id: 'b2', name: 'Kadıköy', businessId: 'x1', businessName: 'Deneme Kafe' },
];

const leave = (over: object = {}) => ({
  id: 'l1',
  membershipId: 'm2',
  personName: 'Mehmet Kaya',
  type: 'ANNUAL',
  startDate: '2026-12-20',
  endDate: '2026-12-22',
  days: 3,
  note: 'Aile ziyareti',
  status: 'PENDING',
  decidedAt: null,
  decisionNote: null,
  createdAt: '2026-12-12T09:00:00.000Z',
  shiftConflicts: 0,
  canDecide: true,
  ...over,
});

const task = (over: object = {}): Task => ({
  id: 't1',
  branchId: 'b1',
  branchName: 'Merkez',
  assigneeId: 'm2',
  assigneeName: 'Mehmet Kaya',
  title: 'Vitrin temizliği',
  description: null,
  checklist: [
    { text: 'Camlar', done: true },
    { text: 'Raflar', done: false },
  ],
  dueAt: null,
  status: 'OPEN',
  completedAt: null,
  completedByName: null,
  createdAt: '2026-12-12T08:00:00.000Z',
  canManage: true,
  canComplete: false,
  photoRequired: false,
  photos: [],
  recurrenceId: null,
  occurrenceDate: null,
  recurrenceLabel: null,
  ...over,
} as Task);

const fig = (net: number): DayFigures => ({ net, gross: net, returns: 0, receipts: 10, avgBasket: Math.round(net / 10), cancelledCount: 0 });
const overview = (over: Partial<DailyOverview> = {}): DailyOverview => ({
  day: '2026-12-12',
  previousDay: '2026-12-11',
  lastWeekDay: '2026-12-05',
  timeZone: 'Europe/Istanbul',
  isToday: true,
  asOf: '2026-12-12T11:30:00.000Z',
  sales: {
    lastSaleAt: '2026-12-12T11:20:00.000Z',
    total: { day: fig(1_200_000), previousDay: fig(2_000_000), lastWeek: fig(1_800_000), previousDaySameTime: fig(1_000_000), lastWeekSameTime: fig(1_500_000) },
    branches: [
      { id: 'b1', name: 'Merkez', businessId: 'x1', businessName: 'Deneme Kafe', day: fig(800_000), previousDay: fig(0), lastWeek: fig(0), previousDaySameTime: null, lastWeekSameTime: null },
      { id: 'b2', name: 'Kadıköy', businessId: 'x1', businessName: 'Deneme Kafe', day: fig(400_000), previousDay: fig(0), lastWeek: fig(0), previousDaySameTime: null, lastWeekSameTime: null },
    ],
  },
  labor: null,
  target: { target: 2_000_000, net: 1_200_000, achievement: 60, branches: [{ branchId: 'b1', target: 1_000_000, net: 800_000, achievement: 80 }] },
  ...over,
});

describe('yönetici yetkileri', () => {
  it('personel rolüne yönetici ekranı göstermez', () => {
    expect(managerTools(asAccess(STAFF))).toEqual([]);
    expect(canManage(asAccess({ TASK_VIEW: 'OWN' }), 'TASK_VIEW')).toBe(false);
    expect(canManage(undefined, 'LEAVE_APPROVE')).toBe(false);
  });

  it('rolün izinlerine göre yönetici araçlarını seçer', () => {
    expect(managerTools(asAccess(MANAGER)).map((t) => t.to)).toEqual(['/izin-onay', '/ekip-gorevleri', '/satis']);
    // Vardiya sorumlusu: görev verir ama izin onaylamaz, satış göremez.
    expect(managerTools(asAccess({ ...STAFF, TASK_MANAGE: 'BRANCH' })).map((t) => t.key)).toEqual(['tasks']);
  });

  it('satış modülü kapalıyken sunucu satış iznini göndermez; Günlük satış menüden kalkar', () => {
    const { SALES_VIEW: _omit, ...withoutSales } = MANAGER;
    const off = { ...asAccess(withoutSales), modules: { SALES: false } } as MyAccess;
    expect(managerTools(off).map((t) => t.key)).not.toContain('sales');
    expect(moduleOffFor(off, 'SALES_VIEW')?.label).toBe('Satış ve kasa');
    expect(moduleOffFor(off, 'TASK_MANAGE')).toBeNull();
    expect(moduleOffFor(asAccess(MANAGER), 'SALES_VIEW')).toBeNull();
  });
});

describe('bildirimden ekrana geçiş', () => {
  it('yönetici bildirimlerini ilgili ekrana, kayıt seçili olarak yönlendirir', () => {
    expect(routeForNotification('LEAVE_REQUESTED', 'izin-1')).toBe('/izin-onay?id=izin-1');
    expect(routeForNotification('LEAVE_REQUESTED')).toBe('/izin-onay');
    expect(routeForNotification('TASK_COMPLETED', 't1')).toBe('/ekip-gorevleri?durum=DONE');
    expect(routeForNotification('SALES_BEHIND_TARGET', 'b1')).toBe('/satis?sube=b1');
    expect(routeForNotification('SALES_TARGET_MISSED', 'b1')).toBe('/satis?sube=b1');
    expect(routeForNotification('SALES_NO_ACTIVITY', null)).toBe('/satis');
  });

  it('şüpheli işlem bildirimi bildirim listesini açar (fiş incelemesi web panelinde)', () => {
    expect(routeForNotification('SALES_SUSPICIOUS', '33333333-3333-4333-8333-333333333333')).toBe('/bildirimler');
    expect(routeForNotification('SALES_SUSPICIOUS')).toBe('/bildirimler');
  });

  it('düz kimlik olmayan değeri bağlantıya koymaz', () => {
    expect(routeForNotification('LEAVE_REQUESTED', '../x?y=1')).toBe('/izin-onay');
    expect(routeForNotification('SALES_NO_ACTIVITY', 'a'.repeat(65))).toBe('/satis');
    expect(idParam(['b1', 'b2'])).toBe('b1');
    expect(idParam('a/b')).toBeUndefined();
    expect(firstParam(undefined)).toBeUndefined();
  });

  it('bildirim listesinden izin talebine dokununca talebi açar', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /notifications': {
        unread: 1,
        items: [
          { id: 'n1', kind: 'LEAVE_REQUESTED', title: 'Yeni izin talebi', body: 'Mehmet Kaya', read: false, createdAt: '2026-12-12T09:00:00.000Z', entityType: 'LEAVE', entityId: 'l1' },
        ],
      },
      'POST /notifications/n1/read': {},
    });
    await renderWithSession(<NotificationsScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Yeni izin talebi'));
    expect(router().push).toHaveBeenCalledWith('/izin-onay?id=l1');
  });
});

describe('ana ekran: yönetim bölümü', () => {
  it('yöneticiye yönetim kartlarını ve bekleyen izin sayısını gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /notifications/unread-count': { unread: 0 },
      'GET /leaves?status=PENDING': [leave(), leave({ id: 'l2' })],
    });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByText('Yönetim')).toBeTruthy();
    expect(await screen.findByLabelText('İzin onayları, 2 bekleyen')).toBeTruthy();
    await fireEvent.press(screen.getByText('Günlük satış'));
    expect(router().push).toHaveBeenCalledWith('/satis');
  });

  it('personelde yönetim bölümü yok ve izin listesini hiç istemez', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(STAFF),
      'GET /notifications/unread-count': { unread: 0 },
    });
    await renderWithSession(<HomeScreen />, f.impl);
    expect(await screen.findByText('Görevlerim')).toBeTruthy();
    expect(screen.queryByText('Yönetim')).toBeNull();
    expect(f.calls.some((c) => c.path.startsWith('/leaves'))).toBe(false);
  });
});

describe('yönetici ekranları personele kapalı', () => {
  it.each([
    ['izin onayları', <LeaveApprovalsScreen key="a" />],
    ['ekip görevleri', <TeamTasksScreen key="b" />],
    ['görev ver', <NewTaskScreen key="c" />],
    ['günlük satış', <SalesSummaryScreen key="d" />],
  ])('%s ekranı veri istemeden uyarı gösterir', async (_name, ui) => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(STAFF) });
    await renderWithSession(ui, f.impl);
    expect(await screen.findByText('Bu ekran yöneticiler için')).toBeTruthy();
    expect(f.calls.map((c) => c.path).filter((p) => p !== '/me' && p !== '/me/access')).toEqual([]);
  });
});

describe('izin onayları', () => {
  it('bildirimden gelinen talebi onaylar', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /leaves?status=PENDING': [leave({ id: 'l0', personName: 'Zeynep Ak' }), leave({ shiftConflicts: 2 })],
      'POST /leaves/l1/decide': (c) => {
        body = c.body;
        return { body: leave({ status: 'APPROVED' }) };
      },
    });
    await renderWithSession(<LeaveApprovalsScreen focusId="l1" />, f.impl);
    expect(await screen.findByText('Mehmet Kaya')).toBeTruthy();
    expect(screen.getByText(/2 vardiya/)).toBeTruthy();
    // Bildirimdeki talep listenin başında.
    const cards = screen.getAllByLabelText(/izin talebi$/);
    expect(cards[0].props.accessibilityLabel).toBe('Mehmet Kaya izin talebi');
    await fireEvent.press(screen.getAllByText('Onayla')[0]);
    await waitFor(() => expect(body).toEqual({ decision: 'APPROVED' }));
  });

  it('talebi nedeniyle reddeder', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /leaves?status=PENDING': [leave()],
      'POST /leaves/l1/decide': (c) => {
        body = c.body;
        return { body: leave({ status: 'REJECTED' }) };
      },
    });
    await renderWithSession(<LeaveApprovalsScreen />, f.impl);
    await fireEvent.press(await screen.findByText('Reddet…'));
    await fireEvent.changeText(screen.getByLabelText('Ret nedeni'), ' Yoğun hafta ');
    await fireEvent.press(screen.getByText('Reddet'));
    await waitFor(() => expect(body).toEqual({ decision: 'REJECTED', note: 'Yoğun hafta' }));
  });

  it('bekleyen talep yoksa boş durumu gösterir', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(MANAGER), 'GET /leaves?status=PENDING': [] });
    await renderWithSession(<LeaveApprovalsScreen />, f.impl);
    expect(await screen.findByText(/Bekleyen talep yok/)).toBeTruthy();
  });
});

describe('ekip görevleri', () => {
  it('kontrol listesi ilerlemesini ve gecikmeyi hesaplar', () => {
    expect(checklistProgress(task())).toBe('1/2 madde');
    expect(checklistProgress(task({ checklist: [] }))).toBeNull();
    const now = new Date('2026-12-12T12:00:00Z');
    expect(isOverdue(task({ dueAt: '2026-12-12T10:00:00Z' }), now)).toBe(true);
    expect(isOverdue(task({ dueAt: '2026-12-12T10:00:00Z', status: 'DONE' }), now)).toBe(false);
    expect(isOverdue(task(), now)).toBe(false);
  });

  it('açık görevleri listeler, tamamlananlara geçer', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches?permission=TASK_MANAGE': [branches[0]],
      'GET /tasks?status=OPEN': [task()],
      'GET /tasks?status=DONE': [task({ id: 't2', title: 'Kasa sayımı', status: 'DONE', completedByName: 'Mehmet Kaya', completedAt: '2026-12-12T10:00:00.000Z' })],
    });
    await renderWithSession(<TeamTasksScreen created />, f.impl);
    expect(await screen.findByText('Vitrin temizliği')).toBeTruthy();
    expect(screen.getByText('Görev verildi. Kişiye bildirim gitti.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Tamamlanan'));
    expect(await screen.findByText('Kasa sayımı')).toBeTruthy();
    expect(screen.getByText(/Mehmet Kaya tamamladı/)).toBeTruthy();
    await fireEvent.press(screen.getByText('+ Görev ver'));
    expect(router().push).toHaveBeenCalledWith('/gorev-ver');
  });
});

describe('görev verme', () => {
  it('kontrol listesi satırlarını ayıklar', () => {
    expect(parseChecklistLines(' Camlar \n\n Raflar\n')).toEqual(['Camlar', 'Raflar']);
    expect(parseChecklistLines('x\n'.repeat(40))).toHaveLength(30);
  });

  it('son tarihi saat ve günle hesaplar', () => {
    const now = new Date(2026, 11, 12, 10, 0);
    expect(dueAtFor('NONE', '', now)).toEqual({});
    expect(dueAtFor('TODAY', '18:00', now).value).toBe(new Date(2026, 11, 12, 18, 0).toISOString());
    expect(dueAtFor('TOMORROW', '09:30', now).value).toBe(new Date(2026, 11, 13, 9, 30).toISOString());
    expect(dueAtFor('TODAY', '08:00', now).error).toBe('Son saat geçmiş olamaz.');
    expect(dueAtFor('TODAY', '25:00', now).error).toMatch(/SS:DD/);
  });

  it('tek şubede seçilen kişiye görev verir', async () => {
    await seedSession();
    let body: unknown;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches?permission=TASK_MANAGE': [branches[0]],
      'GET /branches/b1/staff': [{ membershipId: 'm2', fullName: 'Mehmet Kaya', roleName: 'Personel' }],
      'POST /tasks': (c) => {
        body = c.body;
        return { body: task() };
      },
    });
    await renderWithSession(<NewTaskScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Görev'), ' Vitrin temizliği ');
    await fireEvent.press(screen.getByLabelText('Kişiler'));
    await fireEvent.press(await screen.findByLabelText('Mehmet Kaya'));
    await fireEvent.changeText(screen.getByLabelText('Kontrol listesi (isteğe bağlı, her satır bir madde)'), 'Camlar\nRaflar');
    await fireEvent.press(screen.getByLabelText('İste'));
    await fireEvent.press(screen.getByText('Görevi ver'));
    await waitFor(() =>
      expect(body).toEqual({
        branchId: 'b1',
        title: 'Vitrin temizliği',
        targetKind: 'PERSON',
        assignees: [{ membershipId: 'm2' }],
        checklist: ['Camlar', 'Raflar'],
        photoRequired: true,
      }),
    );
    await waitFor(() => expect(router().replace).toHaveBeenCalledWith('/ekip-gorevleri?verildi=1'));
  });

  it('birden çok şubede şube seçilmeden göndermez', async () => {
    await seedSession();
    const f = fakeFetch({ 'GET /me': me, 'GET /me/access': access(MANAGER), 'GET /me/branches?permission=TASK_MANAGE': branches });
    await renderWithSession(<NewTaskScreen />, f.impl);
    await fireEvent.changeText(await screen.findByLabelText('Görev'), 'Sayım');
    await fireEvent.press(screen.getByText('Görevi ver'));
    expect(await screen.findByText('Şube seçin.')).toBeTruthy();
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('günlük satış özeti', () => {
  it('para ve değişimi biçimler', () => {
    expect(fmtMoney(1_200_000)).toMatch(/12\.000/);
    expect(changePct(120, 100)).toBe(20);
    expect(changePct(5, 0)).toBeNull();
    expect(fmtChange(-12.5)).toMatch(/-/);
  });

  it('bugün için aynı saate kadarki rakamlarla, geçmiş gün için tam günle kıyaslar', () => {
    expect(comparisons(overview()).map((c) => [c.label, c.figures.net])).toEqual([
      ['Dün aynı saate kadar', 1_000_000],
      ['Geçen hafta aynı saate kadar', 1_500_000],
    ]);
    const past = comparisons(overview({ isToday: false }));
    expect(past[0].figures.net).toBe(2_000_000);
    expect(past[0].label).toMatch(/^Önceki gün/);
    expect(comparisons(overview({ sales: null }))).toEqual([]);
  });

  it('bildirimdeki şubenin cirosunu ve hedefini gösterir', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches?permission=SALES_VIEW': branches,
      'GET /overview/daily': overview(),
    });
    await renderWithSession(<SalesSummaryScreen branchId="b1" />, f.impl);
    expect(await screen.findByLabelText(/^Net ciro/)).toBeTruthy();
    expect(screen.getByText('Günlük hedef')).toBeTruthy();
    expect(screen.getByText('%60')).toBeTruthy();
    expect(screen.getByLabelText(/^Kadıköy .*4\.000/)).toBeTruthy();
    await waitFor(() => expect(f.calls.some((c) => c.path === '/overview/daily?branchId=b1')).toBe(true));
  });

  it('satış modülü kapalıyken bildirimden gelen kişiye "modül kapalı" der, istek atmaz', async () => {
    await seedSession();
    const { SALES_VIEW: _omit, ...withoutSales } = MANAGER;
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': { ...access(withoutSales), modules: { SALES: false } },
    });
    await renderWithSession(<SalesSummaryScreen branchId="b1" />, f.impl);
    expect(await screen.findByText('Satış ve kasa modülü kapalı')).toBeTruthy();
    expect(screen.getByText(/hesap sahibiyle görüşün/)).toBeTruthy();
    expect(f.calls.some((c) => c.path.startsWith('/overview/daily'))).toBe(false);
  });

  it('önceki güne geçince o günü ister', async () => {
    await seedSession();
    const f = fakeFetch({
      'GET /me': me,
      'GET /me/access': access(MANAGER),
      'GET /me/branches?permission=SALES_VIEW': [branches[0]],
      'GET /overview/daily': overview(),
    });
    await renderWithSession(<SalesSummaryScreen />, f.impl);
    await screen.findByLabelText(/^Net ciro/);
    await fireEvent.press(screen.getByLabelText('Önceki gün'));
    await waitFor(() => expect(f.calls.some((c) => c.path === '/overview/daily?day=2026-12-11')).toBe(true));
  });
});
